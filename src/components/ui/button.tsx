import type { ButtonHTMLAttributes } from "react";

export type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: "primary" | "secondary" | "ghost";
  size?: "default" | "sm" | "icon";
};

const sizeClass = { default: "", sm: " bd-btn-small", icon: " bd-btn-icon" } as const;

export function Button({ variant = "primary", size = "default", className = "", type = "button", ...props }: ButtonProps) {
  return <button type={type} className={`bd-btn bd-btn-${variant}${sizeClass[size]}${className ? ` ${className}` : ""}`} {...props} />;
}
