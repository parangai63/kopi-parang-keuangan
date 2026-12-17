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
