import type { HTMLAttributes, SelectHTMLAttributes } from "react";

export type SelectProps = Omit<SelectHTMLAttributes<HTMLSelectElement>, "value" | "onChange" | "size"> & {
  selectedKey?: string | number | null;
  onSelectionChange?: (key: string | null) => void;
  size?: "sm" | "md";
  triggerClassName?: string;
  placeholder?: string;
};

type SelectItemProps = HTMLAttributes<HTMLOptionElement> & {
  id: string;
  textValue?: string;
};

export function Select({
  selectedKey,
  onSelectionChange,
  size = "md",
  className = "",
  triggerClassName = "",
  placeholder,
  children,
  ...props
}: SelectProps) {
  return (
    <select
      {...props}
      value={selectedKey == null ? "" : String(selectedKey)}
      onChange={(event) => onSelectionChange?.(event.currentTarget.value || null)}
      className={["bd-select", `bd-select-${size}`, className, triggerClassName].filter(Boolean).join(" ")}
    >
      {placeholder && <option value="" disabled>{placeholder}</option>}
      {children}
    </select>
  );
}

export function SelectItem({ id, children, textValue, ...props }: SelectItemProps) {
  return <option value={id} {...props}>{textValue || children}</option>;
}
