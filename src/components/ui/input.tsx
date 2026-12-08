import type { InputHTMLAttributes } from "react";

export type InputProps = Omit<InputHTMLAttributes<HTMLInputElement>, "onChange"> & {
  onChange?: (value: string) => void;
  isDisabled?: boolean;
  isReadOnly?: boolean;
  isInvalid?: boolean;
  inputClassName?: string;
};

export function Input({
  className = "",
  inputClassName = "",
  onChange,
  isDisabled,
  isReadOnly,
  isInvalid,
  disabled,
  readOnly,
  ...props
}: InputProps) {
  return (
    <input
      {...props}
      disabled={disabled ?? isDisabled}
      readOnly={readOnly ?? isReadOnly}
      aria-invalid={isInvalid || undefined}
      className={["bd-input", className, inputClassName].filter(Boolean).join(" ")}
      onChange={(event) => onChange?.(event.currentTarget.value)}
    />
  );
}
