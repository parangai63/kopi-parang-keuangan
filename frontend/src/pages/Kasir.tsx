import { FormEvent, useEffect, useState } from "react";
import { dailyApi } from "../api";
import { useApi } from "../utils/useApi";
import { useToast } from "../context/ToastContext";
import { dayOfWeek, HARI, num, tgl } from "../utils/format";
import { ErrorBox, Field, Loading, LockNote, PageHeader, Panel, Pill, statusTone } from "../components/ui";
import MoneyInput from "../components/MoneyInput";
import BonEditor, { BonRow, bonsToPayload } from "../components/BonEditor";
import type { DailyDay, DailyShift } from "../types";

/** Tanggal gabungan lama (diisi sebelum omzet dipisah per shift). */
const TODAY_FIELDS = [
  ["cashPos", "Tunai (POS)"],
  ["edcPos", "EDC / QRIS (POS)"],
  ["itemsSold", "Produk terjual"],
  ["transactions", "Jumlah transaksi"],
  ["compliment", "Compliment"],
  ["ownerBill", "Bill owner"],
] as const;
type TodayField = (typeof TODAY_FIELDS)[number][0];

/** Angka tutup kasir satu shift. Settlement EDC diisi admin. */
const SHIFT_FIELDS = [
  ["cashPos", "Tunai (POS)"],
  ["edcPos", "EDC / QRIS (POS)"],
  ["cashDeposit", "Setoran tunai"],
  ["itemsSold", "Produk terjual"],
  ["transactions", "Jumlah transaksi"],
  ["compliment", "Compliment"],
  ["ownerBill", "Bill owner"],
] as const;
type ShiftField = (typeof SHIFT_FIELDS)[number][0];

const pickShift = (s: DailyShift): Record<ShiftField, number | null> => ({
  cashPos: s.cashPos, edcPos: s.edcPos, cashDeposit: s.cashDeposit, itemsSold: s.itemsSold,
  transactions: s.transactions, compliment: s.compliment, ownerBill: s.ownerBill,
});

/** Tampilan kasir di HP (layar 360 px): angka tutup kasir shift hari ini + setoran H+1 (vKasir di rancangan original). */
export default function KasirPage() {
  const { data, loading, error, reload } = useApi(() => dailyApi.kasir(), []);
  const staff = useApi(() => dailyApi.staff(), []);

  if (loading) return <><PageHeader title="Omzet hari ini" /><Loading /></>;
  if (error || !data) return <><PageHeader title="Omzet hari ini" /><ErrorBox message={error ?? "Gagal memuat."} onRetry={reload} /></>;
  const t = data.today;

  return (
    <>
      <PageHeader title="Omzet hari ini" subtitle={`${HARI[dayOfWeek(t.date)]}, ${tgl(t.date)} · tampilan kasir di HP`} />
      <div className="kasir">
        {t.mode === "gabungan"
          ? <CombinedToday day={t} staff={staff.data ?? []} onSaved={reload} />
          : <ShiftToday day={t} staff={staff.data ?? []} onSaved={reload} />}

        <Panel title="Setoran tunai yang belum diisi" hint="Isi jumlah uang tunai yang benar-benar disetor per shift (H+1). Settlement EDC diisi admin.">
          {data.pendingDeposits.length ? (
            data.pendingDeposits.map((d) =>
              d.mode === "shift"
                ? d.shifts
                    .filter((s) => (s.cashPos ?? 0) > 0 && s.cashDeposit == null)
                    .map((s) => <ShiftDepositRow key={`${d.date}-${s.shift}`} day={d} shift={s} onSaved={reload} />)
                : <DepositRow key={d.date} day={d} onSaved={reload} />,
            )
          ) : (
            <p className="note">Semua setoran sudah diisi.</p>
          )}
        </Panel>
      </div>
    </>
  );
}

function ShiftToday({ day, staff, onSaved }: { day: DailyDay; staff: { id: number; name: string }[]; onSaved: () => void }) {
  const toast = useToast();
  const [shift, setShift] = useState<1 | 2>(1);
  const cur = day.shifts[shift - 1];
  const [form, setForm] = useState(() => pickShift(cur));
  const [bons, setBons] = useState<BonRow[]>([]);
  const [busy, setBusy] = useState(false);
  const locked = Boolean(day.verifiedAt);

  useEffect(() => {
    setForm(pickShift(cur));
    setBons(cur.bons.map((b) => ({ partyId: b.partyId, amount: b.amount })));
  }, [cur]);

  async function save(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      const r = await dailyApi.save(day.date, { shifts: [{ shift, ...form, bons: bonsToPayload(bons) }] });
      const st = r.shifts[shift - 1].calc?.status;
      toast(`Omzet shift ${shift} ${tgl(day.date)} tersimpan. Status shift: ${st || "kosong"}.`);
      onSaved();
    } catch (err) {
      toast(err instanceof Error ? err.message : "Gagal menyimpan.", "error");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Panel title="Angka tutup kasir Majoo" hint="Pilih shift kamu, lalu salin angka dari laporan tutup kasir shift itu di Majoo.">
      <div className="shift-pick">
        <div className="seg" role="group" aria-label="Shift">
          {([1, 2] as const).map((no) => {
            const st = day.shifts[no - 1].calc?.status;
            return (
              <button key={no} type="button" aria-pressed={shift === no} onClick={() => setShift(no)}>
                Shift {no}{st ? ` · ${st}` : ""}
              </button>
            );
          })}
        </div>
      </div>
      {locked && <LockNote>Sudah diverifikasi admin, tidak bisa diubah lagi.</LockNote>}
      <form className="f" onSubmit={save}>
        <fieldset>
          {SHIFT_FIELDS.map(([k, label]) => (
            <Field key={k} label={label}>
              <MoneyInput value={form[k]} disabled={locked} onChange={(v) => setForm((f) => ({ ...f, [k]: v }))} />
            </Field>
          ))}
        </fieldset>
        <fieldset>
          <legend className="wide">Bon karyawan shift {shift}</legend>
          <BonEditor rows={bons} onChange={setBons} staff={staff} disabled={locked} />
        </fieldset>
        {!locked && (
          <div className="btns">
            <button className="btn" type="submit" disabled={busy}>{busy ? "Menyimpan…" : `Simpan shift ${shift}`}</button>
          </div>
        )}
      </form>
    </Panel>
  );
}

function CombinedToday({ day: t, staff, onSaved }: { day: DailyDay; staff: { id: number; name: string }[]; onSaved: () => void }) {
  const toast = useToast();
  const [form, setForm] = useState<Record<TodayField, number | null>>({ cashPos: t.cashPos, edcPos: t.edcPos, itemsSold: t.itemsSold, transactions: t.transactions, compliment: t.compliment, ownerBill: t.ownerBill });
  const [bons, setBons] = useState<BonRow[]>(t.bons.map((b) => ({ partyId: b.partyId, amount: b.amount })));
  const [busy, setBusy] = useState(false);
  const locked = Boolean(t.verifiedAt);

  async function saveToday(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      const r = await dailyApi.save(t.date, { ...form, bons: bonsToPayload(bons) });
      toast(`Omzet ${tgl(t.date)} tersimpan. Status: ${r.calc.status || "kosong"}.`);
      onSaved();
    } catch (err) {
      toast(err instanceof Error ? err.message : "Gagal menyimpan.", "error");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Panel title="Angka tutup kasir Majoo" hint="Hari ini sudah diisi gabungan (belum per shift). Minta admin memisahkannya per shift bila perlu.">
      {locked && <LockNote>Sudah diverifikasi admin, tidak bisa diubah lagi.</LockNote>}
      <form className="f" onSubmit={saveToday}>
        <fieldset>
          {TODAY_FIELDS.map(([k, label]) => (
            <Field key={k} label={label}>
              <MoneyInput value={form[k]} disabled={locked} onChange={(v) => setForm((f) => ({ ...f, [k]: v }))} />
            </Field>
          ))}
        </fieldset>
        <fieldset>
          <legend className="wide">Bon karyawan</legend>
          <BonEditor rows={bons} onChange={setBons} staff={staff} disabled={locked} />
        </fieldset>
        {!locked && (
          <div className="btns">
            <button className="btn" type="submit" disabled={busy}>{busy ? "Menyimpan…" : "Simpan omzet hari ini"}</button>
          </div>
        )}
      </form>
    </Panel>
  );
}

function ShiftDepositRow({ day, shift, onSaved }: { day: DailyDay; shift: DailyShift; onSaved: () => void }) {
  const toast = useToast();
  const [dep, setDep] = useState<number | null>(shift.cashDeposit);
  const [busy, setBusy] = useState(false);

  async function save(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      const r = await dailyApi.save(day.date, { shifts: [{ shift: shift.shift, cashDeposit: dep }] });
      toast(`Setoran shift ${shift.shift} ${tgl(day.date)} tersimpan. Status shift: ${r.shifts[shift.shift - 1].calc?.status || "kosong"}.`);
      onSaved();
    } catch (err) {
      toast(err instanceof Error ? err.message : "Gagal menyimpan.", "error");
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="setor-row shift" onSubmit={save}>
      <div className="dl">
        <b>{tgl(day.date)}</b> <Pill tone={statusTone(shift.calc?.status ?? "")}>Shift {shift.shift}</Pill>
        <div className="note">POS tunai {num(shift.cashPos)}</div>
      </div>
      <Field label={`Setoran shift ${shift.shift}`}><MoneyInput value={dep} onChange={setDep} /></Field>
      <button className="btn" type="submit" disabled={busy}>Simpan</button>
    </form>
  );
}

function DepositRow({ day, onSaved }: { day: DailyDay; onSaved: () => void }) {
  const toast = useToast();
  const [s1, setS1] = useState<number | null>(day.cashShift1);
  const [s2, setS2] = useState<number | null>(day.cashShift2);
  const [busy, setBusy] = useState(false);

  async function save(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      const r = await dailyApi.save(day.date, { cashShift1: s1, cashShift2: s2 });
      toast(`Setoran ${tgl(day.date)} tersimpan. Status: ${r.calc.status}.`);
      onSaved();
    } catch (err) {
      toast(err instanceof Error ? err.message : "Gagal menyimpan.", "error");
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="setor-row" onSubmit={save}>
      <div className="dl">
        <b>{tgl(day.date)}</b>
        <div className="note">POS tunai {num(day.cashPos)}</div>
      </div>
      <Field label="Shift 1"><MoneyInput value={s1} onChange={setS1} /></Field>
      <Field label="Shift 2"><MoneyInput value={s2} onChange={setS2} /></Field>
      <button className="btn" type="submit" disabled={busy}>Simpan</button>
    </form>
  );
}
