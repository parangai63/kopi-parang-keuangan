import { FormEvent, useEffect, useState } from "react";
import { masterApi } from "../api";
import Select from "../components/Select";
import { useApi } from "../utils/useApi";
import { useAuth } from "../context/AuthContext";
import { useToast } from "../context/ToastContext";
import { BULAN, rp } from "../utils/format";
import { ErrorBox, Field, Loading, PageHeader, Panel } from "../components/ui";
import AccountsPanel from "../components/AccountsPanel";
import ResetPanel from "../components/ResetPanel";
import MoneyInput from "../components/MoneyInput";
import type { Settings } from "../types";

const PCT_FIELDS: [keyof Settings, string][] = [
  ["pbjtRate", "Tarif PBJT"],
  ["foodCostLimit", "Batas food cost"],
  ["payrollLimit", "Batas payroll"],
  ["occupancyLimit", "Batas sewa (occupancy)"],
  ["primeCostLimit", "Batas prime cost"],
  ["netMarginTarget", "Target net margin minimal"],
  ["opsPurchaseTolerancePct", "Toleransi cek pembelian Parang-ops"],
  ["opsSalesTolerancePct", "Toleransi cek omzet Parang-ops"],
];

/** Pengaturan (owner ubah, admin lihat) + Daftar Akun & saldo awal (AccountsPanel). */
export default function SettingsPage() {
  const { user } = useAuth();
  const toast = useToast();
  const canEdit = user?.role === "OWNER";
  const settings = useApi(() => masterApi.settings(), []);
  const parties = useApi(() => masterApi.parties(), []);
  const [s, setS] = useState<Settings | null>(null);

  useEffect(() => setS(settings.data), [settings.data]);

  async function save(e: FormEvent) {
    e.preventDefault();
    if (!s) return;
    try {
      const { closedMonth: _c, fiscalYear: _f, ...body } = s;
      setS(await masterApi.saveSettings(body));
      toast("Pengaturan tersimpan.");
    } catch (err) {
      toast(err instanceof Error ? err.message : "Gagal.", "error");
    }
  }

  return (
    <>
      <PageHeader title="Akun & pengaturan" subtitle={canEdit ? "Owner dapat mengubah." : "Hanya owner yang dapat mengubah; admin melihat."} />
      <div className="grid">
        {settings.loading || !s ? (
          settings.error ? <ErrorBox message={settings.error} onRetry={settings.reload} /> : <Loading />
        ) : (
          <Panel title="Pengaturan" hint={`Tahun buku ${s.fiscalYear} · tutup buku s.d. ${s.closedMonth ? BULAN[s.closedMonth - 1] : "–"} (diubah lewat wizard Tutup Buku).`}>
            <form className="f" onSubmit={save}>
              <fieldset disabled={!canEdit}>
                <Field label="Nama usaha"><input value={s.businessName} onChange={(e) => setS({ ...s, businessName: e.target.value })} /></Field>
                <Field label="Target omzet bulanan"><MoneyInput value={s.revenueTarget} disabled={!canEdit} onChange={(v) => setS({ ...s, revenueTarget: v ?? 0 })} /></Field>
                <Field label="Batas selisih tunai per hari"><MoneyInput value={s.cashDiffThreshold} disabled={!canEdit} onChange={(v) => setS({ ...s, cashDiffThreshold: v ?? 0 })} /></Field>
                <Field label="Nota wajib mulai (0 = tidak wajib)"><MoneyInput value={s.receiptRequiredFrom} disabled={!canEdit} onChange={(v) => setS({ ...s, receiptRequiredFrom: v ?? 0 })} /></Field>
                <Field label="Laporan disusun oleh (nama di tanda tangan)"><input maxLength={60} value={s.preparedBy} onChange={(e) => setS({ ...s, preparedBy: e.target.value })} /></Field>
                <Field label="Laporan disetujui oleh (nama di tanda tangan)"><input maxLength={60} value={s.approvedBy} onChange={(e) => setS({ ...s, approvedBy: e.target.value })} /></Field>
                {PCT_FIELDS.map(([k, label]) => (
                  <Field key={k} label={`${label} (%)`}>
                    <input
                      className="money"
                      type="number"
                      step="0.1"
                      min={0}
                      max={100}
                      value={Math.round((s[k] as number) * 1000) / 10}
                      onChange={(e) => setS({ ...s, [k]: Number(e.target.value) / 100 })}
                    />
                  </Field>
                ))}
                <p className="note wide" style={{ gridColumn: "1 / -1", margin: "8px 0 0" }}>
                  <strong>Sewa otomatis.</strong> Harga sewa per tahun, dibayar per bulan. Mulai bulan yang dipilih, setiap tanggal 1 aplikasi
                  mencatat Biaya Sewa Tempat sebesar 1/12 harga tahunan sebagai utang ke pemilik tempat. Pelunasannya lewat tombol cepat
                  "Bayar sewa" di Jurnal. Jangan catat sewa bulan yang sama secara manual lagi.
                </p>
                <Field label="Harga sewa per tahun (0 = tidak aktif)"><MoneyInput value={s.rentAnnual} disabled={!canEdit} onChange={(v) => setS({ ...s, rentAnnual: v ?? 0 })} /></Field>
                <Field label="Mulai bulan">
                  <select value={s.rentStartMonth} onChange={(e) => setS({ ...s, rentStartMonth: Number(e.target.value) })}>
                    <option value={0}>Tidak aktif</option>
                    {BULAN.map((b, i) => <option key={b} value={i + 1} disabled={i + 1 <= s.closedMonth}>{b} {s.fiscalYear}{i + 1 <= s.closedMonth ? " (sudah ditutup)" : ""}</option>)}
                  </select>
                </Field>
                <Field label="Jatuh tempo tiap bulan (tanggal)">
                  <input type="number" min={1} max={31} value={s.rentDueDay} onChange={(e) => setS({ ...s, rentDueDay: Number(e.target.value) })} />
                </Field>
                <Field label="Pemilik tempat (pihak)">
                  <Select<number | "">
                    value={s.rentPartyId ?? ""} onChange={(v) => setS({ ...s, rentPartyId: v === "" ? null : v })}
                    options={(parties.data ?? []).filter((p) => p.isActive || p.id === s.rentPartyId).map((p) => ({ value: p.id, label: p.name }))}
                    placeholder="Pilih pihak…" allowEmpty ariaLabel="Pemilik tempat"
                  />
                </Field>
                {s.rentAnnual > 0 && s.rentStartMonth > 0 && (
                  <p className="note" style={{ gridColumn: "1 / -1", margin: 0 }}>
                    Per bulan: {rp(Math.round(s.rentAnnual / 12))}, mulai {BULAN[s.rentStartMonth - 1]} {s.fiscalYear}, jatuh tempo tanggal {s.rentDueDay}.
                  </p>
                )}
                <div className="checkrow">
                  <label className="check"><input type="checkbox" checked={s.priceIncludesTax} onChange={(e) => setS({ ...s, priceIncludesTax: e.target.checked })} /> Harga menu sudah termasuk PBJT</label>
                  <label className="check"><input type="checkbox" checked={s.accruePbjt} onChange={(e) => setS({ ...s, accruePbjt: e.target.checked })} /> Akui estimasi PBJT kurang bayar</label>
                </div>
              </fieldset>
              {canEdit && <div className="btns"><button className="btn" type="submit">Simpan pengaturan</button></div>}
            </form>
          </Panel>
        )}

        <AccountsPanel />
        {canEdit && <ResetPanel />}
      </div>
    </>
  );
}
