import type { HTMLAttributes } from "react";

export type BadgeVariant = "secondary" | "destructive" | "success" | "warning" | "muted";
export interface BadgeProps extends HTMLAttributes<HTMLSpanElement> {
  variant?: BadgeVariant;
}

export function Badge({ variant = "secondary", className = "", ...props }: BadgeProps) {
  return <span className={["bd-badge", `bd-badge-${variant}`, className].filter(Boolean).join(" ")} {...props} />;
}
