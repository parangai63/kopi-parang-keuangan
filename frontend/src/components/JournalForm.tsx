import { FormEvent, useEffect, useState } from "react";
import { journalApi, JournalInput, JournalSplit, masterApi } from "../api";
import { PARTY_TYPE_OPTIONS } from "../utils/options";
import Select from "./Select";
import { rp, todayJakarta } from "../utils/format";
import { partyDebt } from "../utils/partyAccount";
import { expectsReceipt } from "../utils/receipt";
import { useAuth } from "../context/AuthContext";
import { ErrorBox, Field, Loading, Panel } from "./ui";
import MoneyInput from "./MoneyInput";
import AccountSelect from "./AccountSelect";
import { ReceiptPhotoField } from "./ReceiptPhoto";
import type { Account, EventItem, Party } from "../types";

/** Tanggal bawaan: hari ini, atau 31 Desember bila sedang melihat tahun buku lain (mis. koreksi tahun lalu). */
export const defaultDate = (fiscalYear?: number) => {
  const t = todayJakarta();
  return fiscalYear && Number(t.slice(0, 4)) !== fiscalYear ? `${fiscalYear}-12-31` : t;
};

const EMPTY = (fiscalYear?: number): JournalInput => ({
  date: defaultDate(fiscalYear), debitAccountId: "", creditAccountId: "", amount: null,
  description: "", receiptNo: "", dueDate: "", eventId: "", partyId: "", splits: [],
});

/** Satu transaksi = satu akun debet + satu akun kredit; satu sisi boleh dipecah ke beberapa akun (baris tambahan). Nomor bukti dibuat server (JU-0001 dst).
 * Dengan `editId`, form memuat jurnal itu dan menyimpan lewat PUT (nomor bukti tetap).
 * Validasi utama dicek di server; di sini hanya pemeriksaan cepat agar pesan muncul lebih awal. */
export default function JournalForm({
  accounts, events, parties, receiptRequiredFrom, editId, onMasterChanged, onSaved, onCancel,
}: {
  accounts: Account[];
  events: EventItem[];
  parties: Party[];
  /** nota wajib mulai nominal ini; 0 = tidak wajib */
  receiptRequiredFrom: number;
  editId?: number;
  /** dipanggil setelah akun/event/pihak baru ditambah dari dropdown, supaya daftarnya dimuat ulang */
  onMasterChanged?: () => void;
  onSaved: (voucherNo: string, id: number) => void;
  onCancel: () => void;
}) {
  const { user } = useAuth();
  const isOwner = user?.role === "OWNER";
  const [v, setV] = useState<JournalInput>(() => EMPTY(user?.fiscalYear));
  const [voucherNo, setVoucherNo] = useState("");
  const [loading, setLoading] = useState(!!editId);
  const [loadErr, setLoadErr] = useState("");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  // Foto nota: hanya dikirim bila diubah, supaya foto lama tidak ikut terkirim ulang setiap edit.
  const [photo, setPhoto] = useState("");
  const [photoChanged, setPhotoChanged] = useState(false);
  const [photoLoading, setPhotoLoading] = useState(false);
  const set = (patch: Partial<JournalInput>) => { setErr(""); setV((s) => ({ ...s, ...patch })); };

  async function load() {
    if (!editId) return;
    setLoading(true);
    setLoadErr("");
    try {
      const j = await journalApi.get(editId);
      setVoucherNo(j.voucherNo);
      setV({
        date: j.date, debitAccountId: j.debitAccountId, creditAccountId: j.creditAccountId, amount: j.amount,
        description: j.description, receiptNo: j.receiptNo ?? "", dueDate: j.dueDate ?? "", eventId: j.eventId ?? "", partyId: j.partyId ?? "",
        splits: j.splits ?? [],
      });
      setPhoto("");
      setPhotoChanged(false);
      if (j.hasPhoto) {
        setPhotoLoading(true);
        journalApi.photo(editId).then((p) => setPhoto(p.image)).catch(() => undefined).finally(() => setPhotoLoading(false));
      }
    } catch (e) {
      setLoadErr(e instanceof Error ? e.message : "Gagal memuat jurnal.");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => { load(); }, [editId]); // eslint-disable-line react-hooks/exhaustive-deps

  async function submit(e: FormEvent) {
    e.preventDefault();
    setErr("");
    if (!v.debitAccountId || !v.creditAccountId) return setErr("Pilih akun debet dan akun kredit.");
    if (v.debitAccountId === v.creditAccountId) return setErr("Akun debet dan akun kredit tidak boleh sama.");
    if (!v.amount || v.amount <= 0) return setErr("Nominal harus lebih dari 0.");
    if (!v.description.trim()) return setErr("Isi keterangan agar transaksi mudah dicari nanti.");
    if (debt.touches && !v.partyId) return setErr("Pilih pihak untuk utang/piutang ini, supaya tahu harus ditagih atau dibayar ke siapa.");
    if (splits.some((x) => !x.accountId || !x.amount)) return setErr("Lengkapi akun dan nominal di setiap baris tambahan, atau hapus barisnya.");
    if (splits.length && remainder <= 0) return setErr("Jumlah baris tambahan harus lebih kecil dari nominal total.");
    setBusy(true);
    try {
      // Peringatan yang tidak memblokir: tanggal setelah hari ini, kas jadi minus, bayar melebihi sisa utang/piutang.
      const { warnings } = await journalApi.precheck(v, editId);
      if (warnings.length && !window.confirm(`${warnings.join("\n")}\n\nTetap simpan?`)) return;
      const body = { ...v, ...(photoChanged ? { receiptPhoto: photo || null } : {}) };
      const r = editId ? await journalApi.update(editId, body) : await journalApi.create(body);
      onSaved(r.voucherNo, r.id);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Gagal menyimpan.");
    } finally {
      setBusy(false);
    }
  }

  const debit = accounts.find((a) => a.id === v.debitAccountId), credit = accounts.find((a) => a.id === v.creditAccountId);
  const splits = v.splits ?? [];
  const side = splits[0]?.side;
  const remainder = (v.amount ?? 0) - splits.reduce((n, x) => n + (x.amount ?? 0), 0);
  const setSplits = (next: JournalSplit[]) => set({ splits: next });
  // Pasangan debet–kredit seperti yang dibaca server (utils/journalPairs.ts).
  const pairs: [typeof debit, typeof credit][] = [[debit, credit], ...splits.map((x) => {
    const acc = accounts.find((a) => a.id === x.accountId);
    return (side === "D" ? [acc, credit] : [debit, acc]) as [typeof debit, typeof credit];
  })];
  const needsReceipt = receiptRequiredFrom > 0 && (v.amount ?? 0) >= receiptRequiredFrom && pairs.some(([d, c]) => expectsReceipt(d, c));
  const debt = pairs.map(([d, c]) => partyDebt(d, c)).reduce((a, b) => ({ touches: a.touches || b.touches, adds: a.adds || b.adds }));
  const mainName = (side === "D" ? debit : credit)?.name ?? (side === "D" ? "akun debet" : "akun kredit");

  const title = editId ? `Ubah transaksi ${voucherNo}` : "Transaksi baru";
  const hint = editId
    ? "Nomor bukti tetap. Perubahan tercatat di jejak audit beserta nilai sebelumnya."
    : "Satu akun debet dan satu akun kredit; bila sebagian dibayar/dicatat ke akun lain, pakai baris tambahan. Nomor bukti dibuat otomatis.";

  return (
    <Panel title={title} hint={hint} className="mb-4">
      {loading ? (
        <Loading />
      ) : loadErr ? (
        <ErrorBox message={loadErr} onRetry={load} />
      ) : (
        <form className="f" onSubmit={submit}>
          <fieldset>
            <Field label="Tanggal">
              <input type="date" value={v.date} onChange={(e) => set({ date: e.target.value })} />
            </Field>
            <Field label="Akun debet">
              <AccountSelect accounts={accounts} value={v.debitAccountId} onChange={(x) => set({ debitAccountId: x as number | "" })} onCreated={isOwner ? onMasterChanged : undefined} ariaLabel="Akun debet" />
            </Field>
            <Field label="Akun kredit">
              <AccountSelect accounts={accounts} value={v.creditAccountId} onChange={(x) => set({ creditAccountId: x as number | "" })} onCreated={isOwner ? onMasterChanged : undefined} ariaLabel="Akun kredit" />
            </Field>
            <Field label={splits.length ? "Nominal total (Rp)" : "Nominal (Rp)"}>
              <MoneyInput value={v.amount} onChange={(x) => set({ amount: x })} />
            </Field>
            <Field label="Keterangan" className="wide">
              <input autoComplete="off" value={v.description} onChange={(e) => set({ description: e.target.value })} placeholder="mis. Belanja susu fresh milk 2 karton" />
            </Field>
            <Field label={needsReceipt ? "No. nota (wajib)" : "No. nota"}>
              <input autoComplete="off" value={v.receiptNo} onChange={(e) => set({ receiptNo: e.target.value })} placeholder="sama dengan di Parang-ops" />
            </Field>
            <Field label={needsReceipt ? "Foto nota (atau isi no. nota)" : "Foto nota (opsional)"}>
              <ReceiptPhotoField value={photo} loading={photoLoading} onChange={(img) => { setErr(""); setPhoto(img); setPhotoChanged(true); }} />
            </Field>
            <Field label="Tag event">
              <Select
                value={v.eventId}
                options={events.map((ev) => ({ value: ev.id, label: ev.name }))}
                onChange={(x) => set({ eventId: x })}
                placeholder="Tanpa event"
                allowEmpty
                ariaLabel="Tag event"
                create={{
                  noun: "event",
                  onCreate: async (name) => {
                    const r = await masterApi.createEvent({ name, startDate: v.date || undefined });
                    onMasterChanged?.();
                    return r.id;
                  },
                  onRemove: async (id) => {
                    const r = await masterApi.removeEvent(id);
                    onMasterChanged?.();
                    return r.message;
                  },
                }}
              />
            </Field>
            <Field label={debt.touches ? "Pihak (utang/piutang siapa)" : "Pihak (opsional)"}>
              {/* Pihak nonaktif tetap muncul bila sudah terpasang di jurnal yang diedit. */}
              <Select
                value={v.partyId}
                options={parties.filter((p) => p.isActive || p.id === v.partyId).map((p) => ({ value: p.id, label: p.name }))}
                onChange={(x) => set({ partyId: x })}
                placeholder="Tanpa pihak"
                allowEmpty
                ariaLabel="Pihak"
                create={{
                  noun: "pihak",
                  types: PARTY_TYPE_OPTIONS,
                  onCreate: async (name, type) => {
                    const r = await masterApi.createParty({ name, type: type ?? "LAINNYA" });
                    onMasterChanged?.();
                    return r.id;
                  },
                  onRemove: async (id) => {
                    const r = await masterApi.removeParty(id);
                    onMasterChanged?.();
                    return r.message;
                  },
                }}
              />
            </Field>
            {debt.adds && (
              <Field label="Jatuh tempo (opsional)">
                <input type="date" min={v.date} value={v.dueDate ?? ""} onChange={(e) => set({ dueDate: e.target.value })} />
              </Field>
            )}
          </fieldset>
          {splits.length > 0 && (
            <fieldset>
              {splits.map((x, i) => (
                <div key={i} style={{ display: "contents" }}>
                  <Field label={`Juga ${side === "D" ? "debet" : "kredit"} ke`}>
                    <AccountSelect
                      accounts={accounts} value={x.accountId}
                      onChange={(a) => setSplits(splits.map((y, k) => (k === i ? { ...y, accountId: a as number | "" } : y)))}
                      ariaLabel={`Akun baris tambahan ${i + 1}`}
                    />
                  </Field>
                  <Field label="Nominal baris ini">
                    <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
                      <MoneyInput value={x.amount} onChange={(a) => setSplits(splits.map((y, k) => (k === i ? { ...y, amount: a } : y)))} />
                      <button type="button" className="btn ghost sm" onClick={() => setSplits(splits.filter((_, k) => k !== i))} aria-label={`Hapus baris tambahan ${i + 1}`}>Hapus</button>
                    </div>
                  </Field>
                </div>
              ))}
            </fieldset>
          )}
          <div className="btns" style={{ marginTop: 0 }}>
            {(!side || side === "K") && splits.length < 8 && (
              <button type="button" className="btn ghost sm" onClick={() => setSplits([...splits, { side: "K", accountId: "", amount: null }])}>
                + Pecah sisi kredit
              </button>
            )}
            {(!side || side === "D") && splits.length < 8 && (
              <button type="button" className="btn ghost sm" onClick={() => setSplits([...splits, { side: "D", accountId: "", amount: null }])}>
                + Pecah sisi debet
              </button>
            )}
          </div>
          {splits.length > 0 && (
            <p className={`note ${remainder > 0 ? "" : "warn-text"}`}>
              {remainder > 0
                ? `${mainName} mendapat sisanya: ${rp(remainder)}.`
                : "Jumlah baris tambahan harus lebih kecil dari nominal total."}
              {" "}Contoh: gaji Rp3.000.000, kredit Kas Tunai, baris tambahan kredit Piutang Lainnya Rp500.000 → Kas Tunai Rp2.500.000.
            </p>
          )}
          {debt.touches && !v.partyId && <p className="note warn-text">Pilih pihaknya supaya utang/piutang ini tercatat atas nama yang benar.</p>}
          {needsReceipt && !v.receiptNo.trim() && !photo && (
            <p className="note warn-text">
              Pengeluaran mulai {rp(receiptRequiredFrom)} wajib ada nomor nota atau foto nota. Kalau memang tidak ada, tulis "tanpa nota" dan
              alasannya, mis. "tanpa nota, belanja di pasar".
            </p>
          )}
          {err && <div role="alert" className="err">{err}</div>}
          <div className="btns">
            <button className="btn" type="submit" disabled={busy}>{busy ? "Menyimpan…" : editId ? "Simpan perubahan" : "Simpan transaksi"}</button>
            <button type="button" className="btn ghost" onClick={onCancel}>Batal</button>
          </div>
        </form>
      )}
    </Panel>
  );
}
