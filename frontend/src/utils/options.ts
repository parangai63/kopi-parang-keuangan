// Daftar pilihan tetap yang dipakai di beberapa dropdown.
import type { PartyType } from "../types";

export const PARTY_TYPES: [PartyType, string][] = [
  ["KARYAWAN", "Karyawan"], ["SUPPLIER", "Supplier"], ["PEMBERI_PINJAMAN", "Pemberi pinjaman"], ["OWNER", "Owner"], ["LAINNYA", "Lainnya"],
];

export const PARTY_TYPE_OPTIONS = PARTY_TYPES.map(([value, label]) => ({ value, label }));

/**
 * Jenis akun yang boleh ditambah owner. Server hanya menerima beban usaha 61xx dan pendapatan usaha 41xx
 * (supaya otomatis tampil di Laba Rugi), jadi kodenya dibuat otomatis.
 */
export type NewAccountKind = "BEBAN" | "PENDAPATAN";

export const NEW_ACCOUNT_KINDS: Record<NewAccountKind, {
  label: string; prefix: string; normalSide: "D" | "K"; cashFlowLine: string;
}> = {
  PENDAPATAN: { label: "Akun pendapatan", prefix: "41", normalSide: "K", cashFlowLine: "OP1" },
  BEBAN: { label: "Akun beban", prefix: "61", normalSide: "D", cashFlowLine: "OP6" },
};

export const NEW_ACCOUNT_KIND_OPTIONS = (Object.keys(NEW_ACCOUNT_KINDS) as NewAccountKind[])
  .map((value) => ({ value, label: NEW_ACCOUNT_KINDS[value].label }));

/** Kode kosong berikutnya: 4103… untuk pendapatan, 6112… untuk beban. */
export function nextAccountCode(codes: string[], kind: NewAccountKind): string {
  const { prefix, label } = NEW_ACCOUNT_KINDS[kind];
  const used = new Set(codes);
  for (let n = Number(`${prefix}01`); n <= Number(`${prefix}99`); n++) if (!used.has(String(n))) return String(n);
  throw new Error(`Kode ${label.toLowerCase()} ${prefix}01–${prefix}99 sudah habis.`);
}

/** Isi body createAccount untuk akun tambahan. */
export function newAccountBody(codes: string[], kind: NewAccountKind, name: string, description: string | null = null) {
  const k = NEW_ACCOUNT_KINDS[kind];
  return {
    code: nextAccountCode(codes, kind), name, description, group: kind, normalSide: k.normalSide,
    cashCategory: "OPERASI", cashFlowLine: k.cashFlowLine,
  };
}
