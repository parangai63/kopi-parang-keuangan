import { FormEvent, useState } from "react";
import { reconciliationApi } from "../api";
import { rp, tgl } from "../utils/format";
import { Field, Panel } from "./ui";
import MoneyInput from "./MoneyInput";
import type { ReconciliationPageData } from "../types";

/** Cara menghitung saldo sebenarnya per akun bawaan. */
const HOW: Record<string, string> = {
  "Kas Tunai": "Hitung uang di laci dan brankas.",
  "Kas Bank": "Lihat saldo akhir di mutasi rekening.",
  "Kas Warung": "Hitung uang kas kecil.",
};

/** Satu akun kas: saldo menurut aplikasi, isian saldo sebenarnya, dan selisihnya. Selisih tidak membuat jurnal. */
export default function ReconcileCard({ account, date, onSaved, onStale }: {
  account: ReconciliationPageData["accounts"][number];
  date: string;
  onSaved: (accountName: string) => void;
  /** saldo aplikasi berubah saat form terbuka: muat ulang angkanya */
  onStale: () => void;
}) {
  const { book } = account;
  const [actual, setActual] = useState<number | null>(null);
  const [note, setNote] = useState("");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const diff = actual == null ? null : actual - book.balance;

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (actual == null) return setErr("Isi saldo sebenarnya. Bila kosong, tulis 0.");
    if (diff !== 0 && !note.trim()) return setErr('Ada selisih. Isi penjelasannya, atau tulis "masih dicari".');
    setErr("");
    setBusy(true);
    try {
      await reconciliationApi.create({ accountId: account.id, date, actualBalance: actual, seenBookBalance: book.balance, note });
      setActual(null);
      setNote("");
      onSaved(account.name);
    } catch (x) {
      setErr(x instanceof Error ? x.message : "Gagal menyimpan.");
      onStale();
    } finally {
      setBusy(false);
    }
  }

  return (
    <Panel title={account.name} hint={`${HOW[account.name] ?? "Hitung uang sebenarnya."} ${account.lastDate ? `Terakhir dicocokkan ${tgl(account.lastDate)}.` : "Belum pernah dicocokkan."}`}>
      <form className="f" onSubmit={submit}>
        <div className="calc">
          <span>Saldo awal tahun</span><span>{rp(book.opening)}</span>
          {book.fromSales !== 0 && <><span>Dari omzet harian</span><span>{rp(book.fromSales)}</span></>}
          <span>Masuk lewat jurnal</span><span>{rp(book.journalIn)}</span>
          <span>Keluar lewat jurnal</span><span>{rp(-book.journalOut)}</span>
          <span className="big">Menurut aplikasi</span><span className={`big ${book.balance < 0 ? "neg" : ""}`}>{rp(book.balance)}</span>
        </div>
        {book.lastDaySales > 0 && <p className="note">Termasuk {rp(book.lastDaySales)} dari omzet {tgl(date)}. Uangnya mungkin baru masuk esok hari.</p>}
        {book.pendingSales > 0 && <p className="note">Belum termasuk omzet {rp(book.pendingSales)} yang setoran atau settlement-nya belum diisi.</p>}
        <Field label="Saldo sebenarnya (Rp)"><MoneyInput value={actual} onChange={(v) => { setActual(v); setErr(""); }} /></Field>
        {diff != null && (
          <p className={diff === 0 ? "pos" : "neg"} role="status" style={{ margin: 0, fontWeight: 650 }}>
            {diff === 0 ? "Cocok" : `Selisih ${rp(Math.abs(diff))}: uang sebenarnya ${diff > 0 ? "lebih banyak" : "lebih sedikit"}`}
          </p>
        )}
        {!!diff && (
          <Field label="Penjelasan selisih">
            <input autoComplete="off" value={note} onChange={(e) => { setNote(e.target.value); setErr(""); }} placeholder="mis. biaya admin bank belum dicatat" />
          </Field>
        )}
        {err && <div role="alert" className="err">{err}</div>}
        <div className="btns"><button className="btn" type="submit" disabled={busy}>{busy ? "Menyimpan…" : "Simpan"}</button></div>
      </form>
    </Panel>
  );
}
