import { config } from "dotenv";
import { defineConfig } from "drizzle-kit";

config({ path: process.env.DOTENV_PATH ?? ".env.local", quiet: true });

export default defineConfig({
  schema: "./lib/db/schema.ts",
  out: "./drizzle",
  dialect: "postgresql",
  // Migrations need a session connection; the app itself uses the transaction pooler.
  dbCredentials: { url: (process.env.DATABASE_URL_DIRECT || process.env.DATABASE_URL)! },
});
