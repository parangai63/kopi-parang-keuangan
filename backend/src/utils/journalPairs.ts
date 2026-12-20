/**
 * Jurnal multi-baris (K4): satu sisi tepat satu baris, sisi lain boleh beberapa baris. Mesin hitung dan cadangan
 * Excel memakai pasangan debet–kredit, jadi jurnal dipecah menjadi beberapa pasangan dengan nomor bukti yang sama.
 * Urutan baris (id naik) dipertahankan: baris pertama di sisi yang dipecah = akun utama di form.
 */
export interface PairLine<A> { id: number; debit: bigint; credit: bigint; account: A }
export interface Pair<A> { debit: A; credit: A; amount: bigint }

export function journalPairs<A>(voucherNo: string, lines: PairLine<A>[]): Pair<A>[] {
  const sorted = [...lines].sort((a, b) => a.id - b.id);
  const debits = sorted.filter((l) => l.debit > 0n), credits = sorted.filter((l) => l.credit > 0n);
  const sum = (ls: PairLine<A>[], k: "debit" | "credit") => ls.reduce((s, l) => s + l[k], 0n);
  if (!debits.length || !credits.length || debits.length + credits.length !== lines.length || sum(debits, "debit") !== sum(credits, "credit")) {
    throw new Error(`Jurnal ${voucherNo} tidak seimbang atau barisnya tidak lengkap.`);
  }
  if (debits.length === 1) return credits.map((c) => ({ debit: debits[0].account, credit: c.account, amount: c.credit }));
  if (credits.length === 1) return debits.map((d) => ({ debit: d.account, credit: credits[0].account, amount: d.debit }));
  throw new Error(`Jurnal ${voucherNo}: salah satu sisi harus tepat satu akun.`);
}
