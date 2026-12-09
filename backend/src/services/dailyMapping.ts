import { DailySale, DailySaleShift, DailyStaffBon, Party } from "@prisma/client";
import { mergeShifts } from "../engine/engine";
import { EngineDay, EngineShift } from "../engine/types";
import { toNum, toNum0 } from "../utils/money";

export type DailyFull = DailySale & {
  staffBons: (DailyStaffBon & { party: Party })[];
  shifts: DailySaleShift[];
};

export const dailyInclude = { staffBons: { include: { party: true } }, shifts: true } as const;

export function toEngineShift(s: DailySaleShift, bons: DailyFull["staffBons"]): EngineShift {
  return {
    shift: s.shift === 2 ? 2 : 1,
    cashPos: toNum(s.cashPos), edcPos: toNum(s.edcPos), cashDeposit: toNum(s.cashDeposit), edcSettled: toNum(s.edcSettled),
    compliment: toNum(s.compliment), ownerBill: toNum(s.ownerBill), itemsSold: s.itemsSold, transactions: s.transactions,
    bons: bons.filter((b) => b.shift === s.shift).map((b) => ({ party: b.party.name, amount: toNum0(b.amount) })),
  };
}

/**
 * Baris database → input mesin hitung. Tanggal yang punya baris shift dihitung per shift
 * (kolom tingkat hari = gabungan kedua shift); tanggal tanpa baris shift = gabungan (data lama).
 */
export function toEngineDay(iso: string, d?: DailyFull | null): EngineDay {
  if (d?.shifts.length) return mergeShifts(iso, d.shifts.map((s) => toEngineShift(s, d.staffBons)));
  return {
    date: iso,
    cashPos: toNum(d?.cashPos), edcPos: toNum(d?.edcPos), cashShift1: toNum(d?.cashShift1), cashShift2: toNum(d?.cashShift2),
    edcSettled: toNum(d?.edcSettled), compliment: toNum(d?.compliment), ownerBill: toNum(d?.ownerBill),
    itemsSold: d?.itemsSold ?? null, transactions: d?.transactions ?? null,
    bons: (d?.staffBons ?? []).map((b) => ({ party: b.party.name, amount: toNum0(b.amount) })),
  };
}
