// Audio storage behind a small interface: Supabase Storage in production,
// local disk for offline development and tests. Every object lives under
// sessions/{sessionId}/… (or tts-cache/…), so deleting a session is one prefix.

import { createHmac, timingSafeEqual } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { env } from "./config";
import { AppError } from "./errors";

export type SignedUpload = { url: string; method: "PUT"; headers: Record<string, string> };

export interface Storage {
  put(p: string, bytes: Uint8Array, contentType: string): Promise<void>;
  get(p: string): Promise<Uint8Array>;
  exists(p: string): Promise<boolean>;
  signedDownloadUrl(p: string, expiresInS?: number): Promise<string>;
  signedDownloadUrls(paths: string[], expiresInS?: number): Promise<Record<string, string>>;
  signedUploadUrl(p: string, contentType: string): Promise<SignedUpload>;
  remove(paths: string[]): Promise<void>;
  removePrefix(prefix: string): Promise<void>;
}

// ---------------------------------------------------------------- Supabase
class SupabaseStorage implements Storage {
  private sb: SupabaseClient;
  constructor(private bucket: string) {
    if (!env.supabaseUrl || !env.supabaseKey) throw new AppError("CONFIG", { detail: "SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY missing" });
    this.sb = createClient(env.supabaseUrl, env.supabaseKey, { auth: { persistSession: false, autoRefreshToken: false } });
  }
  private get b() {
    return this.sb.storage.from(this.bucket);
  }
  async put(p: string, bytes: Uint8Array, contentType: string) {
    const { error } = await this.b.upload(p, bytes, { contentType, upsert: true });
    if (error) throw new AppError("UPLOAD_FAILED", { detail: `supabase upload ${p}: ${error.message}` });
  }
  async get(p: string) {
    const { data, error } = await this.b.download(p);
    if (error || !data) throw new AppError("NOT_FOUND", { detail: `supabase download ${p}: ${error?.message}` });
    return new Uint8Array(await data.arrayBuffer());
  }
  async exists(p: string) {
    const { data } = await this.b.exists(p);
    return Boolean(data);
  }
  async signedDownloadUrl(p: string, expiresInS = 3600) {
    const { data, error } = await this.b.createSignedUrl(p, expiresInS);
    if (error || !data) throw new AppError("NOT_FOUND", { detail: `supabase sign ${p}: ${error?.message}` });
    return data.signedUrl;
  }
  async signedDownloadUrls(paths: string[], expiresInS = 3600) {
    if (paths.length === 0) return {};
    const { data, error } = await this.b.createSignedUrls(paths, expiresInS);
    if (error || !data) throw new AppError("INTERNAL", { detail: `supabase sign many: ${error?.message}` });
    const out: Record<string, string> = {};
    for (const d of data) if (d.path && d.signedUrl) out[d.path] = d.signedUrl;
    return out;
  }
  async signedUploadUrl(p: string, contentType: string): Promise<SignedUpload> {
    const { data, error } = await this.b.createSignedUploadUrl(p, { upsert: true });
    if (error || !data) throw new AppError("UPLOAD_FAILED", { detail: `supabase sign upload ${p}: ${error?.message}` });
    return { url: data.signedUrl, method: "PUT", headers: { "content-type": contentType, "x-upsert": "true" } };
  }
  async remove(paths: string[]) {
    if (paths.length === 0) return;
    const { error } = await this.b.remove(paths);
    if (error) throw new AppError("INTERNAL", { detail: `supabase remove: ${error.message}` });
  }
  async removePrefix(prefix: string) {
    // list recursively (folders come back with id === null)
    const files: string[] = [];
    const walk = async (dir: string) => {
      for (let offset = 0; ; offset += 100) {
        const { data, error } = await this.b.list(dir, { limit: 100, offset });
        if (error) throw new AppError("INTERNAL", { detail: `supabase list ${dir}: ${error.message}` });
        if (!data || data.length === 0) break;
        for (const item of data) {
          const full = `${dir}/${item.name}`;
          if (item.id === null) await walk(full);
          else files.push(full);
        }
        if (data.length < 100) break;
      }
    };
    await walk(prefix.replace(/\/$/, ""));
    for (let i = 0; i < files.length; i += 100) await this.remove(files.slice(i, i + 100));
  }
}

// ---------------------------------------------------------------- Local disk
const LOCAL_ROOT = path.join(process.cwd(), ".data", "storage");

export function signLocal(p: string, op: "get" | "put", exp: number): string {
  return createHmac("sha256", env.sessionSecret || "local-dev").update(`${op}:${p}:${exp}`).digest("hex");
}

export function verifyLocal(p: string, op: "get" | "put", exp: number, sig: string): boolean {
  if (!Number.isFinite(exp) || exp < Date.now() / 1000) return false;
  const want = Buffer.from(signLocal(p, op, exp));
  const got = Buffer.from(sig || "");
  return want.length === got.length && timingSafeEqual(want, got);
}

export function localFilePath(p: string): string {
  const full = path.join(LOCAL_ROOT, p);
  if (!full.startsWith(LOCAL_ROOT + path.sep)) throw new AppError("BAD_REQUEST", { detail: "path escape" });
  return full;
}

class LocalStorage implements Storage {
  async put(p: string, bytes: Uint8Array, contentType: string) {
    const f = localFilePath(p);
    await fs.mkdir(path.dirname(f), { recursive: true });
    await fs.writeFile(f, bytes);
    await fs.writeFile(f + ".type", contentType);
  }
  async get(p: string) {
    try {
      return new Uint8Array(await fs.readFile(localFilePath(p)));
    } catch {
      throw new AppError("NOT_FOUND", { detail: `local ${p}` });
    }
  }
  async exists(p: string) {
    return fs
      .access(localFilePath(p))
      .then(() => true)
      .catch(() => false);
  }
  async signedDownloadUrl(p: string, expiresInS = 3600) {
    const exp = Math.floor(Date.now() / 1000) + expiresInS;
    return `/api/files?path=${encodeURIComponent(p)}&exp=${exp}&sig=${signLocal(p, "get", exp)}`;
  }
  async signedDownloadUrls(paths: string[], expiresInS = 3600) {
    const out: Record<string, string> = {};
    for (const p of paths) out[p] = await this.signedDownloadUrl(p, expiresInS);
    return out;
  }
  async signedUploadUrl(p: string, contentType: string): Promise<SignedUpload> {
    const exp = Math.floor(Date.now() / 1000) + 7200;
    return {
      url: `/api/files?path=${encodeURIComponent(p)}&exp=${exp}&sig=${signLocal(p, "put", exp)}`,
      method: "PUT",
      headers: { "content-type": contentType },
    };
  }
  async remove(paths: string[]) {
    for (const p of paths) {
      await fs.rm(localFilePath(p), { force: true });
      await fs.rm(localFilePath(p) + ".type", { force: true });
    }
  }
  async removePrefix(prefix: string) {
    await fs.rm(localFilePath(prefix.replace(/\/$/, "")), { recursive: true, force: true });
  }
}

let instance: Storage | null = null;
export function storage(): Storage {
  if (!instance) instance = env.storageProvider === "supabase" ? new SupabaseStorage(env.bucket) : new LocalStorage();
  return instance;
}

export function extFor(mime: string): string {
  if (mime.includes("webm")) return "webm";
  if (mime.includes("ogg")) return "ogg";
  if (mime.includes("mp4") || mime.includes("m4a") || mime.includes("aac")) return "m4a";
  if (mime.includes("mpeg") || mime.includes("mp3")) return "mp3";
  if (mime.includes("wav")) return "wav";
  return "bin";
}
