// Login & pengguna. Semua peran masuk dengan username + password (2FA TOTP opsional, aktivasinya belum ada di UI).
// Akun dibuat owner dengan password sementara yang wajib diganti saat pertama masuk.
// Tabel pengguna SENDIRI — tidak disinkronkan dengan akun Parang-ops.
import { authenticator } from "otplib";
import { Prisma, Role, User } from "@prisma/client";
import prisma from "../prismaClient";
import { SessionUser, toSession } from "../middleware/auth";
import { HttpError, badRequest, notFound } from "../utils/httpError";
import { hashPassword, normalizeUsername, passwordProblem, temporaryPassword, usernameProblem, verifyPassword } from "../utils/password";
import { logAudit } from "./auditService";
import { getActiveSettings, getLatestSettings, listFiscalYears } from "./settingsService";

/** Per akun: 5 kali salah → dikunci 15 menit (tersimpan di database). */
const MAX_FAILED = 5;
/** Per alamat klien, semua username digabung (di memori server). Satu kedai memakai satu alamat internet. */
const MAX_FAILED_PER_CLIENT = 20;
const LOCK_MS = 15 * 60000;
const ROLES = Object.values(Role) as string[];
/** Sama untuk username tidak ada dan password salah. */
const WRONG = "Username atau password salah.";

const locked = (until: number) =>
  new HttpError(423, `Terlalu banyak percobaan salah. Coba lagi dalam ${Math.ceil((until - Date.now()) / 60000)} menit.`);

const clientFailures = new Map<string, { count: number; until: number }>();

function registerClientFailure(client: string) {
  const now = Date.now();
  for (const [k, v] of clientFailures) if (v.until <= now) clientFailures.delete(k);
  const a = clientFailures.get(client) ?? { count: 0, until: now + LOCK_MS };
  clientFailures.set(client, { ...a, count: a.count + 1 });
}

async function registerFailure(u: User) {
  // increment di database supaya percobaan bersamaan tetap terhitung semua
  const { failedLoginCount } = await prisma.user.update({ where: { id: u.id }, data: { failedLoginCount: { increment: 1 } } });
  if (failedLoginCount < MAX_FAILED) return;
  const until = new Date(Date.now() + LOCK_MS);
  await prisma.user.update({ where: { id: u.id }, data: { failedLoginCount: 0, lockedUntil: until } });
  throw locked(until.getTime());
}

export async function login(rawUsername: string, password: string, client: string, totp?: string) {
  const c = clientFailures.get(client);
  if (c && c.count >= MAX_FAILED_PER_CLIENT && c.until > Date.now()) throw locked(c.until);

  const u = await prisma.user.findUnique({ where: { username: normalizeUsername(rawUsername) } });
  if (u?.lockedUntil && u.lockedUntil > new Date()) throw locked(u.lockedUntil.getTime());
  if (!(await verifyPassword(password, u?.passwordHash)) || !u) {
    registerClientFailure(client);
    if (u) await registerFailure(u);
    throw new HttpError(401, WRONG);
  }
  // Dicek setelah password, supaya tebakan salah tidak tahu akun ini ada.
  if (!u.isActive) throw new HttpError(403, "Akun ini sudah dinonaktifkan. Hubungi owner.");
  if (u.totpEnabled && u.totpSecret) {
    if (!totp) return { needTotp: true as const };
    if (!authenticator.check(totp.replace(/\s/g, ""), u.totpSecret)) {
      registerClientFailure(client);
      await registerFailure(u);
      throw new HttpError(401, "Kode verifikasi salah.");
    }
  }
  const row = await prisma.user.update({ where: { id: u.id }, data: { failedLoginCount: 0, lockedUntil: null, lastLoginAt: new Date() } });
  return { user: toSession(row) };
}

/** Ganti password sendiri. Semua perangkat lain yang memakai akun ini langsung keluar. */
export async function changePassword(user: SessionUser, current: string, next: string): Promise<SessionUser> {
  const u = await prisma.user.findUniqueOrThrow({ where: { id: user.id } });
  if (!(await verifyPassword(current, u.passwordHash))) throw badRequest("Password saat ini salah.");
  const problem = passwordProblem(next, u.username);
  if (problem) throw badRequest(problem);
  if (next === current) throw badRequest("Password baru harus berbeda dari password saat ini.");
  const passwordHash = await hashPassword(next);
  return prisma.$transaction(async (tx) => {
    const row = await tx.user.update({ where: { id: u.id }, data: { passwordHash, mustChangePassword: false, tokenVersion: { increment: 1 } } });
    await logAudit(tx, { userId: u.id, tableName: "users", recordId: u.id, action: "UPDATE", after: { passwordChanged: true } });
    return toSession(row);
  });
}

export async function getMe(id: number) {
  const u = await prisma.user.findUnique({ where: { id } });
  if (!u) throw notFound("Pengguna tidak ditemukan.");
  // Tahun buku & bulan tutup buku ikut dikirim untuk chip "Tutup buku s.d." di header (semua peran).
  // fiscalYear/closedMonth = tahun yang sedang dilihat (header X-Fiscal-Year); fiscalYears untuk pemilih tahun.
  // Tahun yang diminta sudah tidak ada (mis. pilihan lama di browser) → pakai tahun terbaru; UI akan menyesuaikan.
  const [s, latest, fiscalYears] = await Promise.all([getActiveSettings().catch(() => getLatestSettings()), getLatestSettings(), listFiscalYears()]);
  return {
    id: u.id, name: u.name, username: u.username, role: u.role, mustChangePassword: u.mustChangePassword,
    fiscalYear: s.fiscalYear, closedMonth: s.closedMonth, latestYear: latest.fiscalYear, fiscalYears,
  };
}

/** Langkah 1 aktivasi 2FA: buat secret, tampilkan sebagai QR/otpauth URL di aplikasi authenticator. */
export async function startTotpSetup(user: SessionUser) {
  const u = await prisma.user.findUniqueOrThrow({ where: { id: user.id } });
  const secret = authenticator.generateSecret();
  await prisma.user.update({ where: { id: u.id }, data: { totpSecret: secret, totpEnabled: false } });
  return { secret, otpauthUrl: authenticator.keyuri(u.username ?? u.name, "Kopi Parang Keuangan", secret) };
}

/** Langkah 2: verifikasi kode pertama, lalu 2FA aktif. */
export async function confirmTotpSetup(user: SessionUser, code: string) {
  const u = await prisma.user.findUniqueOrThrow({ where: { id: user.id } });
  if (!u.totpSecret || !authenticator.check(code.replace(/\s/g, ""), u.totpSecret)) {
    throw badRequest("Kode verifikasi salah.");
  }
  await prisma.user.update({ where: { id: u.id }, data: { totpEnabled: true } });
  await logAudit(prisma, { userId: user.id, tableName: "users", recordId: u.id, action: "UPDATE", after: { totpEnabled: true } });
}

// ---------- kelola pengguna (owner) ----------
export async function listUsers() {
  const rows = await prisma.user.findMany({ orderBy: [{ role: "asc" }, { name: "asc" }] });
  const now = new Date();
  return rows.map((u) => ({
    id: u.id, name: u.name, username: u.username, role: u.role, isActive: u.isActive, hasPassword: Boolean(u.passwordHash),
    mustChangePassword: u.mustChangePassword, locked: Boolean(u.lockedUntil && u.lockedUntil > now), lastLoginAt: u.lastLoginAt,
  }));
}

interface UserInput {
  name?: unknown;
  username?: unknown;
  role?: unknown;
  isActive?: unknown;
}

const strip = (u: User) => ({ id: u.id, name: u.name, username: u.username, role: u.role, isActive: u.isActive });

function parseName(v: unknown): string {
  const name = typeof v === "string" ? v.trim() : "";
  if (!name) throw badRequest("Nama wajib diisi.");
  return name;
}
function parseRole(v: unknown): Role {
  if (typeof v !== "string" || !ROLES.includes(v)) throw badRequest("Peran harus OWNER, ADMIN, atau KASIR.");
  return v as Role;
}
async function parseUsername(v: unknown, exceptId?: number): Promise<string> {
  const username = normalizeUsername(v);
  const problem = usernameProblem(username);
  if (problem) throw badRequest(problem);
  const other = await prisma.user.findUnique({ where: { username } });
  if (other && other.id !== exceptId) throw badRequest(`Username "${username}" sudah dipakai. Pilih yang lain.`);
  return username;
}

/** Password sementara hanya dikembalikan sekali di sini; yang disimpan hash-nya. */
export async function createUser(actor: SessionUser, i: UserInput) {
  const data = { name: parseName(i.name), role: parseRole(i.role), username: await parseUsername(i.username) };
  const password = temporaryPassword();
  const passwordHash = await hashPassword(password);
  const id = await prisma.$transaction(async (tx) => {
    const row = await tx.user.create({ data: { ...data, passwordHash, mustChangePassword: true } });
    await logAudit(tx, { userId: actor.id, tableName: "users", recordId: row.id, action: "CREATE", after: strip(row) });
    return row.id;
  });
  return { id, temporaryPassword: password };
}

export async function updateUser(actor: SessionUser, id: number, i: UserInput) {
  const before = await prisma.user.findUnique({ where: { id } });
  if (!before) throw notFound("Pengguna tidak ditemukan.");
  const role = i.role !== undefined ? parseRole(i.role) : before.role;
  const isActive = i.isActive !== undefined ? Boolean(i.isActive) : before.isActive;
  const data: Prisma.UserUpdateInput = { role, isActive };
  if (i.name !== undefined) data.name = parseName(i.name);
  if (i.username !== undefined) data.username = await parseUsername(i.username, id);
  if (id === actor.id && !isActive) throw badRequest("Tidak bisa menonaktifkan akun sendiri.");
  if (before.isActive && !isActive) data.tokenVersion = { increment: 1 };

  // Selalu sisakan minimal satu owner aktif.
  if (before.role === "OWNER" && (role !== "OWNER" || !isActive)) {
    const others = await prisma.user.count({ where: { role: "OWNER", isActive: true, id: { not: id } } });
    if (!others) throw badRequest("Harus ada minimal satu owner aktif.");
  }

  await prisma.$transaction(async (tx) => {
    const row = await tx.user.update({ where: { id }, data });
    await logAudit(tx, { userId: actor.id, tableName: "users", recordId: id, action: "UPDATE", before: strip(before), after: strip(row) });
  });
  return { id };
}

/** Password sementara baru: buka kunci akun dan keluarkan semua perangkatnya. */
export async function resetPassword(actor: SessionUser, id: number) {
  if (id === actor.id) throw badRequest("Untuk akun sendiri, pakai tombol Ganti password.");
  const u = await prisma.user.findUnique({ where: { id } });
  if (!u) throw notFound("Pengguna tidak ditemukan.");
  if (!u.username) throw badRequest("Isi username pengguna ini dulu (tombol Ubah).");
  const password = temporaryPassword();
  const passwordHash = await hashPassword(password);
  await prisma.$transaction(async (tx) => {
    await tx.user.update({
      where: { id },
      data: { passwordHash, mustChangePassword: true, failedLoginCount: 0, lockedUntil: null, tokenVersion: { increment: 1 } },
    });
    await logAudit(tx, { userId: actor.id, tableName: "users", recordId: id, action: "UPDATE", after: { passwordReset: true } });
  });
  return { temporaryPassword: password };
}

export async function listAuditLogs(opts: { table?: string; page?: number; pageSize?: number }) {
  const pageSize = Math.min(Math.max(opts.pageSize ?? 50, 1), 200);
  const page = Math.max(opts.page ?? 1, 1);
  const where = opts.table ? { tableName: opts.table } : {};
  const [total, rows] = await Promise.all([
    prisma.auditLog.count({ where }),
    prisma.auditLog.findMany({
      where, include: { user: { select: { name: true } } }, orderBy: { at: "desc" },
      skip: (page - 1) * pageSize, take: pageSize,
    }),
  ]);
  return {
    total, page, pageSize,
    rows: rows.map((r) => ({
      id: r.id, at: r.at, user: r.user?.name ?? null, tableName: r.tableName, recordId: r.recordId,
      action: r.action, before: r.before, after: r.after,
    })),
  };
}
