// Local-disk storage endpoint (STORAGE_PROVIDER=local only). Requests carry an
// HMAC signature, like Supabase signed URLs. Supports Range for audio seeking.
import { promises as fs } from "node:fs";
import { env } from "@/lib/config";
import { localFilePath, verifyLocal } from "@/lib/storage";

function check(req: Request, op: "get" | "put") {
  const u = new URL(req.url);
  const p = u.searchParams.get("path") ?? "";
  const exp = Number(u.searchParams.get("exp"));
  const sig = u.searchParams.get("sig") ?? "";
  if (env.storageProvider !== "local" || !p || !verifyLocal(p, op, exp, sig)) return null;
  return p;
}

export async function GET(req: Request) {
  const p = check(req, "get");
  if (!p) return new Response("forbidden", { status: 403 });
  let data: Buffer;
  let type = "application/octet-stream";
  try {
    data = await fs.readFile(localFilePath(p));
    type = await fs.readFile(localFilePath(p) + ".type", "utf8").catch(() => type);
  } catch {
    return new Response("not found", { status: 404 });
  }
  const range = req.headers.get("range");
  const m = range?.match(/bytes=(\d*)-(\d*)/);
  if (m) {
    const start = m[1] ? Number(m[1]) : Math.max(0, data.length - Number(m[2]));
    const end = m[1] && m[2] ? Math.min(Number(m[2]), data.length - 1) : data.length - 1;
    if (start >= data.length) return new Response(null, { status: 416, headers: { "content-range": `bytes */${data.length}` } });
    return new Response(new Uint8Array(data.subarray(start, end + 1)), {
      status: 206,
      headers: {
        "content-type": type,
        "content-range": `bytes ${start}-${end}/${data.length}`,
        "content-length": String(end - start + 1),
        "accept-ranges": "bytes",
        "cache-control": "private, max-age=3600",
      },
    });
  }
  return new Response(new Uint8Array(data), {
    headers: { "content-type": type, "content-length": String(data.length), "accept-ranges": "bytes", "cache-control": "private, max-age=3600" },
  });
}

export async function PUT(req: Request) {
  const p = check(req, "put");
  if (!p) return new Response("forbidden", { status: 403 });
  const bytes = new Uint8Array(await req.arrayBuffer());
  if (bytes.length > env.maxUploadMb * 1024 * 1024) return new Response("too large", { status: 413 });
  const f = localFilePath(p);
  await fs.mkdir(f.slice(0, f.lastIndexOf("/")), { recursive: true });
  await fs.writeFile(f, bytes);
  await fs.writeFile(f + ".type", req.headers.get("content-type") ?? "application/octet-stream");
  return Response.json({ ok: true });
}
