import { masterApi } from "../../api";
import type { Provisional } from "../../types";
import type { Signers } from "../../utils/exportTable";

/** Nama penanda tangan dari Pengaturan. Laporan sementara belum final, jadi tidak diberi kolom tanda tangan. */
export async function loadSigners(r: { provisional?: Provisional | null }): Promise<Signers | undefined> {
  if (r.provisional) return undefined;
  const { preparedBy, approvedBy } = await masterApi.settings();
  return { preparedBy, approvedBy };
}
