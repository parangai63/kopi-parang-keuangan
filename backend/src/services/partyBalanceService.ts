// Utang & Piutang per pihak: hanya membaca. Dicatat dan dilunasi lewat Jurnal atau Omzet Harian (bon).
import prisma from "../prismaClient";
import { applyMaturity, carryForwardParties, OpeningItem, partyBalancesAt, splitMaturity } from "../engine/partyBalance";
import { ACC, lastDayOfMonth } from "../engine/engine";
import { EngineResult } from "../engine/types";
import { badRequest } from "../utils/httpError";
import { fromISODate, todayJakarta, yearOf } from "../utils/dates";
import { toNum0 } from "../utils/money";
import { getActiveSettings, getFirstFiscalYear, getSettingsForYear } from "./settingsService";
import { loadEngineInput } from "./ledgerService";

async function openingItems(year: number): Promise<OpeningItem[]> {
  const prev = year > (await getFirstFiscalYear()) ? await getSettingsForYear(year - 1) : null;
  if (prev) return carryForwardParties(partyBalancesAt(await loadEngineInput(prisma, prev), await openingItems(year - 1), `${year - 1}-12-31`));
  const rows = await prisma.openingBalanceDetail.findMany({ include: { account: true, party: true }, orderBy: { id: "asc" } });
  return rows.map((r) => ({
    account: r.account.name, party: r.party.name, date: null, voucherNo: "", description: `Saldo awal 1 Januari ${year}`, dueDate: null, amount: toNum0(r.amount),
  }));
}

export async function listPartyBalances(date: string) {
  fromISODate(date);
  const s = await getActiveSettings();
  if (yearOf(date) !== s.fiscalYear) throw badRequest(`Tanggal harus di tahun buku ${s.fiscalYear}.`);
  if (date > todayJakarta()) throw badRequest("Tanggal tidak boleh melewati hari ini.");
  const rows = partyBalancesAt(await loadEngineInput(prisma, s), await openingItems(s.fiscalYear), date);
  const daysLeft = (due: string) => Math.round((fromISODate(due).getTime() - fromISODate(date).getTime()) / 86_400_000);
  const total = (kind: string) => rows.filter((r) => r.kind === kind).reduce((a, r) => a + r.balance, 0);
  return {
    date,
    totals: { payable: total("UTANG"), receivable: total("PIUTANG") },
    rows: rows.map((r) => {
      const dues = r.items.map((i) => i.dueDate).filter((d): d is string => !!d).sort();
      return {
        ...r,
        nextDue: dues[0] ?? null,
        daysLeft: dues[0] ? daysLeft(dues[0]) : null,
        overdue: r.items.filter((i) => i.dueDate && i.dueDate < date).reduce((a, i) => a + i.remaining, 0),
      };
    }),
  };
}

/** Neraca dengan utang & piutang dibagi ≤ 12 bulan dan > 12 bulan, dihitung dari tiap tanggal kolomnya. */
export async function balanceSheetByMaturity(R: EngineResult, asOf?: string) {
  const input = await loadEngineInput(prisma, await getActiveSettings());
  const opening = await openingItems(R.year);
  const parties = await prisma.party.findMany({ where: { monthlyInstallment: { not: null } } });
  const installments = Object.fromEntries(parties.map((p) => [p.name, toNum0(p.monthlyInstallment)]));
  const start = `${R.year - 1}-12-31`;
  const split = (date: string) => splitMaturity(partyBalancesAt(input, opening, date), date, installments);
  const closing = split(asOf ?? (R.closedMonth ? lastDayOfMonth(R.year, R.closedMonth) : start));
  return {
    opening: applyMaturity(R.balanceSheet.opening, split(start)),
    closing: applyMaturity(R.balanceSheet.closing, closing),
    unknownMaturity: closing.unknown,
  };
}

/** Sisa bon per karyawan (Piutang Lainnya) pada satu tanggal, untuk potongan gaji. */
export async function bonBalances(date: string): Promise<Map<string, number>> {
  const s = await getActiveSettings();
  const rows = partyBalancesAt(await loadEngineInput(prisma, s), await openingItems(s.fiscalYear), date);
  return new Map(rows.filter((r) => r.account === ACC.PIUTANG_LAIN).map((r) => [r.party, r.balance]));
}

/** Sisa utang/piutang satu pihak di satu akun per tanggal (untuk peringatan sebelum jurnal disimpan). */
export async function partyRemaining(accountName: string, partyName: string, date: string, excludeJournalId?: number) {
  const s = await getActiveSettings();
  const input = await loadEngineInput(prisma, s);
  if (excludeJournalId) input.journal = input.journal.filter((j) => j.id !== excludeJournalId);
  const row = partyBalancesAt(input, await openingItems(s.fiscalYear), date).find((r) => r.account === accountName && r.party === partyName);
  return row?.balance ?? 0;
}
