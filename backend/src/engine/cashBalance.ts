// Saldo kas menurut aplikasi pada satu tanggal (Cocokkan Saldo, spesifikasi Logika 16). Fungsi murni.
// Jurnal otomatis omzet bertanggal akhir bulan, jadi saldo di tengah bulan dihitung dari setoran tunai dan
// settlement EDC per hari. Di akhir bulan hasilnya sama dengan Buku Besar (diuji di check:patokan).
import { ACC } from "./engine";
import { EngineInput } from "./types";

export interface CashBalance {
  opening: number;
  /** setoran tunai (Kas Tunai) atau settlement EDC/QRIS (Kas Bank) dari Omzet Harian */
  fromSales: number;
  journalIn: number;
  journalOut: number;
  balance: number;
  /** bagian fromSales dari omzet tanggal itu sendiri; uangnya sering baru masuk esok harinya */
  lastDaySales: number;
  /** omzet s.d. tanggal itu yang setoran/settlement-nya belum diisi, jadi belum masuk saldo */
  pendingSales: number;
}

const n = (v: number | null) => v ?? 0;

export function cashBalanceAt(input: EngineInput, accountName: string, date: string): CashBalance {
  const r: CashBalance = {
    opening: input.accounts.find((a) => a.name === accountName)?.openingBalance ?? 0,
    fromSales: 0, journalIn: 0, journalOut: 0, balance: 0, lastDaySales: 0, pendingSales: 0,
  };
  if (accountName === ACC.KAS_TUNAI || accountName === ACC.KAS_BANK) {
    const cash = accountName === ACC.KAS_TUNAI;
    for (const d of input.daily) {
      if (d.date > date) continue;
      const received = cash ? n(d.cashShift1) + n(d.cashShift2) : n(d.edcSettled);
      const filled = cash ? d.cashShift1 != null || d.cashShift2 != null : d.edcSettled != null;
      r.fromSales += received;
      if (d.date === date) r.lastDaySales += received;
      if (!filled) r.pendingSales += n(cash ? d.cashPos : d.edcPos);
    }
  }
  for (const j of input.journal) {
    if (j.date > date) continue;
    if (j.debit === accountName) r.journalIn += j.amount;
    if (j.credit === accountName) r.journalOut += j.amount;
  }
  r.balance = r.opening + r.fromSales + r.journalIn - r.journalOut;
  return r;
}
