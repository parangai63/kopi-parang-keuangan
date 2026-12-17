// Asal tagihan Utang Usaha (spesifikasi Logika 6). Fungsi murni.
// Pelunasan mengikuti baris arus kas tagihan yang dibayar: utang bahan → bahan baku, utang gaji → gaji.
import { LedgerEntry } from "./types";

/** Tagihan yang belum lunas; `source` = akun yang didebet saat tagihan dicatat. */
export interface OpenPayable {
  party: string;
  source: string;
  amount: number;
}

/**
 * Cocokkan setiap pengurangan akun `payable` dengan tagihan paling lama milik pihak yang sama yang sudah tercatat saat itu.
 * Bagian yang tidak punya tagihan (saldo awal tanpa asal, atau bayar di muka) tidak masuk `paid`.
 */
export function tracePayables(entries: LedgerEntry[], payable: string, opening: OpenPayable[] = []) {
  const queues = new Map<string, OpenPayable[]>();
  const add = (o: OpenPayable) => {
    const q = queues.get(o.party) ?? [];
    q.push({ ...o });
    queues.set(o.party, q);
  };
  opening.forEach(add);
  const paid = new Map<LedgerEntry, { source: string; amount: number }[]>();
  const rows = entries
    .filter((j) => (j.debit === payable) !== (j.credit === payable))
    // Di tanggal yang sama, tagihan dihitung lebih dulu daripada pelunasan.
    .sort((a, b) => a.date.localeCompare(b.date) || Number(a.debit === payable) - Number(b.debit === payable));
  for (const j of rows) {
    if (j.credit === payable) {
      add({ party: j.party, source: j.debit, amount: j.amount });
      continue;
    }
    const queue = queues.get(j.party) ?? [];
    const parts: { source: string; amount: number }[] = [];
    let left = j.amount;
    while (left > 0 && queue.length) {
      const used = Math.min(left, queue[0].amount);
      parts.push({ source: queue[0].source, amount: used });
      left -= used;
      queue[0].amount -= used;
      if (!queue[0].amount) queue.shift();
    }
    paid.set(j, parts);
  }
  return { paid, open: [...queues.values()].flat() };
}
