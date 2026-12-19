import { useApi } from "../../utils/useApi";
import { BLN3, reportFilename, reportPeriod, tgl } from "../../utils/format";
import { ErrorBox, Loading } from "../ui";
import ExportMenu from "../ExportMenu";
import ProvisionalNote from "./ProvisionalNote";
import type { Provisional } from "../../types";
import { loadSigners } from "./signers";
import { ReportRow, ReportTable, toExport } from "./ReportTable";

/** Kolom per bulan + total. Di laporan sementara, bulan yang belum ditutup diberi tanda *. */
export const monthCols = (closed: number, p?: Provisional | null) => [
  ...Array.from({ length: closed }, (_, i) => (p && i + 1 > p.officialClosedMonth ? `${BLN3[i]}*` : BLN3[i])),
  `s.d. ${p ? tgl(p.asOf) : BLN3[closed - 1]}`,
];

export interface Built {
  year: number;
  closedMonth: number;
  provisional?: Provisional | null;
  columns: string[];
  rows: ReportRow[];
  firstHeader?: string;
  note?: string;
  /** label periode bila berbeda dari "s.d. bulan tutup buku" (mis. rekap yang ikut bulan berjalan) */
  period?: string;
}

/** Satu tab laporan: muat data → bangun baris → tabel + tombol ekspor. */
export function Statement({ title, load, asOf, signed }: { title: string; load: (asOf?: string) => Promise<Built>; asOf?: string; signed?: boolean }) {
  // title & asOf ikut jadi kunci cache useApi.
  const { data, loading, error, reload } = useApi(() => load(asOf), [title, asOf]);
  if (loading) return <Loading />;
  if (error || !data) return <ErrorBox message={error ?? "Gagal memuat."} onRetry={reload} />;
  if ((!data.closedMonth && !data.period) || !data.rows.length) return <p className="note">Belum ada bulan yang ditutup.</p>;
  const period = data.period ?? reportPeriod(data);
  return (
    <>
      <ProvisionalNote info={data.provisional} />
      <div className="rep-bar">
        <div className="rep-head">
          <img src="/logo-parang-hitam.png" alt="" className="rep-logo" aria-hidden="true" />
          <span>KOPI PARANG · {period} · dalam Rupiah</span>
        </div>
        <ExportMenu
          build={async () => ({
            filename: reportFilename(title.toLowerCase().replace(/\s+/g, "-"), data), title, period,
            ...toExport(data.columns, data.rows, data.firstHeader), signers: signed ? await loadSigners(data) : undefined,
          })}
        />
      </div>
      <ReportTable columns={data.columns} rows={data.rows} firstHeader={data.firstHeader} />
      {data.note && <p className="note" style={{ marginTop: 10 }}>{data.note}</p>}
    </>
  );
}
