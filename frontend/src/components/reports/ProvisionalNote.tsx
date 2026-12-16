import { TriangleAlert } from "lucide-react";
import { tgl } from "../../utils/format";
import type { Provisional } from "../../types";

/** Penanda laporan SEMENTARA beserta hal yang membuat angkanya belum final (dihitung server). */
export default function ProvisionalNote({ info }: { info?: Provisional | null }) {
  if (!info) return null;
  return (
    <div className="lock" role="note" style={{ marginBottom: 12 }}>
      <TriangleAlert aria-hidden="true" />
      <div>
        <b>SEMENTARA, data s.d. {tgl(info.asOf)}.</b> Angka bulan yang belum tutup buku (tanda *) masih bisa berubah.
        {info.notes.length > 0 && (
          <ul style={{ margin: "6px 0 0", paddingLeft: 18, listStyle: "disc" }}>
            {info.notes.map((n) => <li key={n}>{n}</li>)}
          </ul>
        )}
      </div>
    </div>
  );
}
