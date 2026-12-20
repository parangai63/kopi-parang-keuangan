// Nota wajib (spesifikasi Logika 17). Aturan yang sama ada di frontend/src/utils/receipt.ts untuk label form.

interface ReceiptAccount {
  code: string;
  group: string;
  cashCategory: string;
}

/**
 * Pengeluaran yang seharusnya punya nota: beban atau pembelian barang, dibayar dari kas atau dicatat sebagai utang.
 * Gaji, prive, pindah kas, piutang, dan pelunasan utang tidak termasuk.
 */
export function expectsReceipt(debit: ReceiptAccount, credit: ReceiptAccount): boolean {
  const paid = credit.cashCategory === "KAS" || credit.group === "LIABILITAS";
  if (!paid || debit.cashCategory === "KAS" || debit.cashCategory === "NONKAS") return false;
  if (debit.group === "BEBAN") return debit.code !== "6101";
  return debit.group === "ASET" && !debit.code.startsWith("12");
}

/** Nomor nota, atau "tanpa nota" yang disertai alasan. Tanda seperti "-" saja tidak dihitung. */
export function hasReceipt(receiptNo: string | null | undefined): boolean {
  return /[\p{L}\p{N}]/u.test((receiptNo ?? "").replace(/^\s*tanpa nota/i, ""));
}

/** Form mengecilkan foto menjadi beberapa ratus KB; batas ini hanya menahan kiriman yang tidak wajar. */
const MAX_PHOTO_LENGTH = 3_000_000;
const PHOTO_PATTERN = /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/]+=*$/;

/** undefined = tidak diubah, null = dihapus, string = foto baru (data URL). Sama dengan Parang-ops. */
export function parseReceiptPhoto(value: unknown, fail: (message: string) => Error): string | null | undefined {
  if (value === undefined) return undefined;
  if (value === null || value === "") return null;
  if (typeof value !== "string" || value.length > MAX_PHOTO_LENGTH) throw fail("Foto nota terlalu besar. Coba foto ulang.");
  if (!PHOTO_PATTERN.test(value)) throw fail("Foto nota harus berupa gambar (JPEG, PNG, atau WebP).");
  return value;
}
