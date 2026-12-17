import { Fragment, useState } from "react";
import { partyBalanceApi } from "../api";
import { useApi } from "../utils/useApi";
import { useAuth } from "../context/AuthContext";
import { acct, rp, tgl, todayJakarta } from "../utils/format";
import { ErrorBox, Field, Kpi, Loading, PageHeader, Panel, Pill } from "../components/ui";
import ExportMenu from "../components/ExportMenu";
import type { PartyBalanceRow } from "../types";

const partyName = (r: PartyBalanceRow) => r.party || "Pihak belum dipilih";

function DueStatus({ row }: { row: PartyBalanceRow }) {
  if (row.balance < 0) return <Pill tone="wait">{row.party ? "lebih bayar" : "perlu pihak"}</Pill>;
  if (row.overdue > 0) return <Pill tone="bad">lewat {Math.abs(row.daysLeft!)} hari</Pill>;
  if (row.daysLeft === null) return <span className="note">–</span>;
  return <Pill tone={row.daysLeft <= 7 ? "wait" : "ok"}>{row.daysLeft === 0 ? "hari ini" : `${row.daysLeft} hari lagi`}</Pill>;
}

/** Siapa berutang berapa dan kapan jatuh tempo, dihitung dari saldo awal, jurnal, dan bon karyawan. */
export default function PartyBalancesPage() {
  const { user } = useAuth();
  const year = user?.fiscalYear ?? 0;
  const today = todayJakarta();
  const min = `${year}-01-01`;
  const max = today < `${year}-12-31` ? today : `${year}-12-31`;
  const [picked, setPicked] = useState(max);
  const inRange = picked >= min && picked <= max;
  const date = inRange ? picked : max;
  const { data, loading, error, reload } = useApi(() => partyBalanceApi.list(date), [date]);
  const [open, setOpen] = useState<string | null>(null);

  const rows = data?.rows ?? [];
  const overdue = (kind: string) => rows.filter((r) => r.kind === kind).reduce((s, r) => s + r.overdue, 0);

  const table = (kind: "UTANG" | "PIUTANG", title: string, hint: string, empty: string) => {
    const list = rows.filter((r) => r.kind === kind);
    return (
      <Panel title={title} hint={hint}>
        <div className="tw">
          <table className="t">
            <thead><tr><th>Pihak</th><th>Akun</th><th className="r">Sisa</th><th>Jatuh tempo</th><th>Status</th><th /></tr></thead>
            <tbody>
              {list.map((r) => {
                const key = `${r.account}|${r.party}`;
                const isOpen = open === key;
                return (
                  <Fragment key={key}>
                    <tr>
                      <td>{r.party || <span className="warn-text">{partyName(r)}</span>}</td>
                      <td className="acc">{r.account}</td>
                      <td className="r">{acct(r.balance)}</td>
                      <td className="acc">{r.nextDue ? tgl(r.nextDue) : "–"}</td>
                      <td><DueStatus row={r} /></td>
                      <td className="act">
                        {!!r.items.length && (
                          <button className="linkbtn" aria-expanded={isOpen} aria-label={`Rincian ${partyName(r)} ${r.account}`} onClick={() => setOpen(isOpen ? null : key)}>
                            {isOpen ? "Tutup" : "Rincian"}
                          </button>
                        )}
                      </td>
                    </tr>
                    {isOpen && r.items.map((i, n) => (
                      <tr key={n} className="sub">
                        <td className="note">{i.date ? tgl(i.date) : "Saldo awal"}</td>
                        <td className="ket note">{i.description}{i.voucherNo && ` · ${i.voucherNo}`}</td>
                        <td className="r note">{acct(i.remaining)}{i.remaining !== i.amount && <div>dari {acct(i.amount)}</div>}</td>
                        <td className="note">{i.dueDate ? tgl(i.dueDate) : "–"}</td>
                        <td /><td />
                      </tr>
                    ))}
                  </Fragment>
                );
              })}
              {!list.length && <tr><td colSpan={6} className="empty-row">{empty}</td></tr>}
            </tbody>
          </table>
        </div>
      </Panel>
    );
  };

  return (
    <>
      <PageHeader
        title="Utang & piutang"
        subtitle="Kepada siapa usaha berutang, siapa yang berutang ke usaha, dan kapan jatuh temponya."
        actions={
          <ExportMenu
            disabled={!rows.length}
            build={() => ({
              filename: `utang-piutang-${date}`, title: "Utang & Piutang per Pihak", period: `Per ${tgl(date)}`,
              columns: [
                { header: "Jenis", key: "kind" }, { header: "Pihak", key: "party" }, { header: "Akun", key: "account" }, { header: "Tanggal", key: "date" },
                { header: "Keterangan", key: "description" }, { header: "Sisa", key: "remaining", numeric: true }, { header: "Jatuh tempo", key: "dueDate" },
              ],
              rows: rows.flatMap((r) => {
                const base = { kind: r.kind === "UTANG" ? "Utang" : "Piutang", party: partyName(r), account: r.account };
                return r.balance < 0
                  ? [{ ...base, date: "", description: "Lebih bayar", remaining: acct(r.balance), dueDate: "" }]
                  : r.items.map((i) => ({ ...base, date: i.date ? tgl(i.date) : "", description: i.description, remaining: acct(i.remaining), dueDate: i.dueDate ? tgl(i.dueDate) : "" }));
              }),
            })}
          />
        }
      />
      <div className="toolbar">
        <Field label="Per akhir tanggal">
          <input type="date" min={min} max={max} value={picked} onChange={(e) => setPicked(e.target.value)} style={{ maxWidth: 200 }} />
        </Field>
        {!inRange && <p className="note neg" role="alert">Pilih tanggal {tgl(min)} – {tgl(max)}. Angka di bawah memakai {tgl(max)}.</p>}
      </div>
      {loading ? <Loading /> : error || !data ? <ErrorBox message={error ?? "Gagal memuat."} onRetry={reload} /> : (
        <div className="grid">
          <div className="kpis">
            <Kpi label="Total utang" value={rp(data.totals.payable)} sub={overdue("UTANG") ? `${rp(overdue("UTANG"))} lewat jatuh tempo` : "tidak ada yang lewat jatuh tempo"} />
            <Kpi label="Total piutang" value={rp(data.totals.receivable)} sub={overdue("PIUTANG") ? `${rp(overdue("PIUTANG"))} lewat jatuh tempo` : "tidak ada yang lewat jatuh tempo"} />
          </div>
          {rows.some((r) => !r.party) && (
            <p className="note warn-text">
              Ada transaksi atau saldo awal yang pihaknya belum dipilih. Lengkapi di Jurnal (Pihak) atau di rincian saldo awal pada Akun & Pengaturan.
            </p>
          )}
          {table("UTANG", "Utang", "Usaha harus membayar ke pihak ini.", "Tidak ada utang.")}
          {table("PIUTANG", "Piutang", "Pihak ini harus membayar ke usaha, termasuk bon karyawan.", "Tidak ada piutang.")}
          <p className="note">
            Pelunasan dicatat di Jurnal dengan memilih pihaknya, lalu dipotongkan ke tagihan paling lama dulu. Utang pajak daerah (PBJT) dan EDC yang
            belum cair tidak ada di sini; lihat Pajak dan Omzet Harian.
          </p>
        </div>
      )}
    </>
  );
}
