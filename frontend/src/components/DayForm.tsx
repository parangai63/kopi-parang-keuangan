import { FormEvent, useMemo, useState } from "react";
import { dailyApi } from "../api";
import { useToast } from "../context/ToastContext";
import { acct, BULAN, dayOfWeek, HARI, num, tgl } from "../utils/format";
import { calcDay, calcShift, combineShifts } from "../utils/calcDay";
import { CalcList, Field, LockNote, Pill, statusTone } from "./ui";
import MoneyInput from "./MoneyInput";
import BonEditor, { BonRow, bonsToPayload } from "./BonEditor";
import type { DailyDay, DailyShift, DayCalc } from "../types";

// ---------- tanggal gabungan (data lama) ----------
const GROUPS = [
  ["Angka tutup kasir Majoo", [["cashPos", "Tunai (POS)"], ["edcPos", "EDC / QRIS (POS)"]]],
  ["Realisasi masuk kas", [["cashShift1", "Setoran tunai shift 1"], ["cashShift2", "Setoran tunai shift 2"], ["edcSettled", "Settlement EDC"]]],
  ["Penjelasan selisih tunai", [["compliment", "Compliment"], ["ownerBill", "Bill owner"]]],
  ["Operasional", [["itemsSold", "Produk terjual"], ["transactions", "Jumlah transaksi"]]],
] as const;
type Key = "cashPos" | "edcPos" | "cashShift1" | "cashShift2" | "edcSettled" | "compliment" | "ownerBill" | "itemsSold" | "transactions";

// ---------- tanggal per shift ----------
export const SHIFT_GROUPS = [
  ["Angka tutup kasir Majoo", [["cashPos", "Tunai (POS)"], ["edcPos", "EDC / QRIS (POS)"]]],
  ["Realisasi masuk kas", [["cashDeposit", "Setoran tunai"], ["edcSettled", "Settlement EDC"]]],
  ["Penjelasan selisih tunai", [["compliment", "Compliment"], ["ownerBill", "Bill owner"]]],
  ["Operasional", [["itemsSold", "Produk terjual"], ["transactions", "Jumlah transaksi"]]],
] as const;
export type ShiftKey = "cashPos" | "edcPos" | "cashDeposit" | "edcSettled" | "compliment" | "ownerBill" | "itemsSold" | "transactions";
export type ShiftValues = Record<ShiftKey, number | null>;

export const shiftValues = (s: DailyShift): ShiftValues => ({
  cashPos: s.cashPos, edcPos: s.edcPos, cashDeposit: s.cashDeposit, edcSettled: s.edcSettled,
  compliment: s.compliment, ownerBill: s.ownerBill, itemsSold: s.itemsSold, transactions: s.transactions,
});
const bonRows = (bons: DailyDay["bons"]): BonRow[] => bons.map((b) => ({ partyId: b.partyId, amount: b.amount }));
const bonTotal = (rows: BonRow[]) => rows.reduce((s, b) => s + (b.amount ?? 0), 0);

interface Props {
  day: DailyDay;
  locked: boolean;
  threshold: number;
  staff: { id: number; name: string }[];
  /** tambah karyawan baru dari dropdown bon (owner/admin) */
  onCreateStaff?: (name: string) => Promise<number>;
  onRemoveStaff?: (id: number) => Promise<string>;
  canVerify: boolean;
  onSaved: () => void;
  onClose: () => void;
}

/** Form satu tanggal untuk admin/owner, dengan pratinjau hitungan langsung (rumus sama dengan server). */
export default function DayForm(props: Props) {
  const { day, locked } = props;
  const [split, setSplit] = useState(false);
  // Tanggal lama yang sudah berisi angka gabungan tetap ditampilkan gabungan, kecuali admin memisahkannya.
  if (day.mode === "gabungan" && !split) return <CombinedForm {...props} onSplit={locked ? undefined : () => setSplit(true)} />;
  return <ShiftForm {...props} convert={day.mode === "gabungan"} onCancelSplit={split ? () => setSplit(false) : undefined} />;
}

function Header({ day, status }: { day: DailyDay; status: DayCalc["status"] }) {
  return (
    <h2>
      {HARI[dayOfWeek(day.date)]}, {tgl(day.date)} {status && <Pill tone={statusTone(status)}>{status}</Pill>}{" "}
      {day.verifiedAt && <Pill tone="auto">diverifikasi</Pill>}
    </h2>
  );
}

function Locked({ day }: { day: DailyDay }) {
  const month = Number(day.date.slice(5, 7));
  return <LockNote>Bulan {BULAN[month - 1]} sudah ditutup (atau tanggal belum terjadi). Owner harus membuka kembali bulan ini untuk mengubah data.</LockNote>;
}

function useVerify(day: DailyDay, onSaved: () => void) {
  const toast = useToast();
  return async () => {
    try {
      await dailyApi.verify(day.date);
      toast(`Realisasi ${tgl(day.date)} diverifikasi. Kasir tidak bisa mengubahnya lagi.`);
      onSaved();
    } catch (err) {
      toast(err instanceof Error ? err.message : "Gagal verifikasi.", "error");
    }
  };
}

function calcRows(x: DayCalc, threshold: number) {
  return [
    { label: "Total tercatat", value: num(x.totalPos) },
    { label: "Total realisasi", value: num(x.totalRealized) },
    { label: "Selisih tunai", value: acct(x.cashDiff) },
    { label: "Selisih tunai tak terjelaskan", value: acct(x.unexplainedCash), cls: Math.abs(x.unexplainedCash) > threshold ? "neg" : "" },
    { label: "Selisih EDC", value: acct(x.edcDiff) },
    { label: "Omzet bersih", value: num(x.netRevenue), big: true },
    { label: "Rata-rata / transaksi", value: x.avgTicket ? num(x.avgTicket) : "–" },
  ];
}

/** Ringkasan berdampingan: shift 1, shift 2, total hari. */
function ShiftTable({ parts, total, threshold }: { parts: DayCalc[]; total: DayCalc; threshold: number }) {
  const cols = [...parts, total];
  const row = (label: string, f: (x: DayCalc) => string, cls?: (x: DayCalc) => string, strong = false) => (
    <tr className={strong ? "strong" : ""}>
      <th scope="row">{label}</th>
      {cols.map((x, i) => <td key={i} className={cls?.(x) ?? ""}>{f(x)}</td>)}
    </tr>
  );
  return (
    <div className="shift-table">
      <table>
        <thead>
          <tr><th />{["Shift 1", "Shift 2", "Hari ini"].map((h) => <th key={h} scope="col">{h}</th>)}</tr>
        </thead>
        <tbody>
          <tr>
            <th scope="row">Status</th>
            {cols.map((x, i) => <td key={i}>{x.status ? <Pill tone={statusTone(x.status)}>{x.status}</Pill> : "–"}</td>)}
          </tr>
          {row("Total tercatat", (x) => num(x.totalPos))}
          {row("Total realisasi", (x) => num(x.totalRealized))}
          {row("Selisih tak terjelaskan", (x) => acct(x.unexplainedCash), (x) => (Math.abs(x.unexplainedCash) > threshold ? "neg" : ""))}
          {row("Selisih EDC", (x) => acct(x.edcDiff))}
          {row("Omzet bersih", (x) => num(x.netRevenue), undefined, true)}
        </tbody>
      </table>
    </div>
  );
}

function ShiftForm({ day, locked, threshold, staff, onCreateStaff, onRemoveStaff, canVerify, onSaved, onClose, convert, onCancelSplit }: Props & { convert: boolean; onCancelSplit?: () => void }) {
  const toast = useToast();
  const verify = useVerify(day, onSaved);
  const [v, setV] = useState<ShiftValues[]>(() => day.shifts.map(shiftValues));
  const [bons, setBons] = useState<BonRow[][]>(() => day.shifts.map((s) => bonRows(s.bons)));
  const [busy, setBusy] = useState(false);
  const parts = useMemo(() => v.map((s, i) => calcShift({ ...s, bonTotal: bonTotal(bons[i]) }, threshold)), [v, bons, threshold]);
  const total = useMemo(() => combineShifts(parts, v.reduce((t, s) => t + (s.transactions ?? 0), 0)), [parts, v]);

  async function save(e: FormEvent) {
    e.preventDefault();
    if (convert && !window.confirm("Angka gabungan tanggal ini akan dikosongkan dan diganti angka per shift. Lanjutkan?")) return;
    setBusy(true);
    try {
      const shifts = v.map((s, i) => ({ shift: i + 1, ...s, bons: bonsToPayload(bons[i]) }));
      const r = await dailyApi.save(day.date, { shifts, ...(convert ? { convert: true } : {}) });
      toast(`Omzet ${tgl(day.date)} tersimpan. Status: ${r.calc.status || "kosong"}.`);
      onSaved();
    } catch (err) {
      toast(err instanceof Error ? err.message : "Gagal menyimpan.", "error");
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <Header day={day} status={total.status} />
      <p className="hint">Tiap shift diisi dan dihitung sendiri. Kosong berarti belum diisi; setoran yang masih kosong tidak dihitung sebagai selisih.</p>
      {convert && <p className="note">Tanggal ini sebelumnya diisi gabungan. Setelah disimpan, angka gabungannya diganti angka per shift.</p>}
      {locked && <Locked day={day} />}
      <ShiftTable parts={parts} total={total} threshold={threshold} />
      <form className="f" onSubmit={save}>
        {v.map((vals, i) => (
          <section key={i} className="shiftbox">
            <h3>Shift {i + 1} {parts[i].status && <Pill tone={statusTone(parts[i].status)}>{parts[i].status}</Pill>}</h3>
            {SHIFT_GROUPS.map(([legend, fields]) => (
              <fieldset key={legend}>
                <legend className="wide">{legend}</legend>
                {fields.map(([k, label]) => (
                  <Field key={k} label={label}>
                    <MoneyInput value={vals[k]} disabled={locked} onChange={(val) => setV((all) => all.map((s, j) => (j === i ? { ...s, [k]: val } : s)))} />
                  </Field>
                ))}
              </fieldset>
            ))}
            <fieldset>
              <legend className="wide">Bon karyawan shift {i + 1}</legend>
              <BonEditor
                rows={bons[i]}
                onChange={(rows) => setBons((all) => all.map((b, j) => (j === i ? rows : b)))}
                staff={staff}
                disabled={locked}
                onCreateStaff={onCreateStaff}
                onRemoveStaff={onRemoveStaff}
              />
            </fieldset>
            <CalcList rows={calcRows(parts[i], threshold)} />
          </section>
        ))}
        <section className="shiftbox total">
          <h3>Total hari ini (shift 1 + shift 2)</h3>
          <CalcList rows={calcRows(total, threshold)} />
        </section>
        {!locked && (
          <div className="btns">
            <button className="btn" type="submit" disabled={busy}>{busy ? "Menyimpan…" : "Simpan"}</button>
            {canVerify && day.calc.totalPos > 0 && !day.verifiedAt && !convert && (
              <button type="button" className="btn ghost" onClick={verify}>Verifikasi realisasi</button>
            )}
            <button type="button" className="btn ghost" onClick={onCancelSplit ?? onClose}>Batal</button>
          </div>
        )}
      </form>
    </>
  );
}

function CombinedForm({ day, locked, threshold, staff, onCreateStaff, onRemoveStaff, canVerify, onSaved, onClose, onSplit }: Props & { onSplit?: () => void }) {
  const toast = useToast();
  const verify = useVerify(day, onSaved);
  const [v, setV] = useState<Record<Key, number | null>>({
    cashPos: day.cashPos, edcPos: day.edcPos, cashShift1: day.cashShift1, cashShift2: day.cashShift2,
    edcSettled: day.edcSettled, compliment: day.compliment, ownerBill: day.ownerBill,
    itemsSold: day.itemsSold, transactions: day.transactions,
  });
  const [bons, setBons] = useState<BonRow[]>(bonRows(day.bons));
  const [busy, setBusy] = useState(false);
  const x = useMemo(() => calcDay({ ...v, bonTotal: bonTotal(bons) }, threshold), [v, bons, threshold]);

  async function save(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      const r = await dailyApi.save(day.date, { ...v, bons: bonsToPayload(bons) });
      toast(`Omzet ${tgl(day.date)} tersimpan. Status: ${r.calc.status || "kosong"}.`);
      onSaved();
    } catch (err) {
      toast(err instanceof Error ? err.message : "Gagal menyimpan.", "error");
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <Header day={day} status={x.status} />
      <p className="hint">
        Tanggal ini diisi <b>gabungan</b> (satu angka untuk satu hari, belum dipisah per shift). Kosong berarti belum diisi.
        Setoran yang masih kosong tidak dihitung sebagai selisih.
      </p>
      {locked && <Locked day={day} />}
      <form className="f" onSubmit={save}>
        {GROUPS.map(([legend, fields]) => (
          <fieldset key={legend}>
            <legend className="wide">{legend}</legend>
            {fields.map(([k, label]) => (
              <Field key={k} label={label}>
                <MoneyInput value={v[k]} disabled={locked} onChange={(val) => setV((s) => ({ ...s, [k]: val }))} />
              </Field>
            ))}
          </fieldset>
        ))}
        <fieldset>
          <legend className="wide">Bon karyawan (per orang)</legend>
          <BonEditor rows={bons} onChange={setBons} staff={staff} disabled={locked} onCreateStaff={onCreateStaff} onRemoveStaff={onRemoveStaff} />
        </fieldset>
        <CalcList rows={calcRows(x, threshold)} />
        {!locked && (
          <div className="btns">
            <button className="btn" type="submit" disabled={busy}>{busy ? "Menyimpan…" : "Simpan"}</button>
            {canVerify && day.calc.totalPos > 0 && !day.verifiedAt && (
              <button type="button" className="btn ghost" onClick={verify}>Verifikasi realisasi</button>
            )}
            {onSplit && <button type="button" className="btn ghost" onClick={onSplit}>Pisah per shift</button>}
            <button type="button" className="btn ghost" onClick={onClose}>Batal</button>
          </div>
        )}
      </form>
    </>
  );
}
