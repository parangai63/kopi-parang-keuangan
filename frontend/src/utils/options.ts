// Daftar pilihan tetap yang dipakai di beberapa dropdown.
import type { PartyType } from "../types";

export const PARTY_TYPES: [PartyType, string][] = [
  ["KARYAWAN", "Karyawan"], ["SUPPLIER", "Supplier"], ["PEMBERI_PINJAMAN", "Pemberi pinjaman"], ["OWNER", "Owner"], ["LAINNYA", "Lainnya"],
];

export const PARTY_TYPE_OPTIONS = PARTY_TYPES.map(([value, label]) => ({ value, label }));

/**
 * Jenis akun yang bisa ditambah owner. Awalan kode menentukan letaknya di Laba Rugi; server menolak jenis lain.
 * Samakan dengan NEW_ACCOUNT_TYPES di backend/src/services/masterDataService.ts.
 */
export const NEW_ACCOUNT_TYPES = [
  { value: "41", label: "Pendapatan usaha", group: "PENDAPATAN", normalSide: "K", cashFlowLine: "OP1" },
  { value: "61", label: "Beban usaha", group: "BEBAN", normalSide: "D", cashFlowLine: "OP6" },
  { value: "71", label: "Pendapatan lain-lain", group: "PENDAPATAN", normalSide: "K", cashFlowLine: "OP2" },
  { value: "72", label: "Beban lain-lain", group: "BEBAN", normalSide: "D", cashFlowLine: "OP2" },
] as const;

/** Tebakan jenis akun dari kata pertama namanya; undefined bila tidak jelas. */
export function suggestAccountType(name: string): string | undefined {
  if (/^\s*(pendapatan|penjualan|penghasilan|pemasukan|omzet|omset)\b/i.test(name)) return "41";
  if (/^\s*(biaya|beban|pengeluaran|ongkos)\b/i.test(name)) return "61";
  return undefined;
}

/** Isian akun baru menurut jenisnya (awalan kode), dengan kode kosong berikutnya di awalan itu. */
export function newAccountFields(prefix: string, codes: string[]) {
  const t = NEW_ACCOUNT_TYPES.find((x) => x.value === prefix);
  if (!t) throw new Error("Pilih jenis akun dulu.");
  const used = new Set(codes);
  for (let n = 1; n <= 99; n++) {
    const code = `${prefix}${String(n).padStart(2, "0")}`;
    if (!used.has(code)) {
      return { code, group: t.group, normalSide: t.normalSide, cashCategory: "OPERASI" as const, cashFlowLine: t.cashFlowLine };
    }
  }
  throw new Error(`Kode akun ${prefix}01–${prefix}99 sudah habis.`);
}
