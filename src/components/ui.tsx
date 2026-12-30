"use client";

import { useEffect, useRef } from "react";
import Link from "next/link";
import { ArrowUpRight, Check, X } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { Button } from "@/components/ui/button";

export function PageHeading({ title, subtitle, action }: { title: string; subtitle?: string; action?: React.ReactNode }) {
  return (
    <div className="bd-page-heading">
      <div>
        <h1 className="bd-page-title">{title}</h1>
        {subtitle && <p className="bd-page-subtitle">{subtitle}</p>}
      </div>
      {action}
    </div>
  );
}

export function StatusBadge({ status }: { status: string }) {
  const normalized = status.toLowerCase();
  const variant = ["delivered", "read", "completed", "approved", "sent", "active", "opted in"].includes(normalized)
    ? "success"
    : ["failed", "rejected", "paused", "cancelled", "disabled", "opted out", "not opted in"].includes(normalized)
      ? "destructive"
      : ["queued", "running", "pending", "processing", "unknown", "in_appeal"].includes(normalized)
        ? "warning"
        : "muted";
  return <Badge variant={variant} className="bd-status-chip">{status.toLowerCase().replaceAll("_", " ")}</Badge>;
}

export function Toast({ message, onClose }: { message: string; onClose: () => void }) {
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  useEffect(() => {
    const timer = window.setTimeout(() => closeRef.current(), 4200);
    return () => window.clearTimeout(timer);
  }, [message]);
  return <div className="bd-toast" role="status" aria-live="polite"><span>{message}</span><button type="button" onClick={onClose} aria-label="Dismiss notification"><X size={15} /></button></div>;
}

export function Modal({ title, description, onClose, children, footer, className = "" }: { title: string; description?: string; onClose: () => void; children: React.ReactNode; footer?: React.ReactNode; className?: string }) {
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => { if (event.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose]);
  return (
    <div className="bd-modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <section className={`bd-modal${className ? ` ${className}` : ""}`} role="dialog" aria-modal="true" aria-labelledby="bd-modal-title" tabIndex={-1}>
        <header className="bd-modal-header">
          <div><h2 id="bd-modal-title">{title}</h2>{description && <p>{description}</p>}</div>
          <button type="button" className="bd-icon-button" onClick={onClose} aria-label="Close dialog"><X size={18} /></button>
        </header>
        <div className="bd-modal-body">{children}</div>
        {footer && <footer className="bd-modal-footer">{footer}</footer>}
      </section>
    </div>
  );
}

export function EmptyState({ title, description, action, icon, compact = false }: { title: string; description: string; action?: React.ReactNode; icon?: React.ReactNode; compact?: boolean }) {
  return <div className={`bd-empty-state${compact ? " bd-empty-state-compact" : ""}`}>
    <div className="bd-empty-icon">{icon || <Check size={20} />}</div>
    <div className="bd-empty-title">{title}</div><div className="bd-empty-copy">{description}</div>{action}
  </div>;
}

export function formatNumber(value: number | null | undefined) {
  return new Intl.NumberFormat("en-IN").format(value || 0);
}

export function formatDate(value: string | null | undefined) {
  if (!value) return "—";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "—" : new Intl.DateTimeFormat("en-IN", { day: "2-digit", month: "short", year: "numeric" }).format(date);
}

export function formatTime(value: string | null | undefined) {
  if (!value) return "";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "" : new Intl.DateTimeFormat("en-IN", { hour: "2-digit", minute: "2-digit" }).format(date);
}

export function TableFrame({ children, label }: { children: React.ReactNode; label: string }) {
  return <div className="bd-table-wrap" role="region" aria-label={label} tabIndex={0}>{children}</div>;
}

export type DataTableColumn<T> = {
  id: string;
  header: React.ReactNode;
  cell: (row: T) => React.ReactNode;
  className?: string;
  headerClassName?: string;
};

export function DataTable<T>({ rows, columns, getRowId, ariaLabel }: { rows: T[]; columns: DataTableColumn<T>[]; getRowId: (row: T) => string; ariaLabel: string }) {
  return (
    <TableFrame label={ariaLabel}>
      <table className="bd-data-table" aria-label={ariaLabel}>
        <thead><tr>{columns.map((column) => <th scope="col" key={column.id} className={column.headerClassName}>{column.header}</th>)}</tr></thead>
        <tbody>{rows.map((row) => <tr key={getRowId(row)}>{columns.map((column) => <td key={column.id} className={column.className}>{column.cell(row)}</td>)}</tr>)}</tbody>
      </table>
    </TableFrame>
  );
}

export function TableSkeleton({ columns = 5, rows = 5 }: { columns?: number; rows?: number }) {
  return (
    <div className="bd-table-wrap" aria-busy="true" aria-label="Loading table data">
      <table className="bd-data-table bd-loading-table">
        <thead><tr>{Array.from({ length: columns }, (_, index) => <th key={index}><Skeleton className="bd-skeleton-cell bd-skeleton-heading" /></th>)}</tr></thead>
        <tbody>{Array.from({ length: rows }, (_, row) => <tr key={row}>{Array.from({ length: columns }, (_, column) => <td key={column}><Skeleton className={`bd-skeleton-cell ${column === 0 ? "bd-skeleton-primary" : ""}`} /></td>)}</tr>)}</tbody>
      </table>
    </div>
  );
}

export function PageError({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <div className="bd-page-error" role="alert">
      <div><strong>Something didn’t load</strong><p>{message}</p></div>
      {onRetry && <Button variant="secondary" size="sm" type="button" onClick={onRetry}>Try again</Button>}
    </div>
  );
}

export function StatCard({ label, value, foot, icon, href, loading }: { label: string; value: React.ReactNode; foot?: React.ReactNode; icon?: React.ReactNode; href?: string; loading?: boolean }) {
  return (
    <div className="bd-stat-card">
      <div className="bd-stat-top">{icon && <span className="bd-stat-icon" aria-hidden="true">{icon}</span>}{label}</div>
      {href && <Link href={href} className="bd-round-arrow bd-stat-arrow" aria-label={`Open ${label}`}><ArrowUpRight /></Link>}
      <div className="bd-stat-value">{loading ? <Skeleton className="bd-metric-skeleton" /> : value}</div>
      {foot && <div className="bd-stat-foot">{foot}</div>}
    </div>
  );
}

export function StatGrid({ children, columns = 4, label }: { children: React.ReactNode; columns?: 3 | 4; label?: string }) {
  return <section className={`bd-stats-grid${columns === 3 ? " bd-three-up" : ""}`} aria-label={label}>{children}</section>;
}

export type TabOption = { id: string; label: string; count?: number };

export function SegmentedTabs({ options, value, onChange, ariaLabel }: { options: TabOption[]; value: string; onChange: (id: string) => void; ariaLabel: string }) {
  return (
    <div className="bd-tabs" role="tablist" aria-label={ariaLabel}>
      {options.map((option) => (
        <button key={option.id} type="button" role="tab" aria-selected={value === option.id} className={`bd-tab${value === option.id ? " is-active" : ""}`} onClick={() => onChange(option.id)}>
          {option.label}{option.count !== undefined && <span className="bd-tab-count">{option.count}</span>}
        </button>
      ))}
    </div>
  );
}

export function PersonCell({ name, subtitle }: { name: string; subtitle?: string | null }) {
  const initial = (name || "?").trim().slice(0, 1).toUpperCase();
  const tone = Array.from(name || "?").reduce((total, char) => total + char.charCodeAt(0), 0) % 5;
  return (
    <div className="bd-person">
      <span className={`bd-person-avatar tone-${tone}`} aria-hidden="true">{initial}</span>
      <div><div className="bd-primary-cell">{name}</div>{subtitle !== undefined && <div className="bd-secondary-cell">{subtitle || "—"}</div>}</div>
    </div>
  );
}
