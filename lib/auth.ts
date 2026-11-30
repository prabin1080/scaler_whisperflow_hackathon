// Single demo account gate: a passcode exchanged for a signed cookie.
// Uses Web Crypto so it works in proxy.ts as well as route handlers.

export const GATE_COOKIE = "rewind_gate";

async function hmac(secret: string, msg: string): Promise<string> {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(msg));
  return Array.from(new Uint8Array(sig), (b) => b.toString(16).padStart(2, "0")).join("");
}

export async function makeGateToken(secret: string, days = 30): Promise<string> {
  const exp = Math.floor(Date.now() / 1000) + days * 86400;
  return `${exp}.${await hmac(secret, `gate:${exp}`)}`;
}

export async function verifyGateToken(secret: string, token: string | undefined): Promise<boolean> {
  if (!token) return false;
  const [expStr, sig] = token.split(".");
  const exp = Number(expStr);
  if (!Number.isFinite(exp) || exp < Date.now() / 1000 || !sig) return false;
  const want = await hmac(secret, `gate:${exp}`);
  if (want.length !== sig.length) return false;
  let diff = 0;
  for (let i = 0; i < want.length; i++) diff |= want.charCodeAt(i) ^ sig.charCodeAt(i);
  return diff === 0;
}
