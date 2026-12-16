/** Pilihan laporan resmi (bulan yang sudah ditutup) atau sementara (data terbaru). */
export default function PeriodToggle({ provisional, onChange }: { provisional: boolean; onChange: (provisional: boolean) => void }) {
  return (
    <div className="seg" role="group" aria-label="Jenis laporan">
      <button aria-pressed={!provisional} onClick={() => onChange(false)}>Resmi</button>
      <button aria-pressed={provisional} onClick={() => onChange(true)}>Sementara</button>
    </div>
  );
}
