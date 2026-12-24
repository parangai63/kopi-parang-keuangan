import { useState } from "react";
import { payrollApi } from "../../api";
import { useToast } from "../../context/ToastContext";
import { BULAN, num, rp, tgl } from "../../utils/format";
import type { Account, PayrollAttendance, PayrollDetail } from "../../types";
import MoneyInput from "../MoneyInput";
import Select from "../Select";
import { Field, LockNote, Panel } from "../ui";

/** Angka hari/jam: kosong = 0; jam lembur boleh koma (1,5). */
function CountInput({ value, onChange, label, decimal }: { value: number; onChange: (n: number) => void; label: string; decimal?: boolean }) {
  const [text, setText] = useState(value ? String(value).replace(".", ",") : "");
  return (
    <label className="fld">
      <input
        className="money" inputMode={decimal ? "decimal" : "numeric"} autoComplete="off" aria-label={label} placeholder="0" value={text}
        onChange={(e) => {
          const t = e.target.value.replace(decimal ? /[^\d,.]/g : /\D/g, "");
          setText(t);
          onChange(Number(t.replace(",", ".")));
        }}
      />
    </label>
  );
}

/** Lembar satu gajian: isi absensi (draf), periksa hasilnya, lalu setujui. */
export default function PayrollSheet({ data, accounts, onChange, onDirty, onDeleted }: {
  data: PayrollDetail; accounts: Account[]; onChange: (d: PayrollDetail) => void; onDirty: (dirty: boolean) => void; onDeleted: () => void;
}) {
  const toast = useToast();
  const draft = data.status === "DRAFT";
  const [head, setHead] = useState({ startDate: data.startDate, endDate: data.endDate, payDate: data.payDate, cashAccountId: data.cashAccountId });
  const [lines, setLines] = useState(() => data.rows.map((r) => ({ partyId: r.partyId, name: r.name, bonBalance: r.bonBalance, note: r.note, ...r.attendance })));
  const [dirty, setDirtyState] = useState(false);
  const [busy, setBusy] = useState(false);
  const month = `${BULAN[data.month - 1]} ${data.year}`;
  const setDirty = (d: boolean) => { setDirtyState(d); onDirty(d); };
  const patchHead = (p: Partial<typeof head>) => { setHead({ ...head, ...p }); setDirty(true); };
  const patch = (partyId: number, p: Partial<PayrollAttendance & { note: string }>) => {
    setLines((ls) => ls.map((l) => (l.partyId === partyId ? { ...l, ...p } : l)));
    setDirty(true);
  };

  async function run(fn: () => Promise<PayrollDetail>, message: string) {
    setBusy(true);
    try {
      const saved = await fn();
      setDirty(false);
      toast(message);
      onChange(saved);
    } catch (e) {
      toast(e instanceof Error ? e.message : "Gagal.", "error");
    } finally {
      setBusy(false);
    }
  }
  const save = () => run(() => payrollApi.save(data.id, { ...head, lines: lines.map(({ name: _n, bonBalance: _b, ...l }) => l) }), "Tersimpan dan dihitung ulang.");
  const approve = () => {
    const warn = data.warnings.length ? `\n\nPerhatikan:\n- ${data.warnings.join("\n- ")}` : "";
    if (!window.confirm(`Setujui gaji ${month}?\n\nTotal diserahkan ${rp(data.totals.net)} pada ${tgl(data.payDate)}. Absensi dikunci dan jurnalnya dibuat otomatis.${warn}`)) return;
    run(() => payrollApi.approve(data.id, data.totals.net), `Gaji ${month} disetujui. Jurnalnya sudah dibuat.`);
  };
  const reopen = () => {
    if (!window.confirm(`Batalkan persetujuan gaji ${month}? Jurnal ${data.vouchers.join(", ")} ikut dibatalkan dan absensinya bisa diperbaiki lagi.`)) return;
    run(() => payrollApi.reopen(data.id), "Persetujuan dibatalkan. Gaji bisa diperbaiki lagi.");
  };
  async function remove() {
    if (!window.confirm(`Hapus draf gaji ${month} beserta absensi yang sudah diisi?`)) return;
    try {
      await payrollApi.remove(data.id);
      setDirty(false);
      toast("Draf dihapus.");
      onDeleted();
    } catch (e) {
      toast(e instanceof Error ? e.message : "Gagal.", "error");
    }
  }

  const perMinute = data.rules.lateMode === "PER_MINUTE";
  const cash = accounts.filter((a) => a.isActive && a.cashCategory === "KAS").map((a) => ({ value: a.id, label: a.name }));
  const t = data.totals;

  return (
    <>
      {!draft && <LockNote>Sudah disetujui, dibayar {tgl(data.payDate)}. Jurnal: {data.vouchers.join(", ") || "–"}.</LockNote>}
      {draft && (
        <Panel title="1. Isi absensi" hint={`Periode ${data.days} hari. Isi jumlahnya per orang, lalu tekan Simpan & hitung.`} className="mb-4">
          <div className="f">
            <fieldset>
              <Field label="Mulai"><input type="date" value={head.startDate} onChange={(e) => patchHead({ startDate: e.target.value })} /></Field>
              <Field label="Sampai"><input type="date" value={head.endDate} onChange={(e) => patchHead({ endDate: e.target.value })} /></Field>
              <Field label="Tanggal bayar"><input type="date" value={head.payDate} onChange={(e) => patchHead({ payDate: e.target.value })} /></Field>
              <Field label="Dibayar dari">
                <Select value={head.cashAccountId ?? ""} options={cash} onChange={(v) => patchHead({ cashAccountId: v || null })} placeholder="Pilih kas…" searchable={false} ariaLabel="Dibayar dari" />
              </Field>
            </fieldset>
          </div>
          <div className="tw" style={{ marginTop: 14 }}>
            <table className="t rep pay">
              <thead>
                <tr>
                  <th>Karyawan</th><th className="r">Masuk (hari)</th><th className="r">½ hari</th><th className="r">Sakit</th><th className="r">Izin</th>
                  <th className="r">Telat ({perMinute ? "menit" : "kali"})</th><th className="r">Lembur (jam)</th><th className="r">Bonus</th><th className="r">Potong bon</th><th>Catatan</th>
                </tr>
              </thead>
              <tbody>
                {lines.map((l) => (
                  <tr key={l.partyId}>
                    <td>{l.name}</td>
                    <td><CountInput label={`Hari masuk ${l.name}`} value={l.fullDays} onChange={(n) => patch(l.partyId, { fullDays: n })} /></td>
                    <td><CountInput label={`Setengah hari ${l.name}`} value={l.halfDays} onChange={(n) => patch(l.partyId, { halfDays: n })} /></td>
                    <td><CountInput label={`Sakit ${l.name}`} value={l.sickDays} onChange={(n) => patch(l.partyId, { sickDays: n })} /></td>
                    <td><CountInput label={`Izin ${l.name}`} value={l.leaveDays} onChange={(n) => patch(l.partyId, { leaveDays: n })} /></td>
                    <td>
                      <CountInput key={String(perMinute)} label={`Telat ${l.name}`} value={perMinute ? l.lateMinutes : l.lateCount} onChange={(n) => patch(l.partyId, perMinute ? { lateMinutes: n } : { lateCount: n })} />
                    </td>
                    <td><CountInput decimal label={`Jam lembur ${l.name}`} value={l.overtimeHours} onChange={(n) => patch(l.partyId, { overtimeHours: n })} /></td>
                    <td className="uang"><label className="fld"><MoneyInput ariaLabel={`Bonus ${l.name}`} value={l.bonus || null} placeholder="0" onChange={(v) => patch(l.partyId, { bonus: v ?? 0 })} /></label></td>
                    <td className="uang">
                      <label className="fld"><MoneyInput ariaLabel={`Potong bon ${l.name}`} value={l.bonCut || null} placeholder="0" onChange={(v) => patch(l.partyId, { bonCut: v ?? 0 })} /></label>
                      {l.bonBalance > 0 && (
                        <button type="button" className="btn ghost sm" style={{ marginTop: 4 }} onClick={() => patch(l.partyId, { bonCut: l.bonBalance })}>Sisa bon {num(l.bonBalance)}</button>
                      )}
                    </td>
                    <td className="uang"><label className="fld"><input aria-label={`Catatan ${l.name}`} autoComplete="off" value={l.note} onChange={(e) => patch(l.partyId, { note: e.target.value })} /></label></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="btns" style={{ marginTop: 14 }}>
            <button className="btn" onClick={save} disabled={busy}>{busy ? "Memproses…" : "Simpan & hitung"}</button>
            <button className="btn ghost" onClick={remove} disabled={busy}>Hapus draf</button>
          </div>
        </Panel>
      )}

      <Panel title={draft ? "2. Periksa hasilnya" : "Rincian gaji"} hint={dirty ? "Ada isian yang belum disimpan. Tekan Simpan & hitung untuk memperbarui angka di bawah." : undefined} className="mb-4">
        <div className="tw" style={dirty ? { opacity: .5 } : undefined}>
          <table className="t rep">
            <thead>
              <tr>
                <th>Karyawan</th><th className="r">Gaji pokok</th><th className="r">Uang makan</th><th className="r">Lembur</th><th className="r">Bonus</th>
                <th className="r">Potongan telat</th><th className="r">Potongan bon</th><th className="r">Diterima</th>
              </tr>
            </thead>
            <tbody>
              {data.rows.map((r) => (
                <tr key={r.partyId}>
                  <td>{r.name}{r.position && <span className="note"> · {r.position}</span>}{r.note && <div className="note">{r.note}</div>}</td>
                  <td className="r">{num(r.amounts.base)}</td><td className="r">{num(r.amounts.meal)}</td><td className="r">{num(r.amounts.overtime)}</td><td className="r">{num(r.amounts.bonus)}</td>
                  <td className="r">{r.amounts.lateCut ? `(${num(r.amounts.lateCut)})` : 0}</td><td className="r">{r.amounts.bonCut ? `(${num(r.amounts.bonCut)})` : 0}</td>
                  <td className="r"><b>{num(r.amounts.net)}</b></td>
                </tr>
              ))}
              <tr className="grand">
                <td>Total</td><td className="r">{num(t.base)}</td><td className="r">{num(t.meal)}</td><td className="r">{num(t.overtime)}</td><td className="r">{num(t.bonus)}</td>
                <td className="r">{t.lateCut ? `(${num(t.lateCut)})` : 0}</td><td className="r">{t.bonCut ? `(${num(t.bonCut)})` : 0}</td><td className="r">{num(t.net)}</td>
              </tr>
            </tbody>
          </table>
        </div>
        <p className="note" style={{ marginTop: 10 }}>Beban Gaji {rp(t.gross)} = uang yang diserahkan {rp(t.net)} + potongan bon {rp(t.bonCut)}.</p>
        {data.problems.map((p) => <p key={p} className="note neg">Harus dibetulkan: {p}</p>)}
        {data.warnings.map((w) => <p key={w} className="note warn-text">Periksa: {w}</p>)}
      </Panel>

      {draft ? (
        <Panel title="3. Setujui" hint="Setelah disetujui, absensi dikunci dan jurnal gaji dibuat otomatis. Jangan dicatat lagi di menu Jurnal.">
          <div className="btns">
            <button className="btn" onClick={approve} disabled={busy || dirty || !data.cashAccountId || data.problems.length > 0}>Setujui & buat jurnal</button>
            {dirty ? <span className="note">Simpan & hitung dulu.</span> : !data.cashAccountId ? <span className="note">Pilih "Dibayar dari", lalu Simpan & hitung.</span> : data.problems.length > 0 && <span className="note">Betulkan dulu yang ditandai di atas.</span>}
          </div>
        </Panel>
      ) : (
        <div className="btns"><button className="btn ghost" onClick={reopen} disabled={busy}>Batalkan persetujuan</button></div>
      )}
    </>
  );
}
