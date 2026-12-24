import { FormEvent, useState } from "react";
import { journalApi, JournalInput } from "../api";
import { useAuth } from "../context/AuthContext";
import { BULAN, rp } from "../utils/format";
import { Field, Panel } from "./ui";
import { defaultDate } from "./JournalForm";
import MoneyInput from "./MoneyInput";
import Select from "./Select";
import type { Account, Party } from "../types";

export type QuickKind = "pindah" | "prive" | "modal" | "gaji" | "sewa";

// Nama akun sama dengan ACC di backend/src/engine/engine.ts.
const EKUITAS = "Ekuitas Kopi Parang", PRIVE = "Prive", GAJI = "Beban Gaji", PIUTANG_BON = "Piutang Lainnya", UTANG_USAHA = "Utang Usaha Lancar";

export const QUICK: Record<QuickKind, { label: string; hint: string }> = {
  pindah: { label: "Pindah kas", hint: "Uang usaha pindah tempat, mis. setor laci ke bank atau isi kas warung. Tidak memengaruhi laba." },
  prive: { label: "Prive", hint: "Uang usaha diambil owner untuk keperluan pribadi. Bukan biaya, jadi tidak mengurangi laba." },
  modal: { label: "Setoran modal", hint: "Uang pribadi owner masuk ke usaha. Bukan pendapatan, jadi tidak menambah laba." },
  gaji: { label: "Bayar gaji", hint: "Untuk gaji di luar menu Gaji. Gaji yang disetujui owner di menu Gaji sudah dijurnal otomatis, jadi jangan dicatat lagi. Isi gaji penuh. Bila dipotong bon, isi potongannya; piutang karyawan itu ikut berkurang." },
  sewa: { label: "Bayar sewa", hint: "Melunasi tagihan sewa bulanan yang dicatat otomatis. Biaya sewanya sudah masuk tiap bulan, jadi pembayaran ini hanya mengurangi utang sewa." },
};

/** Form singkat untuk transaksi rutin: akun debet/kredit dipilih aplikasi, pengguna cukup memilih kasnya. */
export default function QuickEntry({ kind, accounts, parties, rent, onSaved, onCancel }: {
  kind: QuickKind;
  /** pengaturan sewa otomatis, untuk "Bayar sewa" */
  rent?: { monthly: number; partyId: number } | null;
  accounts: Account[];
  parties: Party[];
  onSaved: (voucherNos: string, id: number) => void;
  onCancel: () => void;
}) {
  const { user } = useAuth();
  const [date, setDate] = useState(() => defaultDate(user?.fiscalYear));
  const [from, setFrom] = useState<number | "">("");
  const [to, setTo] = useState<number | "">("");
  const [amount, setAmount] = useState<number | null>(kind === "sewa" ? rent?.monthly ?? null : null);
  const [bon, setBon] = useState<number | null>(null);
  const [partyId, setPartyId] = useState<number | "">("");
  // null = pakai keterangan otomatis; berisi teks setelah diubah pengguna.
  const [text, setText] = useState<string | null>(null);
  const [receiptNo, setReceiptNo] = useState("");
  const [err, setErr] = useState("");
  // Setelah sekali menekan Simpan, kekurangan isian ditampilkan dan hilang sendiri begitu diperbaiki.
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);

  const cash = accounts.filter((a) => a.isActive && a.cashCategory === "KAS").map((a) => ({ value: a.id, label: a.name }));
  const idOf = (name: string): number | "" => accounts.find((a) => a.name === name && a.isActive)?.id ?? "";
  const nameOf = (id: number | "") => accounts.find((a) => a.id === id)?.name ?? "…";
  const party = parties.find((p) => p.id === partyId);
  const month = /^\d{4}-\d{2}/.test(date) ? `${BULAN[Number(date.slice(5, 7)) - 1]} ${date.slice(0, 4)}` : "";

  const auto = {
    pindah: from && to ? `Pindah kas dari ${nameOf(from)} ke ${nameOf(to)}` : "Pindah kas",
    prive: "Prive owner",
    modal: "Setoran modal owner",
    gaji: `Gaji karyawan ${month}`.trim(),
    sewa: `Bayar sewa tempat ${month}`.trim(),
  }[kind];
  const description = text ?? auto;

  const cut = kind === "gaji" ? bon ?? 0 : 0;
  const paid = (amount ?? 0) - cut;
  const base = { date, description: description.trim(), receiptNo, eventId: "" as const, partyId: "" as const };
  const entries: JournalInput[] = [
    {
      ...base, amount: paid, partyId: (kind === "sewa" && rent ? rent.partyId : "") as number | "",
      debitAccountId: { pindah: to, prive: idOf(PRIVE), modal: to, gaji: idOf(GAJI), sewa: idOf(UTANG_USAHA) }[kind],
      creditAccountId: kind === "modal" ? idOf(EKUITAS) : from,
    },
    // Potongan bon: gaji tetap tercatat penuh, piutang karyawan berkurang tanpa uang keluar.
    { ...base, amount: cut, debitAccountId: idOf(GAJI), creditAccountId: idOf(PIUTANG_BON), partyId, description: `Potongan bon ${party?.name ?? ""} — ${base.description}` },
  ].filter((e) => e.amount > 0);

  function problem() {
    if (!date) return "Isi tanggal.";
    if (!amount) return "Nominal harus lebih dari 0.";
    if (kind === "sewa" && !rent) return "Sewa otomatis belum diatur di Akun & Pengaturan.";
    if (kind === "gaji" && cut > amount) return "Potongan bon tidak boleh melebihi gaji.";
    if (cut > 0 && !partyId) return "Pilih karyawan yang bonnya dipotong.";
    if (kind !== "modal" && paid > 0 && !from) return "Pilih uangnya keluar dari kas mana.";
    if ((kind === "pindah" || kind === "modal") && !to) return "Pilih uangnya masuk ke kas mana.";
    if (kind === "pindah" && from === to) return "Kas asal dan kas tujuan tidak boleh sama.";
    if (!base.description) return "Isi keterangan agar transaksi mudah dicari nanti.";
    if (entries.some((e) => !e.debitAccountId || !e.creditAccountId)) return "Akun yang dibutuhkan tidak aktif. Cek Akun & Pengaturan.";
    return "";
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    setTried(true);
    setErr("");
    if (problem()) return;
    setBusy(true);
    try {
      const saved = await journalApi.createMany(entries);
      onSaved(saved.map((s) => s.voucherNo).join(" dan "), saved[0].id);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Gagal menyimpan.");
      setBusy(false);
    }
  }

  const missing = problem();
  const shownErr = (tried && missing) || err;

  return (
    <Panel title={QUICK[kind].label} hint={QUICK[kind].hint} className="mb-4">
      <form className="f" onSubmit={submit}>
        <fieldset>
          <Field label="Tanggal">
            <input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
          </Field>
          <Field label={kind === "gaji" ? "Gaji penuh (Rp)" : "Nominal (Rp)"}>
            <MoneyInput value={amount} onChange={setAmount} />
          </Field>
          {kind === "gaji" && (
            <Field label="Potongan bon (opsional)">
              <MoneyInput value={bon} onChange={setBon} />
            </Field>
          )}
          {cut > 0 && (
            <Field label="Bon karyawan">
              <Select
                value={partyId} onChange={setPartyId} placeholder="Pilih karyawan…" ariaLabel="Bon karyawan"
                options={parties.filter((p) => p.isActive && p.type === "KARYAWAN").map((p) => ({ value: p.id, label: p.name }))}
              />
            </Field>
          )}
          {kind !== "modal" && (
            <Field label="Keluar dari">
              <Select value={from} options={cash} onChange={setFrom} placeholder="Pilih kas…" searchable={false} ariaLabel="Keluar dari" />
            </Field>
          )}
          {(kind === "pindah" || kind === "modal") && (
            <Field label="Masuk ke">
              <Select value={to} options={cash} onChange={setTo} placeholder="Pilih kas…" searchable={false} ariaLabel="Masuk ke" />
            </Field>
          )}
          <Field label="Keterangan" className="wide">
            <input autoComplete="off" value={description} onChange={(e) => setText(e.target.value)} />
          </Field>
          <Field label="No. nota / bukti transfer (opsional)" className="wide">
            <input autoComplete="off" value={receiptNo} onChange={(e) => setReceiptNo(e.target.value)} />
          </Field>
        </fieldset>
        {!missing && (
          <p className="note">
            Akan dicatat: {entries.map((e) => `${nameOf(e.debitAccountId)} (debet) / ${nameOf(e.creditAccountId)} (kredit) ${rp(e.amount)}`).join("; ")}.
          </p>
        )}
        {shownErr && <div role="alert" className="err">{shownErr}</div>}
        <div className="btns">
          <button className="btn" type="submit" disabled={busy}>{busy ? "Menyimpan…" : "Simpan"}</button>
          <button type="button" className="btn ghost" onClick={onCancel}>Batal</button>
        </div>
      </form>
    </Panel>
  );
}
