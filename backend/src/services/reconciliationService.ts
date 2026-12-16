// Cocokkan Saldo: bandingkan kas menurut aplikasi dengan mutasi bank / hitung fisik, simpan selisih dan penjelasannya.
// Tidak membuat jurnal dan tidak mengubah laporan; selisih dibetulkan lewat Jurnal atau Omzet Harian.
import prisma from "../prismaClient";
import { SessionUser } from "../middleware/auth";
import { cashBalanceAt } from "../engine/cashBalance";
import { badRequest, HttpError, notFound } from "../utils/httpError";
import { fromISODate, toISODate, todayJakarta, yearOf } from "../utils/dates";
import { parseAmount, toNum0 } from "../utils/money";
import { getActiveSettings } from "./settingsService";
import { loadEngineInput } from "./ledgerService";
import { logAudit } from "./auditService";

/** Tanggal di tahun buku yang dilihat dan tidak melewati hari ini. Bulan tertutup boleh: tidak mengubah pembukuan. */
async function checkDate(iso: string) {
  fromISODate(iso);
  const { fiscalYear } = await getActiveSettings();
  if (yearOf(iso) !== fiscalYear) throw badRequest(`Tanggal harus di tahun buku ${fiscalYear}.`);
  if (iso > todayJakarta()) throw badRequest("Tanggal tidak boleh melewati hari ini.");
}

export async function listReconciliations(date: string) {
  await checkDate(date);
  const year = yearOf(date);
  const input = await loadEngineInput();
  const accounts = await prisma.account.findMany({ where: { cashCategory: "KAS", isActive: true }, orderBy: { code: "asc" } });
  const rows = await prisma.cashReconciliation.findMany({
    where: { voidedAt: null, date: { gte: new Date(Date.UTC(year, 0, 1)), lt: new Date(Date.UTC(year + 1, 0, 1)) } },
    include: { account: true },
    orderBy: [{ date: "desc" }, { id: "desc" }],
  });
  const ids = [...new Set(rows.map((r) => r.createdById).filter((x): x is number => x != null))];
  const users = ids.length ? await prisma.user.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } }) : [];
  const history = rows.map((r) => {
    const iso = toISODate(r.date);
    const book = toNum0(r.bookBalance);
    return {
      id: r.id, accountId: r.accountId, accountName: r.account.name, date: iso,
      bookBalance: book, actualBalance: toNum0(r.actualBalance), difference: toNum0(r.actualBalance) - book, note: r.note,
      createdBy: users.find((u) => u.id === r.createdById)?.name ?? "",
      /** saldo aplikasi untuk tanggal itu menurut data sekarang; beda dari bookBalance = ada transaksi yang diubah sesudahnya */
      currentBookBalance: cashBalanceAt(input, r.account.name, iso).balance,
    };
  });
  return {
    date,
    accounts: accounts.map((a) => ({ id: a.id, name: a.name, book: cashBalanceAt(input, a.name, date), lastDate: history.find((h) => h.accountId === a.id)?.date ?? null })),
    history,
  };
}

export async function createReconciliation(
  user: SessionUser,
  body: { accountId?: unknown; date?: unknown; actualBalance?: unknown; seenBookBalance?: unknown; note?: unknown },
) {
  const date = String(body.date ?? "");
  await checkDate(date);
  const account = await prisma.account.findUnique({ where: { id: Number(body.accountId) || 0 } });
  if (!account || account.cashCategory !== "KAS" || !account.isActive) throw badRequest("Pilih akun kas yang aktif.");
  const actual = parseAmount(body.actualBalance, "Saldo sebenarnya")!;
  const book = cashBalanceAt(await loadEngineInput(), account.name, date).balance;
  // Penjelasan ditulis untuk selisih yang dilihat pengguna; jangan simpan bila angkanya sudah lain.
  if (Number(body.seenBookBalance) !== book) throw new HttpError(409, "Saldo menurut aplikasi baru saja berubah. Periksa lagi selisihnya, lalu simpan ulang.");
  const note = String(body.note ?? "").trim() || null;
  if (Number(actual) !== book && !note) throw badRequest("Ada selisih. Isi penjelasannya, atau tulis \"masih dicari\".");
  return prisma.$transaction(async (tx) => {
    const row = await tx.cashReconciliation.create({
      data: { accountId: account.id, date: fromISODate(date), bookBalance: BigInt(book), actualBalance: actual, note, createdById: user.id },
    });
    await logAudit(tx, { userId: user.id, tableName: "cash_reconciliations", recordId: row.id, action: "CREATE", after: row });
    return { id: row.id };
  });
}

/** Batal = soft delete, hanya owner (sama dengan jurnal). */
export async function voidReconciliation(user: SessionUser, id: number) {
  const before = await prisma.cashReconciliation.findUnique({ where: { id } });
  if (!before || before.voidedAt) throw notFound("Catatan tidak ditemukan.");
  return prisma.$transaction(async (tx) => {
    const row = await tx.cashReconciliation.update({ where: { id }, data: { voidedAt: new Date(), voidedById: user.id } });
    await logAudit(tx, { userId: user.id, tableName: "cash_reconciliations", recordId: id, action: "VOID", before, after: row });
    return { id };
  });
}
