import { useEffect, useState } from "react";
import { Camera, X } from "lucide-react";
import { journalApi } from "../api";
import { shrinkImage } from "../utils/imageUpload";

/** Isian foto nota: dikecilkan di browser (± beberapa ratus KB) lalu dikirim bersama form. "" = tanpa foto. */
export function ReceiptPhotoField({ value, loading, onChange }: { value: string; loading?: boolean; onChange: (image: string) => void }) {
  const [error, setError] = useState("");

  async function select(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = ""; // supaya file yang sama bisa dipilih lagi setelah dihapus
    if (!file) return;
    try {
      onChange(await shrinkImage(file));
      setError("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Gambar tidak bisa dibaca.");
    }
  }

  return (
    <div>
      {loading && <p className="note">Memuat foto…</p>}
      {value && <img src={value} alt="Foto nota" style={{ maxHeight: 240, maxWidth: "100%", borderRadius: 6, border: "1px solid #e5ddd3", marginBottom: 6, display: "block" }} />}
      <div className="btns" style={{ marginTop: 0 }}>
        <label className="btn ghost sm" style={{ cursor: "pointer", display: "inline-flex", alignItems: "center", gap: 6 }}>
          <Camera size={16} /> {value ? "Ganti foto" : "Tambah foto"}
          <input type="file" accept="image/*" onChange={select} style={{ position: "absolute", width: 1, height: 1, opacity: 0 }} />
        </label>
        {value && <button type="button" className="btn ghost sm" onClick={() => onChange("")}>Hapus foto</button>}
      </div>
      {error && <p className="note warn-text">{error}</p>}
    </div>
  );
}

/** Tampilan foto nota satu jurnal, dimuat saat dibuka. */
export function ReceiptPhotoViewer({ id, title, onClose }: { id: number; title: string; onClose: () => void }) {
  const [image, setImage] = useState("");
  const [error, setError] = useState("");
  useEffect(() => {
    journalApi.photo(id).then((r) => setImage(r.image)).catch((e) => setError(e instanceof Error ? e.message : "Gagal memuat foto."));
  }, [id]);
  useEffect(() => {
    const esc = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, [onClose]);

  return (
    <div role="dialog" aria-label={title} onClick={onClose}
      style={{ position: "fixed", inset: 0, background: "rgba(20,14,10,.7)", zIndex: 50, display: "flex", alignItems: "center", justifyContent: "center", padding: 16 }}>
      <div onClick={(e) => e.stopPropagation()} style={{ background: "#fff", borderRadius: 10, padding: 12, maxWidth: "min(900px, 100%)", maxHeight: "100%", overflow: "auto" }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, marginBottom: 8 }}>
          <strong>{title}</strong>
          <button className="iconbtn" onClick={onClose} aria-label="Tutup"><X /></button>
        </div>
        {error ? <p className="err">{error}</p> : image ? (
          <a href={image} download={`${title.replace(/\W+/g, "-")}.jpg`}>
            <img src={image} alt={title} style={{ maxWidth: "100%", maxHeight: "80vh", display: "block" }} />
          </a>
        ) : <p className="note">Memuat foto…</p>}
      </div>
    </div>
  );
}
