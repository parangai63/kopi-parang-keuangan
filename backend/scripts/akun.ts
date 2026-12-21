// Kelola akun dari terminal (developer). Satu-satunya jalan memulihkan owner yang lupa password.
// Memakai database lokal di .env. Untuk akun di aplikasi online: `npm run online -- akun <perintah>`.
//
//   npm run akun -- daftar                        # lihat semua akun
//   npm run akun -- siapkan                       # akun lama (PIN) → username dari nama + password sementara
//   npm run akun -- reset <username>              # password sementara baru, buka kunci, aktifkan, keluarkan semua perangkat
//   npm run akun -- buat-owner <username> "Nama"  # owner baru
//
// Password sementara hanya ditampilkan sekali dan wajib diganti saat pertama masuk.
import "dotenv/config";
import prisma from "../src/prismaClient";
import { logAudit } from "../src/services/auditService";
import { hashPassword, normalizeUsername, temporaryPassword, usernameProblem } from "../src/utils/password";

const fail = (message: string): never => {
  throw new Error(message);
};

/** Data untuk memasang password sementara: buka kunci dan akhiri semua sesi. */
async function withTemporaryPassword() {
  const password = temporaryPassword();
  const data = {
    passwordHash: await hashPassword(password), mustChangePassword: true, failedLoginCount: 0, lockedUntil: null,
  };
  return { password, data };
}

async function freeUsername(name: string): Promise<string> {
  const slug = name.toLowerCase().normalize("NFD").replace(/[^a-z0-9\s._-]/g, "").trim().replace(/\s+/g, ".").slice(0, 26);
  const base = usernameProblem(slug) ? "pengguna" : slug;
  for (let i = 1; ; i++) {
    const username = i === 1 ? base : `${base}${i}`;
    if (!(await prisma.user.findUnique({ where: { username } }))) return username;
  }
}

async function daftar() {
  const rows = await prisma.user.findMany({ orderBy: { id: "asc" } });
  console.table(rows.map((u) => ({
    nama: u.name, username: u.username ?? "(belum ada)", peran: u.role, aktif: u.isActive,
    password: !u.passwordHash ? "belum ada" : u.mustChangePassword ? "sementara" : "sudah diganti",
  })));
}

async function siapkan() {
  const rows = await prisma.user.findMany({
    where: { isActive: true, OR: [{ username: null }, { passwordHash: null }] }, orderBy: { id: "asc" },
  });
  if (!rows.length) return console.log("Semua akun aktif sudah punya username dan password.");
  const out: Record<string, string>[] = [];
  for (const u of rows) {
    const username = u.username ?? (await freeUsername(u.name));
    const { password, data } = await withTemporaryPassword();
    await prisma.$transaction(async (tx) => {
      await tx.user.update({ where: { id: u.id }, data: { ...data, username, tokenVersion: { increment: 1 } } });
      await logAudit(tx, { tableName: "users", recordId: u.id, action: "UPDATE", before: { username: u.username }, after: { username, passwordReset: true, via: "terminal" } });
    });
    out.push({ nama: u.name, peran: u.role, username, "password sementara": password });
  }
  console.table(out);
  console.log("Catat sekarang: password tidak bisa ditampilkan lagi. Wajib diganti saat pertama masuk.");
}

async function reset(raw?: string) {
  const username = normalizeUsername(raw);
  const u = (await prisma.user.findUnique({ where: { username } })) ?? fail(`Username "${username}" tidak ditemukan.`);
  const { password, data } = await withTemporaryPassword();
  await prisma.$transaction(async (tx) => {
    await tx.user.update({ where: { id: u.id }, data: { ...data, isActive: true, tokenVersion: { increment: 1 } } });
    await logAudit(tx, { tableName: "users", recordId: u.id, action: "UPDATE", before: { isActive: u.isActive }, after: { isActive: true, passwordReset: true, via: "terminal" } });
  });
  console.log(`Password sementara ${username}: ${password}`);
}

async function buatOwner(raw?: string, rawName?: string) {
  const username = normalizeUsername(raw);
  const name = rawName?.trim() || fail('Pakai: npm run akun -- buat-owner <username> "Nama"');
  const problem = usernameProblem(username);
  if (problem) fail(problem);
  if (await prisma.user.findUnique({ where: { username } })) fail(`Username "${username}" sudah dipakai.`);
  const { password, data } = await withTemporaryPassword();
  await prisma.$transaction(async (tx) => {
    const u = await tx.user.create({ data: { ...data, name, username, role: "OWNER" } });
    await logAudit(tx, { tableName: "users", recordId: u.id, action: "CREATE", after: { name, username, role: "OWNER", via: "terminal" } });
  });
  console.log(`Owner ${username} dibuat. Password sementara: ${password}`);
}

const [cmd, a, b] = process.argv.slice(2);
const commands: Record<string, () => Promise<unknown>> = {
  daftar, siapkan, reset: () => reset(a), "buat-owner": () => buatOwner(a, b),
};
(commands[cmd] ?? (async () => fail('Perintah: daftar | siapkan | reset <username> | buat-owner <username> "Nama"')))()
  .catch((e) => {
    console.error(e instanceof Error ? e.message : e);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
