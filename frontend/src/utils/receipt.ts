import type { Account } from "../types";

/** Sama dengan expectsReceipt di backend/src/utils/receipt.ts (server tetap yang menentukan). */
export function expectsReceipt(debit?: Account, credit?: Account): boolean {
  if (!debit || !credit) return false;
  const paid = credit.cashCategory === "KAS" || credit.group === "LIABILITAS";
  if (!paid || debit.cashCategory === "KAS" || debit.cashCategory === "NONKAS") return false;
  if (debit.group === "BEBAN") return debit.code !== "6101";
  return debit.group === "ASET" && !debit.code.startsWith("12");
}
