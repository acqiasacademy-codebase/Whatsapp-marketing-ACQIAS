"use client";

import { ChangeEvent, useCallback, useEffect, useMemo, useState } from "react";
import Papa from "papaparse";
import { CheckCircle2, Download, FileUp, Search, UserMinus, Users, UserPlus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { DataTable, EmptyState, Modal, PageHeading, PageError, PersonCell, SegmentedTabs, StatCard, StatGrid, StatusBadge, TableSkeleton, Toast, formatDate, formatNumber } from "@/components/ui";
import { useDebouncedValue } from "@/lib/use-debounced-value";
import { Badge } from "@/components/ui/badge";
import { Checkbox } from "@/components/ui/checkbox";

type Contact = {
  id: string; name: string; phone: string; email: string | null; tags: string[];
  opted_in: boolean; opted_in_at: string | null; unsubscribed_at: string | null;
  custom_fields: Record<string, unknown>; created_at: string;
};

type CsvRow = Record<string, string>;

export function ContactsScreen() {
  const [contacts, setContacts] = useState<Contact[]>([]);
  const [total, setTotal] = useState(0);
  const [optedInTotal, setOptedInTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState("all");
  const [modalOpen, setModalOpen] = useState(false);
  const [addModalOpen, setAddModalOpen] = useState(false);
  const [adding, setAdding] = useState(false);
  const [manualName, setManualName] = useState("");
  const [manualPhone, setManualPhone] = useState("");
  const [manualEmail, setManualEmail] = useState("");
  const [manualTags, setManualTags] = useState("");
  const [manualConsentConfirmed, setManualConsentConfirmed] = useState(false);
  const [manualError, setManualError] = useState("");
  const [rows, setRows] = useState<CsvRow[]>([]);
  const [fileName, setFileName] = useState("");
  const [consentConfirmed, setConsentConfirmed] = useState(false);
  const [importing, setImporting] = useState(false);
  const [importValidationError, setImportValidationError] = useState("");
  const [importSummary, setImportSummary] = useState("");
  const [toast, setToast] = useState("");
  const [error, setError] = useState("");
  const debouncedQuery = useDebouncedValue(query, 220);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const response = await fetch("/api/contacts", { cache: "no-store" });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error || "Could not load contacts.");
      setContacts(payload.contacts || []);
      setTotal(payload.total || 0);
      setOptedInTotal(payload.optedInTotal || 0);
      setError("");
    } catch (err) { setError(err instanceof Error ? err.message : "Contacts unavailable."); }
    finally { setLoading(false); }
  }, []);
  useEffect(() => { void load(); }, [load]);

  const filtered = useMemo(() => contacts.filter((contact) => {
    const matchesQuery = `${contact.name} ${contact.phone} ${contact.email || ""} ${(contact.tags || []).join(" ")}`.toLowerCase().includes(debouncedQuery.toLowerCase());
    const matchesFilter = filter === "all" || (filter === "opted_in" ? contact.opted_in && !contact.unsubscribed_at : !contact.opted_in || Boolean(contact.unsubscribed_at));
    return matchesQuery && matchesFilter;
  }), [contacts, debouncedQuery, filter]);

  const optedInCount = optedInTotal;
  const notEligibleCount = Math.max(0, total - optedInTotal);

  function readFile(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (!file) return;
    setFileName(file.name);
    setImportSummary("");
    setImportValidationError("");
    setRows([]);
    event.target.value = "";
    if (file.size > 5 * 1024 * 1024) { const message = "This file is larger than 5 MB. Split it into smaller CSV files and try again."; setImportSummary(message); setImportValidationError(message); return; }
    Papa.parse<CsvRow>(file, {
      header: true,
      skipEmptyLines: "greedy",
      transformHeader: (header) => header.trim().toLowerCase().replace(/\s+/g, "_"),
      complete: (result) => {
        const cleanRows = result.data.filter((row) => Object.values(row).some((value) => String(value || "").trim()));
        setRows(cleanRows);
        const fields = result.meta.fields || [];
        let validationMessage = "";
        if (result.errors.length) validationMessage = `${result.errors.length} CSV parsing issue(s) found. Review the file before importing.`;
        if (cleanRows.length > 10000) validationMessage = "This file contains more than 10,000 rows. Split it into smaller CSV files.";
        if (!fields.some((field) => ["phone", "phone_number", "mobile"].includes(field))) validationMessage = "Your CSV needs a phone, phone_number or mobile column.";
        if (validationMessage) { setImportSummary(validationMessage); setImportValidationError(validationMessage); }
      },
      error: (parseError) => { setImportSummary(parseError.message); setImportValidationError(parseError.message); },
    });
  }

  function openImport() {
    setRows([]);
    setFileName("");
    setConsentConfirmed(false);
    setImportSummary("");
    setImportValidationError("");
    setModalOpen(true);
  }

  function openAddContact() {
    setManualName("");
    setManualPhone("");
    setManualEmail("");
    setManualTags("");
    setManualConsentConfirmed(false);
    setManualError("");
    setAddModalOpen(true);
  }

  async function addContact() {
    if (!manualPhone.trim()) {
      setManualError("A phone number with its country code is required.");
      return;
    }
    setAdding(true);
    setManualError("");
    try {
      const response = await fetch("/api/contacts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: manualName,
          phone: manualPhone,
          email: manualEmail,
          tags: manualTags,
          consentConfirmed: manualConsentConfirmed,
        }),
      });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error || "Could not add contact.");
      setAddModalOpen(false);
      setToast(manualConsentConfirmed ? "Contact added with recorded marketing consent" : "Contact added. Marketing consent is not recorded.");
      setQuery("");
      setFilter("all");
      await load();
    } catch (err) {
      setManualError(err instanceof Error ? err.message : "Could not add contact.");
    } finally {
      setAdding(false);
    }
  }

  async function importContacts() {
    if (!rows.length) return;
    setImporting(true);
    setImportSummary("");
    try {
      const response = await fetch("/api/contacts/import", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ rows, consentConfirmed }) });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error || "Import failed.");
      const invalidCount = Array.isArray(payload.invalid) ? payload.invalid.length : 0;
      const duplicateCount = Number(payload.duplicatesInFileRemoved || 0);
      const importNotes = [
        invalidCount ? `${formatNumber(invalidCount)} invalid rows skipped` : "",
        duplicateCount ? `${formatNumber(duplicateCount)} duplicate rows merged` : "",
      ].filter(Boolean);
      setToast(`${formatNumber(payload.imported)} contacts imported${importNotes.length ? ` · ${importNotes.join(" · ")}` : ""}`);
      setRows([]);
      setFileName("");
      setConsentConfirmed(false);
      setImportValidationError("");
      setImportSummary("");
      setModalOpen(false);
      await load();
    } catch (err) { setImportSummary(err instanceof Error ? err.message : "Import failed."); }
    finally { setImporting(false); }
  }

  function exportCsv() {
    const header = ["name", "phone", "email", "opted_in", "tags"];
    const safeCell = (value: unknown) => {
      const raw = String(value ?? "");
      const spreadsheetSafe = /^[\s]*[=+\-@]/.test(raw) ? `'${raw}` : raw;
      return `"${spreadsheetSafe.replace(/"/g, '""')}"`;
    };
    const lines = [header.join(","), ...filtered.map((contact) => [contact.name, contact.phone, contact.email || "", contact.opted_in && !contact.unsubscribed_at ? "yes" : "no", (contact.tags || []).join(";")].map(safeCell).join(","))];
    const blob = new Blob([lines.join("\n")], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a"); link.href = url; link.download = "contacts-export.csv"; link.click(); window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  return (
    <>
      <PageHeading title="Contacts" subtitle="Keep your customer list organised and track marketing consent." action={<div className="bd-contact-actions"><Button variant="secondary" onClick={openAddContact}><UserPlus size={15} /> Add contact</Button><Button onClick={openImport}><FileUp size={15} /> Import contacts</Button></div>} />
      {error && <PageError message={error} onRetry={() => void load()} />}
      <StatGrid columns={3}>
        <StatCard loading={loading} icon={<Users />} label="Total contacts" value={formatNumber(total)} foot="Saved in your contact list" />
        <StatCard loading={loading} icon={<CheckCircle2 />} label="Marketing opted-in" value={formatNumber(optedInCount)} foot="Eligible for campaign audiences" />
        <StatCard loading={loading} icon={<UserMinus />} label="Not eligible" value={formatNumber(notEligibleCount)} foot="No recorded consent or opted out" />
      </StatGrid>
      <section className="bd-card">
        <div className="bd-card-header"><div><div className="bd-card-title">Customer list</div><div className="bd-card-desc">{formatNumber(total)} saved contacts · Showing up to 2,000 most recent</div></div><Button variant="secondary" size="sm" onClick={exportCsv}><Download size={13} /> Export CSV</Button></div>
        <div className="bd-campaign-toolbar">
          <div className="bd-search-box"><Search /><input aria-label="Search contacts" placeholder="Search name, number or email" value={query} onChange={(event) => setQuery(event.target.value)} /></div>
          <SegmentedTabs ariaLabel="Filter contacts by marketing consent" value={filter} onChange={setFilter} options={[{ id: "all", label: "All", count: total }, { id: "opted_in", label: "Opted in", count: optedInCount }, { id: "not_opted_in", label: "Not eligible", count: notEligibleCount }]} />
          <span className="bd-campaign-result-count">{filtered.length} shown</span>
        </div>
        {loading ? <TableSkeleton columns={5} rows={5} /> : filtered.length ? <DataTable ariaLabel="Contacts table" rows={filtered} getRowId={(contact) => contact.id} columns={[
          { id: "contact", header: "Contact", cell: (contact) => <PersonCell name={contact.name} subtitle={contact.email || "No email"} /> },
          { id: "phone", header: "Phone number", cell: (contact) => contact.phone },
          { id: "tags", header: "Tags", cell: (contact) => contact.tags?.length ? <div style={{ display: "flex", gap: 6 }}>{contact.tags.slice(0, 2).map((tag) => <Badge key={tag} variant="muted" className="bd-contact-tag">{tag}</Badge>)}{contact.tags.length > 2 && <span className="bd-secondary-cell">+{contact.tags.length - 2}</span>}</div> : <span className="bd-secondary-cell">No tags</span> },
          { id: "consent", header: "Marketing consent", cell: (contact) => <StatusBadge status={contact.unsubscribed_at ? "opted out" : contact.opted_in ? "opted in" : "not opted in"} /> },
          { id: "added", header: "Added", cell: (contact) => formatDate(contact.created_at) },
        ]} /> : <EmptyState title="No contacts found" description={query || filter !== "all" ? "Try another search or filter." : "Add a contact manually or import a CSV. Only contacts with recorded marketing consent can be added to a campaign."} action={!query && filter === "all" ? <div className="bd-contact-empty-actions"><Button size="sm" onClick={openAddContact}><UserPlus size={13} /> Add contact</Button><Button size="sm" variant="secondary" onClick={openImport}><FileUp size={13} /> Import CSV</Button></div> : undefined} icon={<Users />} />}
      </section>
      {addModalOpen && <Modal title="Add a contact" description="Save one customer without preparing a CSV. Enter the full international phone number." onClose={() => setAddModalOpen(false)} footer={<><Button variant="secondary" onClick={() => setAddModalOpen(false)} disabled={adding}>Cancel</Button><Button onClick={() => void addContact()} disabled={adding || !manualPhone.trim()}>{adding ? "Saving…" : <><UserPlus size={14} /> Add contact</>}</Button></>}>
        <label className="bd-field"><span className="bd-field-label">Name <span className="bd-field-hint">(optional)</span></span><input className="bd-input" value={manualName} maxLength={120} onChange={(event) => setManualName(event.currentTarget.value)} placeholder="e.g. Rahul Sharma" autoComplete="name" /></label>
        <label className="bd-field"><span className="bd-field-label">WhatsApp phone number</span><input className="bd-input" type="tel" inputMode="tel" autoComplete="tel" value={manualPhone} onChange={(event) => setManualPhone(event.currentTarget.value)} placeholder="+91 98765 43210" required aria-describedby="bd-manual-phone-hint" /><span className="bd-field-hint" id="bd-manual-phone-hint">Include + and the country code. Example: +91 for India. The number is saved in international format.</span></label>
        <label className="bd-field"><span className="bd-field-label">Email <span className="bd-field-hint">(optional)</span></span><input className="bd-input" type="email" autoComplete="email" maxLength={254} value={manualEmail} onChange={(event) => setManualEmail(event.currentTarget.value)} placeholder="name@example.com" /></label>
        <label className="bd-field"><span className="bd-field-label">Tags <span className="bd-field-hint">(optional)</span></span><input className="bd-input" value={manualTags} maxLength={500} onChange={(event) => setManualTags(event.currentTarget.value)} placeholder="e.g. UPSC, Foundation, 2027" /><span className="bd-field-hint">Separate tags with commas. You can add up to 20 tags.</span></label>
        <div className="bd-notice"><strong>Marketing consent</strong><br />New contacts are not eligible for campaigns by default. Only confirm consent when you have a valid record of permission.</div>
        <Checkbox isSelected={manualConsentConfirmed} onChange={setManualConsentConfirmed} size="sm">I confirm this person has explicitly agreed to receive WhatsApp marketing messages from ACQ IAS.</Checkbox>
        {manualError && <div className="bd-form-error" role="alert">{manualError}</div>}
      </Modal>}
      {modalOpen && <Modal title="Import contacts" description="Upload a CSV with customer details. Phone numbers must include their country code." onClose={() => setModalOpen(false)} footer={<><Button variant="secondary" onClick={() => setModalOpen(false)}>Cancel</Button><Button onClick={() => void importContacts()} disabled={!rows.length || importing || Boolean(importValidationError)}>{importing ? "Importing…" : `Import ${formatNumber(rows.length)} rows`}</Button></>}>
        <label className="bd-field"><span className="bd-field-label">CSV file</span><input className="bd-input" type="file" accept=".csv,text/csv" onChange={readFile} /></label>
        {fileName && <div className="bd-notice"><strong>{fileName}</strong><br />{formatNumber(rows.length)} data rows found. Expected columns: <code>name, phone, email, tags, opted_in</code>. Any extra columns are stored as custom fields.</div>}
        <Checkbox isSelected={consentConfirmed} onChange={setConsentConfirmed} size="sm" className="bd-consent-checkbox">I confirm the contacts being marked as opted in have given permission to receive WhatsApp marketing messages. Rows explicitly marked no/false remain opted out.</Checkbox>
        <div className="bd-field-hint">A row can also be opted in using an <code>opted_in</code>, <code>optin</code> or <code>consent</code> column containing yes/true/1. Do not mark contacts as opted in without valid permission.</div>
        {importSummary && <div className="bd-notice">{importSummary}</div>}
      </Modal>}
      {toast && <Toast message={toast} onClose={() => setToast("")} />}
    </>
  );
}
