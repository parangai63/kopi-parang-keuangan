// Utang & piutang per pihak pada satu tanggal (spesifikasi Logika 18). Fungsi murni.
// Pelunasan dipotongkan ke tagihan paling lama dulu, jadi admin tidak perlu memilih tagihan mana yang dibayar.
// Jumlah semua pihak per akun = saldo akun itu di Buku Besar (diuji di check:patokan).
import { ACC } from "./engine";
import { BalanceSheet, EngineAccount, EngineInput } from "./types";
import { rentAccruals } from "./rent";

export interface OpenItem {
  /** null = saldo awal yang tanggal aslinya tidak dicatat */
  date: string | null;
  voucherNo: string;
  description: string;
  dueDate: string | null;
  amount: number;
  remaining: number;
}

export interface PartyBalance {
  account: string;
  kind: "UTANG" | "PIUTANG";
  /** "" = transaksi atau saldo awal yang pihaknya belum dipilih */
  party: string;
  /** negatif = pelunasan melebihi tagihan yang tercatat */
  balance: number;
  items: OpenItem[];
}

/** Saldo awal per pihak: rincian di Daftar Akun, atau tagihan yang belum lunas dari tahun buku sebelumnya. */
export interface OpeningItem {
  account: string;
  party: string;
  date: string | null;
  voucherNo: string;
  description: string;
  dueDate: string | null;
  amount: number;
}

/**
 * Akun yang saldonya dirinci per pihak. Piutang Usaha Cafe (penampung EDC yang belum cair) dan Utang Pajak Daerah
 * tidak termasuk: lawannya selalu bank dan pemda, dan sudah dipantau di Omzet Harian dan Pajak.
 */
export function partyAccountKind(a: Pick<EngineAccount, "name" | "code" | "group">): "UTANG" | "PIUTANG" | null {
  if (a.group === "LIABILITAS") return a.name === ACC.UTANG_PBJT ? null : "UTANG";
  if (a.group === "ASET" && a.code.startsWith("12")) return a.name === ACC.PIUTANG_CAFE ? null : "PIUTANG";
  return null;
}

export function partyBalancesAt(input: EngineInput, opening: OpeningItem[], date: string): PartyBalance[] {
  const out: PartyBalance[] = [];
  for (const account of input.accounts) {
    const kind = partyAccountKind(account);
    if (!kind) continue;
    const moves: Omit<OpeningItem, "account">[] = opening.filter((o) => o.account === account.name);
    // Bagian saldo awal yang tidak dirinci tetap ditampilkan supaya totalnya sama dengan neraca.
    const rest = account.openingBalance - moves.reduce((s, o) => s + o.amount, 0);
    if (rest) moves.push({ party: "", date: null, voucherNo: "", description: "Saldo awal tanpa rincian pihak", dueDate: null, amount: rest });
    for (const j of [...input.journal, ...rentAccruals(input.settings)]) {
      if (j.date > date || (j.debit !== account.name && j.credit !== account.name)) continue;
      const adds = (kind === "UTANG" ? j.credit : j.debit) === account.name;
      moves.push({
        party: j.party, date: j.date, voucherNo: j.voucherNo, description: j.description,
        dueDate: adds ? j.dueDate ?? null : null, amount: adds ? j.amount : -j.amount,
      });
    }
    if (account.name === ACC.PIUTANG_LAIN) {
      for (const d of input.daily) {
        if (d.date > date) continue;
        for (const b of d.bons) if (b.amount) moves.push({ party: b.party, date: d.date, voucherNo: "", description: "Bon karyawan", dueDate: null, amount: b.amount });
      }
    }
    for (const party of [...new Set(moves.map((m) => m.party))].sort((a, b) => a.localeCompare(b))) {
      const own = moves.filter((m) => m.party === party).sort((a, b) => (a.date ?? "").localeCompare(b.date ?? ""));
      const balance = own.reduce((s, m) => s + m.amount, 0);
      let paid = -own.filter((m) => m.amount < 0).reduce((s, m) => s + m.amount, 0);
      const items: OpenItem[] = [];
      for (const { party: _p, ...m } of own) {
        if (m.amount <= 0) continue;
        const used = Math.min(paid, m.amount);
        paid -= used;
        if (m.amount > used) items.push({ date: m.date, voucherNo: m.voucherNo, description: m.description, dueDate: m.dueDate, amount: m.amount, remaining: m.amount - used });
      }
      if (balance || items.length) out.push({ account: account.name, kind, party, balance, items });
    }
  }
  return out;
}

/** Bawaan ke tahun buku berikutnya: tagihan yang belum lunas, atau kelebihan bayar, tetap atas nama pihaknya. */
export function carryForwardParties(rows: PartyBalance[]): OpeningItem[] {
  return rows.flatMap((r) =>
    r.balance < 0
      ? [{ account: r.account, party: r.party, date: null, voucherNo: "", description: "Kelebihan bayar tahun lalu", dueDate: null, amount: r.balance }]
      : r.items.map((i) => ({ account: r.account, party: r.party, date: i.date, voucherNo: i.voucherNo, description: i.description, dueDate: i.dueDate, amount: i.remaining })),
  );
}

export interface Maturity {
  /** per akun: bagian yang baru jatuh tempo lebih dari 12 bulan setelah tanggal laporan */
  longTerm: Record<string, number>;
  /** utang jangka panjang tanpa cicilan maupun jatuh tempo: belum bisa dibagi, dianggap jangka panjang */
  unknown: { party: string; amount: number }[];
}

/** Cicilan hanya untuk pinjaman; utang dagang dan piutang pelanggan memakai jatuh tempo tagihannya. */
const TRADE = [ACC.UTANG_USAHA, ACC.PIUTANG_NON_CAFE] as string[];

/**
 * Bagi sisa utang/piutang per pihak menjadi ≤ 12 bulan dan > 12 bulan (spesifikasi Logika 5).
 * Yang jatuh tempo ≤ 12 bulan = yang terbesar dari 12 × cicilan per bulan dan tagihan yang jatuh temponya ≤ 12 bulan.
 * Tanpa keduanya: ikut akunnya (Utang Usaha Jangka Panjang = panjang, akun lain = pendek).
 */
export function splitMaturity(rows: PartyBalance[], date: string, installments: Record<string, number>): Maturity {
  const limit = `${Number(date.slice(0, 4)) + 1}${date.slice(4)}`;
  const longTerm: Record<string, number> = {};
  const unknown: Maturity["unknown"] = [];
  const yearly = new Map<string, number>();
  // Satu pihak di dua akun berbagi cicilan yang sama; akun jangka pendek dihitung lebih dulu.
  const sorted = [...rows].sort((a, b) => Number(a.account === ACC.UTANG_JP) - Number(b.account === ACC.UTANG_JP));
  for (const r of sorted) {
    const isLong = r.account === ACC.UTANG_JP;
    if (r.balance <= 0) continue;
    const installment = TRADE.includes(r.account) ? 0 : installments[r.party] ?? 0;
    const dueSoon = r.items.filter((i) => i.dueDate && i.dueDate <= limit).reduce((s, i) => s + i.remaining, 0);
    const dueLater = r.items.filter((i) => i.dueDate && i.dueDate > limit).reduce((s, i) => s + i.remaining, 0);
    let long: number;
    if (installment > 0) {
      const key = `${r.kind}|${r.party}`;
      const left = yearly.get(key) ?? installment * 12;
      const current = Math.min(r.balance, Math.max(left, dueSoon));
      yearly.set(key, Math.max(0, left - current));
      long = r.balance - current;
    } else {
      const undated = r.balance - dueSoon - dueLater;
      long = dueLater + (isLong ? undated : 0);
      if (isLong && undated > 0) unknown.push({ party: r.party, amount: undated });
    }
    if (long) longTerm[r.account] = (longTerm[r.account] ?? 0) + long;
  }
  return { longTerm, unknown };
}

/** Terapkan pembagian ke Neraca. Total aset, total liabilitas, dan ekuitas tidak berubah. */
export function applyMaturity(b: BalanceSheet, { longTerm }: Maturity): BalanceSheet {
  const L = (name: string) => longTerm[name] ?? 0;
  const longTermReceivables = L(ACC.PIUTANG_NON_CAFE) + L(ACC.PIUTANG_LAIN);
  const longTermDue = b.longTermPayables - L(ACC.UTANG_JP);
  const accountsPayable = b.accountsPayable - L(ACC.UTANG_USAHA);
  const otherPayables = b.otherPayables - L(ACC.UTANG_LAIN);
  const currentLiabilities = accountsPayable + b.taxPayable + otherPayables + longTermDue;
  return {
    ...b,
    receivables: b.receivables - L(ACC.PIUTANG_NON_CAFE),
    otherReceivables: b.otherReceivables - L(ACC.PIUTANG_LAIN),
    currentAssets: b.currentAssets - longTermReceivables,
    longTermReceivables,
    nonCurrentAssets: b.nonCurrentAssets + longTermReceivables,
    accountsPayable, otherPayables, longTermDue, currentLiabilities,
    longTermPayables: b.totalLiabilities - currentLiabilities,
  };
}
