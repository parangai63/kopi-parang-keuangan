import { useState } from "react";
import { Trash2 } from "lucide-react";
import { reconciliationApi } from "../api";
import { useApi } from "../utils/useApi";
import { useAuth } from "../context/AuthContext";
import { useToast } from "../context/ToastContext";
import { acct, rp, tgl, todayJakarta } from "../utils/format";
import { ErrorBox, Field, Loading, PageHeader, Panel, Pill } from "../components/ui";
import ExportMenu from "../components/ExportMenu";
import ReconcileCard from "../components/ReconcileCard";

/** Cocokkan Saldo mingguan per akun kas: aplikasi vs mutasi bank / hitung fisik. */
export default function ReconciliationPage() {
  const { user } = useAuth();
  const toast = useToast();
  const year = user?.fiscalYear ?? 0;
  const today = todayJakarta();
  const min = `${year}-01-01`;
  const max = today < `${year}-12-31` ? today : `${year}-12-31`;
  const [picked, setPicked] = useState(max);
  const inRange = picked >= min && picked <= max;
  const date = inRange ? picked : max;
  const { data, loading, error, reload } = useApi(() => reconciliationApi.list(date), [date]);
  const isOwner = user?.role === "OWNER";

  async function voidRow(id: number, label: string) {
    if (!window.confirm(`Batalkan catatan ${label}? Catatan tetap ada di riwayat perubahan.`)) return;
    try {
      await reconciliationApi.void(id);
      toast("Catatan dibatalkan.");
      reload();
    } catch (e) {
      toast(e instanceof Error ? e.message : "Gagal membatalkan.", "error");
    }
  }

  const rows = data?.history ?? [];
  return (
    <>
      <PageHeader
        title="Cocokkan saldo"
        subtitle="Bandingkan kas di aplikasi dengan uang sebenarnya, sebaiknya seminggu sekali."
        actions={
          <ExportMenu
            disabled={!rows.length}
            build={() => ({
              filename: `cocokkan-saldo-${year}`, title: "Cocokkan Saldo Kas", period: `Tahun buku ${year}`,
              columns: [
                { header: "Tanggal", key: "date" }, { header: "Akun", key: "accountName" }, { header: "Menurut aplikasi", key: "book", numeric: true },
                { header: "Sebenarnya", key: "actual", numeric: true }, { header: "Selisih", key: "diff", numeric: true },
                { header: "Penjelasan", key: "note" }, { header: "Dicatat oleh", key: "createdBy" },
              ],
              rows: rows.map((r) => ({ ...r, date: tgl(r.date), book: acct(r.bookBalance), actual: acct(r.actualBalance), diff: acct(r.difference), note: r.note ?? "" })),
            })}
          />
        }
      />
      <div className="toolbar">
        <Field label="Saldo per akhir tanggal">
          <input type="date" min={min} max={max} value={picked} onChange={(e) => setPicked(e.target.value)} style={{ maxWidth: 200 }} />
        </Field>
        {!inRange && <p className="note neg" role="alert">Pilih tanggal {tgl(min)} – {tgl(max)}. Angka di bawah memakai {tgl(max)}.</p>}
      </div>
      {loading ? <Loading /> : error || !data ? <ErrorBox message={error ?? "Gagal memuat."} onRetry={reload} /> : (
        <div className="grid">
          <div style={{ display: "grid", gap: 18, alignItems: "start", gridTemplateColumns: "repeat(auto-fit, minmax(min(280px, 100%), 1fr))" }}>
            {data.accounts.map((a) => (
              <ReconcileCard key={`${a.id}-${date}`} account={a} date={date} onStale={reload} onSaved={(name) => { toast(`${name} per ${tgl(date)} tersimpan.`); reload(); }} />
            ))}
          </div>
          <p className="note">Menyimpan di sini tidak mengubah laporan. Bila selisihnya karena transaksi yang terlewat atau salah, betulkan di Jurnal atau Omzet Harian, lalu cocokkan lagi.</p>
          <Panel title="Riwayat">
            <div className="tw">
              <table className="t">
                <thead><tr><th>Tanggal</th><th>Akun</th><th className="r">Menurut aplikasi</th><th className="r">Sebenarnya</th><th className="r">Selisih</th><th>Penjelasan</th><th>Dicatat oleh</th>{isOwner && <th />}</tr></thead>
                <tbody>
                  {rows.map((r) => (
                    <tr key={r.id}>
                      <td className="acc">{tgl(r.date)}</td>
                      <td className="acc">{r.accountName}</td>
                      <td className="r">{acct(r.bookBalance)}</td>
                      <td className="r">{acct(r.actualBalance)}</td>
                      <td className="r">{r.difference === 0 ? <Pill tone="ok">cocok</Pill> : <span className="neg">{acct(r.difference)}</span>}</td>
                      <td className="ket">
                        {r.note}
                        {r.currentBookBalance !== r.bookBalance && (
                          <div className="note">Saldo aplikasi tanggal ini sekarang {rp(r.currentBookBalance)}, selisihnya menjadi {rp(r.actualBalance - r.currentBookBalance)}.</div>
                        )}
                      </td>
                      <td className="acc">{r.createdBy}</td>
                      {isOwner && (
                        <td className="act">
                          <button className="iconbtn" title="Batalkan" aria-label={`Batalkan ${r.accountName} ${tgl(r.date)}`} onClick={() => voidRow(r.id, `${r.accountName} ${tgl(r.date)}`)}><Trash2 /></button>
                        </td>
                      )}
                    </tr>
                  ))}
                  {!rows.length && <tr><td colSpan={isOwner ? 8 : 7} className="empty-row">Belum ada catatan.</td></tr>}
                </tbody>
              </table>
            </div>
          </Panel>
        </div>
      )}
    </>
  );
}
