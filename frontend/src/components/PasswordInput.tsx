import { useId, useState } from "react";
import { Eye, EyeOff } from "lucide-react";

/** Kolom password dengan tombol lihat/sembunyikan, supaya salah ketik di tablet bisa dicek dulu. */
export default function PasswordInput({ label, value, onChange, autoComplete, autoFocus, disabled }: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  autoComplete: "current-password" | "new-password";
  autoFocus?: boolean;
  disabled?: boolean;
}) {
  const id = useId();
  const [visible, setVisible] = useState(false);
  // Bukan <Field>: tombol di dalam <label> ikut terpicu saat labelnya diklik.
  return (
    <div className="fld pw-fld">
      <label htmlFor={id}>{label}</label>
      <div className="pw">
        <input
          id={id}
          type={visible ? "text" : "password"}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          autoComplete={autoComplete}
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          autoFocus={autoFocus}
          disabled={disabled}
        />
        <button type="button" onClick={() => setVisible((v) => !v)} aria-label={visible ? "Sembunyikan password" : "Tampilkan password"}>
          {visible ? <EyeOff aria-hidden="true" /> : <Eye aria-hidden="true" />}
        </button>
      </div>
    </div>
  );
}
