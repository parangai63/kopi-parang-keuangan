// Satu-satunya jalan dari laptop ke database ASLI (Supabase). Alamatnya di backend/.env.online (tidak di-commit);
// perintah lain (dev, seed, akun, prisma) memakai database lokal di .env.
//
//   npm run online -- status         # migrasi yang belum terpasang
//   npm run online -- migrasi        # pasang migrasi (cadangkan dulu, sebelum push)
//   npm run online -- akun <...>     # sama dengan `npm run akun`, untuk akun online
import { spawnSync } from "child_process";
import fs from "fs";
import path from "path";
import { parse } from "dotenv";

const COMMANDS: Record<string, string> = {
  status: "prisma migrate status",
  migrasi: "prisma migrate deploy",
  akun: "ts-node --transpile-only scripts/akun.ts",
};

const [cmd = "", ...rest] = process.argv.slice(2);
const root = path.resolve(__dirname, "..");
const file = path.join(root, ".env.online");
const fail = (message: string): never => {
  console.error(message);
  process.exit(1);
};

if (!COMMANDS[cmd]) fail(`Pilih salah satu: ${Object.keys(COMMANDS).join(" | ")}`);
if (!fs.existsSync(file)) fail("backend/.env.online belum ada. Isi DATABASE_URL Supabase (Session pooler, port 5432) di sana.");
const env = parse(fs.readFileSync(file));
if (!env.DATABASE_URL) fail("DATABASE_URL di backend/.env.online kosong.");

console.log(`>>> DATABASE ASLI: ${new URL(env.DATABASE_URL).hostname}\n`);
// Nilai yang sudah ada di process.env tidak ditimpa oleh .env, jadi perintah di bawah pasti memakai alamat online.
const args = rest.map((a) => `"${a.replace(/"/g, "")}"`).join(" ");
const r = spawnSync(`npx ${COMMANDS[cmd]} ${args}`, { cwd: root, shell: true, stdio: "inherit", env: { ...process.env, ...env } });
process.exit(r.status ?? 1);
