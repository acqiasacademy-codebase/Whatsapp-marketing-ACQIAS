import type { InputHTMLAttributes, ReactNode } from "react";

type CheckboxProps = Omit<InputHTMLAttributes<HTMLInputElement>, "type" | "checked" | "onChange" | "size"> & {
  isSelected: boolean;
  onChange: (checked: boolean) => void;
  size?: "sm" | "md";
  children: ReactNode;
};

export function Checkbox({ isSelected, onChange, size = "md", className = "", children, ...props }: CheckboxProps) {
  return (
    <label className={["bd-checkbox", `bd-checkbox-${size}`, className].filter(Boolean).join(" ")}>
      <input {...props} type="checkbox" checked={isSelected} onChange={(event) => onChange(event.currentTarget.checked)} />
      <span>{children}</span>
    </label>
  );
}
