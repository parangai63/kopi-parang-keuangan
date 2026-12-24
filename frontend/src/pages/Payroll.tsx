import { useState } from "react";
import { masterApi, payrollApi } from "../api";
import ExportMenu from "../components/ExportMenu";
import PayrollSetup from "../components/payroll/PayrollSetup";
import PayrollSheet from "../components/payroll/PayrollSheet";
import { recapExport, slipExport } from "../components/payroll/slips";
import Select from "../components/Select";
import { ErrorBox, Field, Loading, PageHeader, Panel } from "../components/ui";
import { useToast } from "../context/ToastContext";
import { BULAN, tgl, todayJakarta } from "../utils/format";
import { useApi } from "../utils/useApi";

/** Gaji karyawan (owner): pilih bulan, isi absensi, periksa, setujui. */
export default function PayrollPage() {
  const toast = useToast();
  const list = useApi(() => payrollApi.list(), []);
  const accounts = useApi(() => masterApi.accounts(), []);
  const setup = useApi(() => payrollApi.setup(), []);
  const [picked, setPicked] = useState<number | null>(null);
  const [showSetup, setShowSetup] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);

  const year = list.data?.year ?? 0;
  const firstOpen = Math.min((list.data?.closedMonth ?? 0) + 1, 12);
  // Bulan berjalan; di tahun buku lain, bulan pertama yang belum ditutup.
  const today = todayJakarta();
  const month = picked ?? (today.startsWith(String(year)) ? Number(today.slice(5, 7)) : firstOpen);
  const current = list.data?.rows.find((r) => r.month === month);
  const detail = useApi(() => (current ? payrollApi.get(current.id) : Promise.resolve(null)), [current?.id ?? 0]);
  const d = detail.data;

  const leaveOk = () => !dirty || window.confirm("Ada absensi yang belum disimpan. Tinggalkan tanpa menyimpan?");
  async function start() {
    setBusy(true);
    try {
      await payrollApi.create(month);
      await list.reload();
    } catch (e) {
      toast(e instanceof Error ? e.message : "Gagal.", "error");
    } finally {
      setBusy(false);
    }
  }

  const loading = list.loading || accounts.loading || setup.loading;
  const error = list.error ?? accounts.error ?? setup.error;
  if (loading) return <><PageHeader title="Gaji" /><Loading /></>;
  if (error || !list.data || !setup.data || !accounts.data) {
    return <><PageHeader title="Gaji" /><ErrorBox message={error ?? "Gagal memuat."} onRetry={() => { list.reload(); accounts.reload(); setup.reload(); }} /></>;
  }
  const noRate = setup.data.staff.filter((s) => s.dailyRate === null).length;

  return (
    <>
      <PageHeader
        title="Gaji"
        subtitle={showSetup ? "Tarif & aturan" : d ? `${BULAN[month - 1]} ${year} · ${tgl(d.startDate)} – ${tgl(d.endDate)} · ${d.status === "DRAFT" ? "draf" : "sudah disetujui"}` : `${BULAN[month - 1]} ${year}`}
        actions={
          <>
            <button className="btn ghost" onClick={() => { if (leaveOk()) { setDirty(false); setShowSetup(!showSetup); } }}>{showSetup ? "Kembali ke gaji" : "Tarif & aturan"}</button>
            {d && !showSetup && <ExportMenu label="Rekap" disabled={dirty} build={() => recapExport(d)} />}
            {d && !showSetup && <ExportMenu label="Slip gaji" disabled={dirty || d.status === "DRAFT"} build={() => slipExport(d)} />}
          </>
        }
      />
      {showSetup ? (
        <PayrollSetup data={setup.data} onSaved={(s) => { setup.setData(s); detail.reload(); setShowSetup(false); }} />
      ) : (
        <>
          <div className="toolbar">
            <Field label="Bulan gajian">
              <Select
                value={month} searchable={false} ariaLabel="Bulan gajian"
                options={BULAN.map((b, i) => {
                  const p = list.data!.rows.find((r) => r.month === i + 1);
                  return { value: i + 1, label: b, hint: p ? (p.status === "DRAFT" ? "draf" : "disetujui") : undefined };
                })}
                onChange={(v) => { if (v && leaveOk()) { setDirty(false); setPicked(v); } }}
              />
            </Field>
          </div>
          {noRate > 0 && <p className="note warn-text" style={{ margin: "0 0 12px" }}>{noRate} karyawan belum punya tarif. Isi di tombol Tarif & aturan.</p>}
          {!current ? (
            <Panel title={`Gaji ${BULAN[month - 1]} belum dibuat`} hint="Periodenya terisi otomatis sampai tanggal 28, melanjutkan gajian sebelumnya. Tanggalnya masih bisa diubah.">
              <button className="btn" onClick={start} disabled={busy}>{busy ? "Menyiapkan…" : `Hitung gaji ${BULAN[month - 1]}`}</button>
            </Panel>
          ) : detail.error ? <ErrorBox message={detail.error} onRetry={detail.reload} /> : !d ? <Loading /> : (
            // key: data baru dari server memasang ulang form dengan angka yang tersimpan.
            <PayrollSheet
              key={`${d.id}-${JSON.stringify(d)}`} data={d} accounts={accounts.data} onDirty={setDirty}
              onChange={(x) => { detail.setData(x); list.reload(); }} onDeleted={() => list.reload()}
            />
          )}
        </>
      )}
    </>
  );
}
