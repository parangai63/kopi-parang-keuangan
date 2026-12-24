// Bagian yang dipakai bersama oleh seed.ts (data dummy) dan seed-legacy.ts (data asli Excel).
import { PrismaClient, Role } from "@prisma/client";
import { hashPassword } from "../src/utils/password";

/** Hapus SEMUA data (urutan mengikuti foreign key), lewat SEED_RESET=1. Hanya di database lokal. */
export async function wipe(prisma: PrismaClient) {
  const host = new URL(process.env.DATABASE_URL ?? "").hostname;
  if (!["localhost", "127.0.0.1", "[::1]"].includes(host)) {
    throw new Error(`SEED_RESET ditolak: ${host} bukan database lokal. Tidak ada data yang dihapus.`);
  }
  console.log("SEED_RESET=1 → menghapus semua data…");
  await prisma.$transaction([
    prisma.auditLog.deleteMany(),
    prisma.reportNote.deleteMany(),
    prisma.journalLine.deleteMany(),
    prisma.journalEntry.deleteMany(),
    prisma.dailyStaffBon.deleteMany(),
    prisma.dailySale.deleteMany(),
    prisma.openingBalanceDetail.deleteMany(),
    prisma.fixedAsset.deleteMany(),
    prisma.eventNote.deleteMany(),
    prisma.event.deleteMany(),
    prisma.payroll.deleteMany(),
    prisma.payrollRate.deleteMany(),
    prisma.payrollRule.deleteMany(),
    prisma.party.deleteMany(),
    prisma.cashReconciliation.deleteMany(),
    prisma.account.deleteMany(),
    prisma.taxFiling.deleteMany(),
    prisma.opsMonthlyFigure.deleteMany(),
    prisma.periodClosing.deleteMany(),
    prisma.setting.deleteMany(),
    prisma.user.deleteMany(),
  ]);
}

export interface SeedUser {
  name: string;
  role: Role;
  username: string;
  /** Password sementara: wajib diganti saat pertama masuk. */
  password: string;
}

/** Akun awal, login username + password. Mengembalikan id per peran. */
export async function createUsers(prisma: PrismaClient, users: SeedUser[]): Promise<Record<Role, number>> {
  const ids = {} as Record<Role, number>;
  for (const u of users) {
    const row = await prisma.user.create({
      data: { name: u.name, role: u.role, username: u.username, passwordHash: await hashPassword(u.password), mustChangePassword: true },
    });
    ids[u.role] = row.id;
  }
  return ids;
}
