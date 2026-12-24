import { FormEvent, useState } from "react";
import { payrollApi } from "../../api";
import { useToast } from "../../context/ToastContext";
import type { PayrollSetup as Setup } from "../../types";
import MoneyInput from "../MoneyInput";
import Select from "../Select";
import { Field, Panel } from "../ui";

const LATE = [
  { value: "NONE" as const, label: "Tidak dipotong (hanya dicatat)" },
  { value: "PER_EVENT" as const, label: "Per kejadian telat" },
  { value: "PER_MINUTE" as const, label: "Per menit telat" },
];

/** Tarif per karyawan dan aturan gaji. Berlaku untuk gaji yang belum disetujui; gaji lama tidak ikut berubah. */
export default function PayrollSetup({ data, onSaved }: { data: Setup; onSaved: (s: Setup) => void }) {
  const toast = useToast();
  const [rules, setRules] = useState(data.rules);
  const [staff, setStaff] = useState(data.staff);
  const [busy, setBusy] = useState(false);
  const patch = (partyId: number, p: Partial<Setup["staff"][number]>) => setStaff(staff.map((s) => (s.partyId === partyId ? { ...s, ...p } : s)));

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      const saved = await payrollApi.saveSetup({ rules, staff });
      toast("Tarif dan aturan gaji tersimpan.");
      onSaved(saved);
    } catch (err) {
      toast(err instanceof Error ? err.message : "Gagal menyimpan.", "error");
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="f" onSubmit={submit}>
      <Panel title="Aturan" hint="Berlaku untuk semua karyawan. Gaji yang sudah disetujui tidak ikut berubah.">
        <fieldset>
          <Field label="Potongan telat">
            <Select value={rules.lateMode} options={LATE} onChange={(v) => v && setRules({ ...rules, lateMode: v })} searchable={false} ariaLabel="Potongan telat" />
          </Field>
          {rules.lateMode !== "NONE" && (
            <Field label={rules.lateMode === "PER_EVENT" ? "Rp per kejadian" : "Rp per menit"}>
              <MoneyInput value={rules.lateAmount || null} onChange={(v) => setRules({ ...rules, lateAmount: v ?? 0 })} />
            </Field>
          )}
        </fieldset>
        <label className="note" style={{ display: "block", marginTop: 12 }}>
          <input type="checkbox" checked={rules.sickPaid} onChange={(e) => setRules({ ...rules, sickPaid: e.target.checked })} /> Sakit dengan surat dokter tetap dibayar tarif harian (tanpa uang makan)
        </label>
        <label className="note" style={{ display: "block", marginTop: 8 }}>
          <input type="checkbox" checked={rules.halfDayMeal} onChange={(e) => setRules({ ...rules, halfDayMeal: e.target.checked })} /> Setengah hari tetap dapat uang makan penuh
        </label>
      </Panel>
      <Panel title="Tarif per karyawan" hint="Daftar nama diambil dari menu Pihak (jenis Karyawan). Hanya owner yang bisa membuka halaman ini.">
        {!staff.length ? <p className="note">Belum ada karyawan. Tambahkan dulu di menu Pihak.</p> : (
          <div className="tw">
            <table className="t rep pay">
              <thead><tr><th>Karyawan</th><th>Jabatan</th><th className="r">Tarif per hari</th><th className="r">Uang makan per hari</th><th className="r">Lembur per jam</th></tr></thead>
              <tbody>
                {staff.map((s) => (
                  <tr key={s.partyId}>
                    <td>{s.name}</td>
                    <td><label className="fld"><input aria-label={`Jabatan ${s.name}`} autoComplete="off" value={s.position} onChange={(e) => patch(s.partyId, { position: e.target.value })} /></label></td>
                    <td><label className="fld"><MoneyInput ariaLabel={`Tarif per hari ${s.name}`} value={s.dailyRate} onChange={(v) => patch(s.partyId, { dailyRate: v })} /></label></td>
                    <td><label className="fld"><MoneyInput ariaLabel={`Uang makan ${s.name}`} value={s.mealPerDay || null} onChange={(v) => patch(s.partyId, { mealPerDay: v ?? 0 })} /></label></td>
                    <td><label className="fld"><MoneyInput ariaLabel={`Lembur per jam ${s.name}`} value={s.overtimePerHour || null} onChange={(v) => patch(s.partyId, { overtimePerHour: v ?? 0 })} /></label></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>
      <div className="btns"><button className="btn" type="submit" disabled={busy}>{busy ? "Menyimpan…" : "Simpan tarif & aturan"}</button></div>
    </form>
  );
}
