// Creates the private Supabase Storage bucket for audio (idempotent).
//   npm run setup:storage                 (uses .env.local)
import { config } from "dotenv";
import { createClient } from "@supabase/supabase-js";

config({ path: process.env.DOTENV_PATH ?? ".env.local", quiet: true });

async function main() {
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  const bucket = process.env.SUPABASE_BUCKET || "rewind-audio";
  const maxMb = Number(process.env.MAX_UPLOAD_MB || 50);
  if (!url || !key) throw new Error("SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are required");
  const sb = createClient(url, key, { auth: { persistSession: false } });
  const opts = { public: false, fileSizeLimit: `${maxMb}MB`, allowedMimeTypes: ["audio/*", "video/*"] };
  const { data: existing } = await sb.storage.getBucket(bucket);
  if (existing) {
    const { error } = await sb.storage.updateBucket(bucket, opts);
    if (error) throw error;
    console.log(`bucket "${bucket}" exists; settings updated (private, ${maxMb} MB, audio/video only)`);
  } else {
    const { error } = await sb.storage.createBucket(bucket, opts);
    if (error) throw error;
    console.log(`created private bucket "${bucket}" (${maxMb} MB limit, audio/video only)`);
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
