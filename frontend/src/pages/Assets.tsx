import { FormEvent, useState } from "react";
import { Pencil, Trash2 } from "lucide-react";
import { assetApi, masterApi } from "../api";
import { useApi } from "../utils/useApi";
import { useAuth } from "../context/AuthContext";
import { useToast } from "../context/ToastContext";
import { BLN3, num, periodLabel, tgl, todayJakarta } from "../utils/format";
import { ErrorBox, Field, Loading, PageHeader, Panel } from "../components/ui";
import MoneyInput from "../components/MoneyInput";
import ExportMenu from "../components/ExportMenu";
import Select from "../components/Select";
import { partyDebt } from "../utils/partyAccount";
import type { AssetPurchase, AssetSchedule } from "../types";

/** "none" = tanpa jurnal pembelian (sudah dicatat sendiri di Jurnal). */
type PayFrom = number | "none" | "";
type AssetForm = {
  id?: number; name: string; acquiredOn: string; cost: number | null; usefulLifeYears: number;
  payFrom: PayFrom; partyId: number | ""; receiptNo: string; dueDate: string; linked: AssetPurchase | null;
};
const emptyPay = { payFrom: "" as PayFrom, partyId: "" as const, receiptNo: "", dueDate: "", linked: null };
const formOf = (a: AssetSchedule): AssetForm => {
  const p = a.purchase ?? null;
  return {
    id: a.id, name: a.name, acquiredOn: a.acquiredOn, cost: a.cost, usefulLifeYears: a.usefulLifeYears, linked: p,
    payFrom: p?.creditAccountId ?? "none", partyId: p?.partyId ?? "", receiptNo: p?.receiptNo ?? "", dueDate: p?.dueDate ?? "",
  };
};

export default function AssetsPage() {
  const { user } = useAuth();
  const toast = useToast();
  const { data, loading, error, reload } = useApi(() => assetApi.list(), []);
  const accounts = useApi(() => masterApi.accounts(), []);
  const parties = useApi(() => masterApi.parties(), []);
  const [form, setForm] = useState<AssetForm | null>(null);
  const [showSchedule, setShowSchedule] = useState(false);
  const [busy, setBusy] = useState(false);

  /** Dibeli sebelum tahun buku pertama: masuk lewat saldo awal, bukan jurnal. */
  const isPrior = (acquiredOn: string) => !!data && /^\d{4}-/.test(acquiredOn) && Number(acquiredOn.slice(0, 4)) < data.firstYear;

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!form) return;
    const prior = isPrior(form.acquiredOn);
    if (!prior && form.payFrom === "") {
      toast("Pilih dibayar dari mana, atau pilih \"Sudah dicatat di Jurnal\".", "error");
      return;
    }
    setBusy(true);
    try {
      const { id, name, acquiredOn, cost, usefulLifeYears, payFrom, partyId, receiptNo, dueDate } = form;
      const payment = prior || typeof payFrom !== "number" ? null
        : { creditAccountId: payFrom, partyId: partyId || null, receiptNo, dueDate: payDebt.adds && dueDate ? dueDate : null };
      const body = { name, acquiredOn, cost, usefulLifeYears, payment };
      const journalNote = payment ? " Jurnal pembeliannya ikut dibuat/diperbarui." : "";
      if (id) {
        await assetApi.update(id, body);
        toast(`Aset "${form.name}" diperbarui.${journalNote}`);
      } else {
        await assetApi.create(body);
        toast(prior
          ? `Alat lama "${form.name}" tersimpan. Saldo awal Peralatan dan Akumulasi Penyusutan ikut diperbarui.`
          : `Aset "${form.name}" tersimpan.${journalNote}`);
      }
      setForm(null);
      reload();
    } catch (err) {
      toast(err instanceof Error ? err.message : "Gagal menyimpan.", "error");
    } finally {
      setBusy(false);
    }
  }

  async function voidAsset(a: AssetSchedule) {
    const extra = a.purchase ? ` Jurnal pembeliannya (${a.purchase.voucherNo}) ikut dibatalkan.` : "";
    if (!window.confirm(`Batalkan aset "${a.name}"?${extra}`)) return;
    const id = a.id!;
    try {
      await assetApi.void(id);
      toast("Aset dibatalkan.");
      reload();
    } catch (err) {
      toast(err instanceof Error ? err.message : "Gagal.", "error");
    }
  }

  if (loading) return <><PageHeader title="Aset tetap" /><Loading /></>;
  if (error || !data) return <><PageHeader title="Aset tetap" /><ErrorBox message={error ?? "Gagal memuat."} onRetry={reload} /></>;
  const akumLabel = `Akum. s.d. ${BLN3[data.closedMonth - 1] ?? "–"}`;
  const okEquip = data.totals.cost === data.ledgerCheck.equipmentBalance;
  const okAkum = data.totals.accumulated === data.ledgerCheck.accumulatedBalance;
  const isOwner = user?.role === "OWNER";
  // Aset hanya bisa diubah/dibatalkan bila diperoleh di bulan yang belum ditutup.
  const editable = (acquiredOn: string) => isPrior(acquiredOn) ? data.year === data.firstYear && data.closedMonth === 0 : Number(acquiredOn.slice(0, 4)) === data.year && Number(acquiredOn.slice(5, 7)) > data.closedMonth;
  const months = BLN3.map((label, i) => ({ label, m: i + 1 }));
  const accountList = accounts.data ?? [];
  const equipment = accountList.find((a) => a.name === "Peralatan");
  // Dibayar tunai dari kas/bank, atau belum dibayar (utang).
  const payOptions = accountList
    .filter((a) => a.isActive && (a.cashCategory === "KAS" || partyDebt(equipment, a).adds))
    .map((a) => ({ value: a.id, label: a.name, group: a.cashCategory === "KAS" ? "Dibayar dari kas / bank" : "Belum dibayar (utang)" }));
  const payAccount = form && typeof form.payFrom === "number" ? accountList.find((a) => a.id === form.payFrom) : undefined;
  const payDebt = partyDebt(equipment, payAccount);
  const partyOptions = (parties.data ?? []).filter((p) => p.isActive || p.id === form?.partyId).map((p) => ({ value: p.id, label: p.name }));

  return (
    <>
      <PageHeader
        title="Aset tetap"
        subtitle={`${data.assets.length} aset · garis lurus, mulai bulan setelah perolehan`}
        actions={
          <>
            <button className="btn ghost" onClick={() => setShowSchedule(!showSchedule)}>
              {showSchedule ? "Tampilan ringkas" : "Jadwal per bulan"}
            </button>
            {!form && <button className="btn" onClick={() => setForm({ name: "", acquiredOn: todayJakarta(), cost: null, usefulLifeYears: 4, ...emptyPay })}>+ Aset baru</button>}
            <ExportMenu
              build={() => ({
                filename: "aset-tetap", title: "Aset Tetap & Penyusutan", period: periodLabel(data.year, data.closedMonth),
                columns: [
                  { header: "Nama aset", key: "name" }, { header: "Diperoleh", key: "acquiredOn" }, { header: "Harga", key: "cost", numeric: true },
                  { header: "Masa (thn)", key: "usefulLifeYears", numeric: true }, { header: "Mulai susut", key: "depreciationStart" },
                  { header: "Per bulan", key: "perMonth", numeric: true },
                  ...(showSchedule ? months.map(({ label, m }) => ({ header: label, key: `m${m}`, numeric: true })) : []),
                  { header: akumLabel, key: "accumulated", numeric: true }, { header: "Nilai buku", key: "bookValue", numeric: true },
                ],
                rows: data.assets.map((a) => ({
                  ...a, acquiredOn: tgl(a.acquiredOn), depreciationStart: tgl(a.depreciationStart),
                  cost: num(a.cost), perMonth: num(a.perMonth), accumulated: num(a.accumulated), bookValue: num(a.bookValue),
                  ...Object.fromEntries(months.map(({ m }) => [`m${m}`, num(a.schedule[m])])),
                })),
              })}
            />
          </>
        }
      />
      {form && (
        <Panel title={form.id ? "Ubah aset" : "Aset baru"} hint={`Untuk peralatan ≥ Rp1 juta. Alat yang dibeli sebelum ${data.firstYear} juga dicatat di sini dengan tanggal beli aslinya.`} className="mb-4">
          <form className="f" onSubmit={submit}>
            <fieldset>
              <Field label="Nama aset"><input autoComplete="off" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></Field>
              <Field label="Tanggal perolehan"><input type="date" value={form.acquiredOn} onChange={(e) => setForm({ ...form, acquiredOn: e.target.value })} /></Field>
              <Field label="Harga perolehan"><MoneyInput value={form.cost} onChange={(v) => setForm({ ...form, cost: v })} /></Field>
              <Field label="Masa manfaat (tahun)">
                <input type="number" min={1} max={50} value={form.usefulLifeYears} onChange={(e) => setForm({ ...form, usefulLifeYears: Number(e.target.value) })} />
              </Field>
            </fieldset>
            {!isPrior(form.acquiredOn) && (
              <fieldset>
                <Field label="Dibayar dari">
                  <Select<PayFrom>
                    value={form.payFrom}
                    options={[
                      ...payOptions,
                      ...(form.linked ? [] : [{ value: "none" as const, label: "Sudah dicatat di Jurnal (jangan buat jurnal)", group: "Lainnya" }]),
                    ]}
                    onChange={(v) => setForm({ ...form, payFrom: v })}
                    placeholder="Pilih…" searchable={false} ariaLabel="Dibayar dari"
                  />
                </Field>
                {typeof form.payFrom === "number" && (
                  <>
                    <Field label={payDebt.touches ? "Pihak (supplier)" : "Pihak (opsional)"}>
                      <Select<number | "">
                        value={form.partyId} options={partyOptions} onChange={(v) => setForm({ ...form, partyId: v })}
                        placeholder="Pilih pihak…" ariaLabel="Pihak"
                      />
                    </Field>
                    <Field label="No. nota"><input autoComplete="off" value={form.receiptNo} onChange={(e) => setForm({ ...form, receiptNo: e.target.value })} /></Field>
                    {payDebt.adds && (
                      <Field label="Jatuh tempo (opsional)">
                        <input type="date" min={form.acquiredOn} value={form.dueDate} onChange={(e) => setForm({ ...form, dueDate: e.target.value })} />
                      </Field>
                    )}
                  </>
                )}
              </fieldset>
            )}
            {!isPrior(form.acquiredOn) && (
              <p className="note">
                {form.linked
                  ? `Jurnal pembelian ${form.linked.voucherNo} ikut diperbarui saat aset ini disimpan.`
                  : form.payFrom === "none"
                    ? "Tidak dibuatkan jurnal. Pastikan pembeliannya sudah dicatat di Jurnal (Dr Peralatan), supaya saldo Peralatan sama dengan daftar aset."
                    : "Jurnal pembelian (Dr Peralatan) dibuat otomatis, jadi tidak perlu dicatat lagi di Jurnal."}
              </p>
            )}
            {isPrior(form.acquiredOn) && (
              <p className="note">
                Alat lama: jangan dibuatkan jurnal. Saldo awal Peralatan dan Akumulasi Penyusutan terisi otomatis, dan penyusutannya
                dihitung sejak Januari {data.firstYear} sampai masa manfaatnya habis.
              </p>
            )}
            {form.cost != null && form.cost > 0 && form.cost < 1_000_000 && (
              <p className="note warn-text">
                Harga di bawah Rp1 juta. Sesuai kebijakan di Excel, barang seperti ini sebaiknya langsung dibebankan lewat Jurnal
                (Beban Perlengkapan), bukan dicatat sebagai aset tetap.
              </p>
            )}
            <div className="btns">
              <button className="btn" type="submit" disabled={busy}>Simpan</button>
              <button type="button" className="btn ghost" onClick={() => setForm(null)}>Batal</button>
            </div>
          </form>
        </Panel>
      )}
      <div className="tw">
        <table className="t rep">
          <thead>
            <tr>
              <th>Nama aset</th>
              {showSchedule ? (
                <>
                  <th className="r">Harga</th>
                  {months.map(({ label, m }) => <th key={m} className="r">{label}</th>)}
                </>
              ) : (
                <><th>Diperoleh</th><th className="r">Harga</th><th className="r">Masa (thn)</th><th>Mulai susut</th><th className="r">Per bulan</th></>
              )}
              <th className="r">{akumLabel}</th><th className="r">Nilai buku</th><th />
            </tr>
          </thead>
          <tbody>
            {data.assets.map((a) => (
              <tr key={a.id ?? a.name}>
                <td>
                  {a.name}
                  {a.purchase && <span className="acc" title="Jurnal pembelian dibuat dari form aset"> · {a.purchase.voucherNo}</span>}
                </td>
                {showSchedule ? (
                  <>
                    <td className="r">{num(a.cost)}</td>
                    {months.map(({ m }) => <td key={m} className="r">{a.schedule[m] ? num(a.schedule[m]) : ""}</td>)}
                  </>
                ) : (
                  <>
                    <td className="acc">{tgl(a.acquiredOn)}</td>
                    <td className="r">{num(a.cost)}</td><td className="r">{a.usefulLifeYears}</td>
                    <td className="acc">{tgl(a.depreciationStart)}</td>
                    <td className="r">{num(a.perMonth)}</td>
                  </>
                )}
                <td className="r">{num(a.accumulated)}</td><td className="r">{num(a.bookValue)}</td>
                <td className="act">
                  {a.id && editable(a.acquiredOn) && (
                    <>
                      <button
                        className="iconbtn" title="Ubah" aria-label={`Ubah ${a.name}`}
                        onClick={() => setForm(formOf(a))}
                      >
                        <Pencil />
                      </button>
                      {isOwner && (
                        <button className="iconbtn" onClick={() => voidAsset(a)} title="Batalkan" aria-label={`Batalkan ${a.name}`}><Trash2 /></button>
                      )}
                    </>
                  )}
                </td>
              </tr>
            ))}
            <tr className="grand">
              <td>Total</td>
              {showSchedule ? (
                <>
                  <td className="r">{num(data.totals.cost)}</td>
                  {months.map(({ m }) => <td key={m} className="r">{num(data.assets.reduce((s, a) => s + a.schedule[m], 0))}</td>)}
                </>
              ) : (
                <><td /><td className="r">{num(data.totals.cost)}</td><td /><td /><td /></>
              )}
              <td className="r">{num(data.totals.accumulated)}</td><td className="r">{num(data.totals.bookValue)}</td><td />
            </tr>
          </tbody>
        </table>
      </div>
      <p className={`note ${okEquip && okAkum ? "" : "neg"}`} style={{ marginTop: 10 }}>
        Cek ke buku besar: saldo Peralatan {num(data.ledgerCheck.equipmentBalance)} {okEquip ? "✓" : "≠ total harga"} · saldo Akumulasi Penyusutan{" "}
        {num(data.ledgerCheck.accumulatedBalance)} {okAkum ? "✓" : "≠ total akumulasi"}. Penyusutan per bulan masuk ke jurnal otomatis saat tutup buku.
      </p>
    </>
  );
}
