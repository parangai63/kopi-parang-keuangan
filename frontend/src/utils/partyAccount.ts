import type { Account } from "../types";

/** Sama dengan partyAccountKind di backend/src/engine/partyBalance.ts. */
function partyAccountKind(a?: Account): "UTANG" | "PIUTANG" | null {
  if (a?.group === "LIABILITAS") return a.code === "2102" ? null : "UTANG";
  if (a?.group === "ASET" && a.code.startsWith("12")) return a.code === "1201" ? null : "PIUTANG";
  return null;
}

/** Jurnal ini menyentuh utang/piutang per pihak; `adds` = menambah tagihan (jadi boleh punya jatuh tempo). */
export function partyDebt(debit?: Account, credit?: Account) {
  const adds = partyAccountKind(credit) === "UTANG" || partyAccountKind(debit) === "PIUTANG";
  return { touches: adds || !!partyAccountKind(debit) || !!partyAccountKind(credit), adds };
}
