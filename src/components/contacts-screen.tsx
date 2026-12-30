"use client";

import { ChangeEvent, useCallback, useEffect, useState } from "react";
import Papa from "papaparse";
import { CheckCircle2, ChevronLeft, ChevronRight, Download, FileUp, Pencil, Search, Trash2, UserMinus, Users, UserPlus } from "lucide-react";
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
const PAGE_SIZE = 50;

export function ContactsScreen() {
  const [contacts, setContacts] = useState<Contact[]>([]);
  const [total, setTotal] = useState(0);
  const [matchedTotal, setMatchedTotal] = useState(0);
  const [optedInTotal, setOptedInTotal] = useState(0);
  const [notEligibleTotal, setNotEligibleTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [tags, setTags] = useState<string[]>([]);
  const [tagFilter, setTagFilter] = useState("");
  const [loading, setLoading] = useState(true);
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState("all");
  const [modalOpen, setModalOpen] = useState(false);
  const [addModalOpen, setAddModalOpen] = useState(false);
  const [editContact, setEditContact] = useState<Contact | null>(null);
  const [optOutContact, setOptOutContact] = useState<Contact | null>(null);
  const [deleteContact, setDeleteContact] = useState<Contact | null>(null);
  const [adding, setAdding] = useState(false);
  const [savingEdit, setSavingEdit] = useState(false);
  const [optingOut, setOptingOut] = useState(false);
  const [deletingContact, setDeletingContact] = useState(false);
  const [manualName, setManualName] = useState("");
  const [manualPhone, setManualPhone] = useState("");
  const [manualEmail, setManualEmail] = useState("");
  const [manualTags, setManualTags] = useState("");
  const [manualConsentConfirmed, setManualConsentConfirmed] = useState(false);
  const [manualError, setManualError] = useState("");
  const [editName, setEditName] = useState("");
  const [editEmail, setEditEmail] = useState("");
  const [editTags, setEditTags] = useState("");
  const [editError, setEditError] = useState("");
  const [rows, setRows] = useState<CsvRow[]>([]);
  const [fileName, setFileName] = useState("");
  const [consentConfirmed, setConsentConfirmed] = useState(false);
  const [importing, setImporting] = useState(false);
  const [importValidationError, setImportValidationError] = useState("");
  const [importSummary, setImportSummary] = useState("");
  const [exporting, setExporting] = useState(false);
  const [skippedRows, setSkippedRows] = useState<Array<{ row: number; reason: string }>>([]);
  const [toast, setToast] = useState("");
  const [error, setError] = useState("");
  const [selectedContactIds, setSelectedContactIds] = useState<Set<string>>(new Set());
  const [bulkContactAction, setBulkContactAction] = useState<"opt_in" | "opt_out" | "delete" | null>(null);
  const [bulkConsentConfirmed, setBulkConsentConfirmed] = useState(false);
  const [bulkWorking, setBulkWorking] = useState(false);
  const debouncedQuery = useDebouncedValue(query, 250);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams({ page: String(page), pageSize: String(PAGE_SIZE), q: debouncedQuery, status: filter, tag: tagFilter });
      const response = await fetch(`/api/contacts?${params.toString()}`, { cache: "no-store" });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error || "Could not load contacts.");
      setContacts(payload.contacts || []);
      setTotal(payload.total || 0);
      setMatchedTotal(payload.matchedTotal || 0);
      setOptedInTotal(payload.optedInTotal || 0);
      setNotEligibleTotal(payload.notEligibleTotal || 0);
      setTotalPages(payload.totalPages || 1);
      setError("");
    } catch (err) { setError(err instanceof Error ? err.message : "Contacts unavailable."); }
    finally { setLoading(false); }
  }, [page, debouncedQuery, filter, tagFilter]);

  useEffect(() => { void load(); }, [load]);
  useEffect(() => {
    fetch("/api/contacts/tags", { cache: "no-store" }).then(async (response) => {
      const payload = await response.json();
      if (response.ok) setTags(payload.tags || []);
    }).catch(() => undefined);
  }, []);
  useEffect(() => { setPage(1); }, [debouncedQuery, filter, tagFilter]);
  useEffect(() => { setSelectedContactIds(new Set()); }, [page, debouncedQuery, filter, tagFilter]);

  const selectedCount = selectedContactIds.size;
  const allPageSelected = contacts.length > 0 && contacts.every((contact) => selectedContactIds.has(contact.id));

  function toggleContactSelection(id: string, checked: boolean) {
    setSelectedContactIds((current) => {
      const next = new Set(current);
      if (checked) next.add(id);
      else next.delete(id);
      return next;
    });
  }

  function togglePageSelection(checked: boolean) {
    setSelectedContactIds((current) => {
      const next = new Set(current);
      for (const contact of contacts) {
        if (checked) next.add(contact.id);
        else next.delete(contact.id);
      }
      return next;
    });
  }

  function openBulkAction(action: "opt_in" | "opt_out" | "delete") {
    setBulkConsentConfirmed(false);
    setBulkContactAction(action);
  }

  async function runBulkContactAction() {
    if (!bulkContactAction || !selectedContactIds.size) return;
    if (bulkContactAction === "opt_in" && !bulkConsentConfirmed) return;
    setBulkWorking(true);
    try {
      const response = await fetch("/api/contacts/bulk", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: bulkContactAction,
          ids: Array.from(selectedContactIds),
          consentConfirmed: bulkContactAction === "opt_in" && bulkConsentConfirmed,
        }),
      });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error || "The bulk action could not be completed.");
      setToast(payload.message || "Bulk action completed.");
      setSelectedContactIds(new Set());
      setBulkContactAction(null);
      await load();
      const tagResponse = await fetch("/api/contacts/tags", { cache: "no-store" });
      const tagPayload = await tagResponse.json();
      if (tagResponse.ok) setTags(tagPayload.tags || []);
    } catch (err) {
      setError(err instanceof Error ? err.message : "The bulk action could not be completed.");
    } finally {
      setBulkWorking(false);
    }
  }

  function readFile(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (!file) return;
    setFileName(file.name); setImportSummary(""); setImportValidationError(""); setRows([]); event.target.value = "";
    if (file.size > 5 * 1024 * 1024) { const message = "This file is larger than 5 MB. Split it into smaller CSV files and try again."; setImportSummary(message); setImportValidationError(message); return; }
    Papa.parse<CsvRow>(file, {
      header: true, skipEmptyLines: "greedy",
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

  function openImport() { setRows([]); setFileName(""); setConsentConfirmed(false); setImportSummary(""); setImportValidationError(""); setModalOpen(true); }
  function openAddContact() { setManualName(""); setManualPhone(""); setManualEmail(""); setManualTags(""); setManualConsentConfirmed(false); setManualError(""); setAddModalOpen(true); }

  async function addContact() {
    if (!manualPhone.trim()) { setManualError("A valid mobile number is required. Indian 10-digit numbers are accepted."); return; }
    setAdding(true); setManualError("");
    try {
      const response = await fetch("/api/contacts", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name: manualName, phone: manualPhone, email: manualEmail, tags: manualTags, consentConfirmed: manualConsentConfirmed }) });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error || "Could not add contact.");
      setAddModalOpen(false); setToast(manualConsentConfirmed ? "Contact added with recorded marketing consent" : "Contact added. Marketing consent is not recorded.");
      setQuery(""); setFilter("all"); setTagFilter(""); setPage(1); await load();
    } catch (err) { setManualError(err instanceof Error ? err.message : "Could not add contact."); }
    finally { setAdding(false); }
  }

  function openEdit(contact: Contact) {
    setEditContact(contact); setEditName(contact.name); setEditEmail(contact.email || ""); setEditTags((contact.tags || []).join(", ")); setEditError("");
  }

  async function saveEdit() {
    if (!editContact) return;
    setSavingEdit(true); setEditError("");
    try {
      const response = await fetch("/api/contacts", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id: editContact.id, name: editName, email: editEmail, tags: editTags }) });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error || "Could not update contact.");
      setEditContact(null); setToast("Contact details updated."); await load();
      const tagResponse = await fetch("/api/contacts/tags", { cache: "no-store" });
      const tagPayload = await tagResponse.json(); if (tagResponse.ok) setTags(tagPayload.tags || []);
    } catch (err) { setEditError(err instanceof Error ? err.message : "Could not update contact."); }
    finally { setSavingEdit(false); }
  }

  async function confirmDeleteContact() {
    if (!deleteContact) return;
    const target = deleteContact;
    setDeletingContact(true);
    try {
      const response = await fetch(`/api/contacts?id=${encodeURIComponent(target.id)}`, { method: "DELETE" });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error || "Could not delete contact.");
      setDeleteContact(null);
      setToast(`${target.name} was permanently deleted.`);
      if (contacts.length === 1 && page > 1) setPage((current) => Math.max(1, current - 1));
      else await load();
      const tagResponse = await fetch("/api/contacts/tags", { cache: "no-store" });
      const tagPayload = await tagResponse.json();
      if (tagResponse.ok) setTags(tagPayload.tags || []);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not delete contact.");
    } finally {
      setDeletingContact(false);
    }
  }

  async function confirmOptOut() {
    if (!optOutContact) return;
    setOptingOut(true);
    try {
      const response = await fetch("/api/contacts", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id: optOutContact.id, action: "opt_out" }) });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error || "Could not opt out contact.");
      setToast(`${optOutContact.name} has been opted out and excluded from future campaigns.`); setOptOutContact(null); await load();
    } catch (err) { setError(err instanceof Error ? err.message : "Could not opt out contact."); }
    finally { setOptingOut(false); }
  }

  async function importContacts() {
    if (!rows.length) return;
    setImporting(true); setImportSummary("");
    try {
      const response = await fetch("/api/contacts/import", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ rows, consentConfirmed }) });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error || "Import failed.");
      const invalidCount = Array.isArray(payload.invalid) ? payload.invalid.length : 0;
      const duplicateCount = Number(payload.duplicatesInFileRemoved || 0);
      const invalidRows = Array.isArray(payload.invalid) ? payload.invalid as Array<{ row: number; reason: string }> : [];
      setSkippedRows(invalidRows);
      const importNotes = [invalidCount ? `${formatNumber(invalidCount)} invalid rows skipped` : "", duplicateCount ? `${formatNumber(duplicateCount)} duplicate rows merged` : ""].filter(Boolean);
      setToast(`${formatNumber(payload.imported)} contacts imported${importNotes.length ? ` · ${importNotes.join(" · ")}` : ""}`);
      setRows([]); setFileName(""); setConsentConfirmed(false); setImportValidationError(""); setImportSummary(""); setModalOpen(false);
      setPage(1); await load();
      const tagResponse = await fetch("/api/contacts/tags", { cache: "no-store" });
      const tagPayload = await tagResponse.json(); if (tagResponse.ok) setTags(tagPayload.tags || []);
    } catch (err) { setImportSummary(err instanceof Error ? err.message : "Import failed."); }
    finally { setImporting(false); }
  }

  async function exportCsv() {
    setExporting(true);
    try {
      const params = new URLSearchParams({ q: debouncedQuery, status: filter, tag: tagFilter });
      const response = await fetch(`/api/contacts/export?${params.toString()}`, { cache: "no-store" });
      if (!response.ok) { const payload = await response.json(); throw new Error(payload.error || "Could not export contacts."); }
      const blob = await response.blob(); const url = URL.createObjectURL(blob);
      const link = document.createElement("a"); link.href = url; link.download = "contacts-export.csv"; link.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000); setToast("Filtered contacts exported.");
    } catch (err) { setError(err instanceof Error ? err.message : "Could not export contacts."); }
    finally { setExporting(false); }
  }

  function downloadImportTemplate() {
    const csv = "name,phone,email,tags,opted_in\r\n";
    const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
    const link = document.createElement("a"); link.href = url; link.download = "broadcast-desk-contacts-template.csv"; link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function downloadSkippedRows() {
    if (!skippedRows.length) return;
    const escapeCell = (value: unknown) => { const raw = String(value ?? ""); const safe = /^[\s]*[=+\-@]/.test(raw) ? `'${raw}` : raw; return `"${safe.replace(/"/g, '""')}"`; };
    const csv = ["row,reason", ...skippedRows.map((item) => `${item.row},${escapeCell(item.reason)}`)].join("\r\n");
    const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
    const link = document.createElement("a"); link.href = url; link.download = "contacts-import-skipped-rows.csv"; link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  const resultStart = matchedTotal ? ((page - 1) * PAGE_SIZE) + 1 : 0;
  const resultEnd = Math.min(page * PAGE_SIZE, matchedTotal);

  return (
    <>
      <PageHeading title="Contacts" subtitle="Manage your customer list, search every record and keep marketing consent accurate." action={<div className="bd-contact-actions"><Button variant="secondary" onClick={openAddContact}><UserPlus size={15} /> Add contact</Button><Button onClick={openImport}><FileUp size={15} /> Import contacts</Button></div>} />
      {error && <PageError message={error} onRetry={() => void load()} />}
      {skippedRows.length > 0 && <div className="bd-import-skipped-banner"><div><strong>{formatNumber(skippedRows.length)} CSV row(s) were skipped.</strong><span>Download the report to see each invalid row and its reason.</span></div><Button size="sm" variant="secondary" onClick={downloadSkippedRows}><Download size={13} /> Download report</Button></div>}
      <section className="bd-card">
        <div className="bd-card-header"><div><div className="bd-card-title">Customer list</div><div className="bd-card-desc">{formatNumber(total)} saved contacts · Search and filters apply across the full database</div></div><Button variant="secondary" size="sm" onClick={() => void exportCsv()} disabled={exporting || loading}><Download size={13} /> {exporting ? "Exporting…" : "Export CSV"}</Button></div>
        <div className="bd-campaign-toolbar bd-contact-toolbar">
          <div className="bd-search-box"><Search /><input aria-label="Search contacts" placeholder="Search name, number or email" value={query} onChange={(event) => { setQuery(event.currentTarget.value); setPage(1); }} /></div>
          <SegmentedTabs ariaLabel="Filter contacts by marketing consent" value={filter} onChange={(value) => { setFilter(value); setPage(1); }} options={[{ id: "all", label: "All", count: total }, { id: "opted_in", label: "Opted in", count: optedInTotal }, { id: "not_opted_in", label: "Not eligible", count: notEligibleTotal }]} />
          <select className="bd-select bd-tag-filter" aria-label="Filter contacts by tag" value={tagFilter} onChange={(event) => { setTagFilter(event.currentTarget.value); setPage(1); }}><option value="">All tags</option>{tags.map((tag) => <option key={tag} value={tag}>{tag}</option>)}</select>
          <span className="bd-campaign-result-count">{matchedTotal ? `${formatNumber(resultStart)}–${formatNumber(resultEnd)} of ${formatNumber(matchedTotal)}` : "0 results"}</span>
        </div>
        {selectedCount > 0 && <div className="bd-contact-bulk-bar" role="region" aria-label="Bulk contact actions">
          <span><strong>{formatNumber(selectedCount)}</strong> selected on this page</span>
          <div>
            <Button size="sm" variant="secondary" onClick={() => openBulkAction("opt_in")}><UserPlus size={13} /> Opt in</Button>
            <Button size="sm" variant="secondary" onClick={() => openBulkAction("opt_out")}><UserMinus size={13} /> Opt out</Button>
            <Button size="sm" variant="ghost" className="bd-contact-delete-action" onClick={() => openBulkAction("delete")}><Trash2 size={13} /> Delete</Button>
            <Button size="sm" variant="ghost" onClick={() => setSelectedContactIds(new Set())}>Clear</Button>
          </div>
        </div>}
        {loading ? <TableSkeleton columns={7} rows={5} /> : contacts.length ? <>
          <DataTable ariaLabel="Contacts table" rows={contacts} getRowId={(contact) => contact.id} columns={[
            { id: "select", header: <input className="bd-table-checkbox" type="checkbox" aria-label="Select all contacts on this page" checked={allPageSelected} onChange={(event) => togglePageSelection(event.currentTarget.checked)} />, cell: (contact) => <input className="bd-table-checkbox" type="checkbox" aria-label={`Select ${contact.name || contact.phone}`} checked={selectedContactIds.has(contact.id)} onChange={(event) => toggleContactSelection(contact.id, event.currentTarget.checked)} /> },
            { id: "contact", header: "Contact", cell: (contact) => <PersonCell name={contact.name} subtitle={contact.email || "No email"} /> },
            { id: "phone", header: "Phone number", cell: (contact) => contact.phone },
            { id: "tags", header: "Tags", cell: (contact) => contact.tags?.length ? <div className="bd-contact-tag-list">{contact.tags.slice(0, 2).map((tag) => <Badge key={tag} variant="muted" className="bd-contact-tag">{tag}</Badge>)}{contact.tags.length > 2 && <span className="bd-secondary-cell">+{contact.tags.length - 2}</span>}</div> : <span className="bd-secondary-cell">No tags</span> },
            { id: "consent", header: "Marketing consent", cell: (contact) => <StatusBadge status={contact.unsubscribed_at ? "opted out" : contact.opted_in ? "opted in" : "not opted in"} /> },
            { id: "added", header: "Added", cell: (contact) => formatDate(contact.created_at) },
            { id: "actions", header: "Actions", cell: (contact) => <div className="bd-row-actions"><Button size="sm" variant="secondary" onClick={() => openEdit(contact)} aria-label={`Edit ${contact.name}`}><Pencil size={13} /> Edit</Button>{contact.opted_in && !contact.unsubscribed_at && <Button size="sm" variant="ghost" onClick={() => setOptOutContact(contact)} aria-label={`Opt out ${contact.name}`}><UserMinus size={13} /> Opt out</Button>}<Button size="sm" variant="ghost" className="bd-contact-delete-action" onClick={() => setDeleteContact(contact)} aria-label={`Delete ${contact.name}`}><Trash2 size={13} /> Delete</Button></div> },
          ]} />
          <div className="bd-pagination"><span>Page {page} of {totalPages}</span><div><Button size="sm" variant="secondary" disabled={page <= 1 || loading} onClick={() => setPage((current) => Math.max(1, current - 1))}><ChevronLeft size={14} /> Previous</Button><Button size="sm" variant="secondary" disabled={page >= totalPages || loading} onClick={() => setPage((current) => Math.min(totalPages, current + 1))}>Next <ChevronRight size={14} /></Button></div></div>
        </> : <EmptyState title="No contacts found" description={query || filter !== "all" || tagFilter ? "Try another search or filter." : "Add a contact manually or import a CSV. Only contacts with recorded marketing consent can be added to a campaign."} action={!query && filter === "all" && !tagFilter ? <div className="bd-contact-empty-actions"><Button size="sm" onClick={openAddContact}><UserPlus size={13} /> Add contact</Button><Button size="sm" variant="secondary" onClick={openImport}><FileUp size={13} /> Import CSV</Button></div> : <Button size="sm" variant="secondary" onClick={() => { setQuery(""); setFilter("all"); setTagFilter(""); setPage(1); }}>Clear filters</Button>} icon={<Users />} />}
      </section>
      {addModalOpen && <Modal title="Add a contact" description="Save one customer. Indian 10-digit mobile numbers are automatically stored with +91." onClose={() => !adding && setAddModalOpen(false)} footer={<><Button variant="secondary" onClick={() => setAddModalOpen(false)} disabled={adding}>Cancel</Button><Button onClick={() => void addContact()} disabled={adding || !manualPhone.trim()}>{adding ? "Saving…" : <><UserPlus size={14} /> Add contact</>}</Button></>}>
        <label className="bd-field"><span className="bd-field-label">Name <span className="bd-field-hint">(optional)</span></span><input className="bd-input" value={manualName} maxLength={120} onChange={(event) => setManualName(event.currentTarget.value)} placeholder="e.g. Rahul Sharma" autoComplete="name" /></label>
        <label className="bd-field"><span className="bd-field-label">WhatsApp phone number</span><input className="bd-input" type="tel" inputMode="tel" autoComplete="tel" value={manualPhone} onChange={(event) => setManualPhone(event.currentTarget.value)} placeholder="98765 43210" required aria-describedby="bd-manual-phone-hint" /><span className="bd-field-hint" id="bd-manual-phone-hint">India is the default country. We automatically add +91 to 10-digit Indian mobile numbers.</span></label>
        <label className="bd-field"><span className="bd-field-label">Email <span className="bd-field-hint">(optional)</span></span><input className="bd-input" type="email" autoComplete="email" maxLength={254} value={manualEmail} onChange={(event) => setManualEmail(event.currentTarget.value)} placeholder="name@example.com" /></label>
        <label className="bd-field"><span className="bd-field-label">Tags <span className="bd-field-hint">(optional)</span></span><input className="bd-input" value={manualTags} maxLength={500} onChange={(event) => setManualTags(event.currentTarget.value)} placeholder="e.g. UPSC, Foundation, 2027" /><span className="bd-field-hint">Separate tags with commas. You can add up to 20 tags.</span></label>
        <div className="bd-notice"><strong>Marketing consent</strong><br />New contacts are not eligible for campaigns by default. Only confirm consent when you have a valid record of permission.</div>
        <Checkbox isSelected={manualConsentConfirmed} onChange={setManualConsentConfirmed} size="sm">I confirm this person has explicitly agreed to receive WhatsApp marketing messages from ACQ IAS.</Checkbox>
        {manualError && <div className="bd-form-error" role="alert">{manualError}</div>}
      </Modal>}
      {editContact && <Modal title="Edit contact" description="Update contact details and tags. This form cannot grant or restore marketing consent." onClose={() => !savingEdit && setEditContact(null)} footer={<><Button variant="secondary" onClick={() => setEditContact(null)} disabled={savingEdit}>Cancel</Button><Button onClick={() => void saveEdit()} disabled={savingEdit || !editName.trim()}>{savingEdit ? "Saving…" : "Save changes"}</Button></>}>
        <label className="bd-field"><span className="bd-field-label">Name</span><input className="bd-input" value={editName} maxLength={120} onChange={(event) => setEditName(event.currentTarget.value)} /></label>
        <label className="bd-field"><span className="bd-field-label">Phone number</span><input className="bd-input" value={editContact.phone} readOnly /></label>
        <label className="bd-field"><span className="bd-field-label">Email</span><input className="bd-input" type="email" value={editEmail} maxLength={254} onChange={(event) => setEditEmail(event.currentTarget.value)} /></label>
        <label className="bd-field"><span className="bd-field-label">Tags</span><input className="bd-input" value={editTags} maxLength={500} onChange={(event) => setEditTags(event.currentTarget.value)} placeholder="UPSC, Foundation, 2027" /><span className="bd-field-hint">Separate tags with commas.</span></label>
        <div className="bd-notice">Marketing consent: <strong>{editContact.unsubscribed_at ? "Opted out" : editContact.opted_in ? "Opted in" : "Not recorded"}</strong>. Consent status is managed separately to preserve the opt-out record.</div>
        {editError && <div className="bd-form-error" role="alert">{editError}</div>}
      </Modal>}
      {bulkContactAction && <Modal
        title={bulkContactAction === "opt_in" ? "Opt in selected contacts?" : bulkContactAction === "opt_out" ? "Opt out selected contacts?" : "Delete selected contacts?"}
        description={`${formatNumber(selectedCount)} contact(s) are selected. This action applies only to the selected contacts on the current page.`}
        onClose={() => !bulkWorking && setBulkContactAction(null)}
        footer={<><Button variant="secondary" onClick={() => setBulkContactAction(null)} disabled={bulkWorking}>Cancel</Button><Button className={bulkContactAction === "delete" ? "bd-btn-danger" : undefined} onClick={() => void runBulkContactAction()} disabled={bulkWorking || (bulkContactAction === "opt_in" && !bulkConsentConfirmed)}>{bulkWorking ? "Working…" : bulkContactAction === "opt_in" ? "Confirm opt in" : bulkContactAction === "opt_out" ? "Confirm opt out" : "Delete selected"}</Button></>}
      >
        {bulkContactAction === "opt_in" ? <>
          <div className="bd-notice">This records fresh marketing consent for every selected contact, including anyone previously opted out. Do not use this for contacts whose permission is missing or uncertain.</div>
          <Checkbox isSelected={bulkConsentConfirmed} onChange={setBulkConsentConfirmed} size="sm">I confirm that every selected person has explicitly agreed to receive WhatsApp marketing messages, and I have a valid record of that permission.</Checkbox>
        </> : bulkContactAction === "opt_out" ? <div className="bd-notice">All selected contacts will be marked opted out immediately and excluded from future campaign audiences. Their existing inbox and campaign history will remain.</div> : <div className="bd-notice">This permanently deletes the selected contacts. Linked inbox history will be removed, queued sends cancelled and historical campaign records anonymized. A message already submitted to Meta cannot be recalled.</div>}
      </Modal>}
      {deleteContact && <Modal title="Delete this contact permanently?" description="This cannot be undone. The contact will be removed from your contact list and inbox." onClose={() => !deletingContact && setDeleteContact(null)} footer={<><Button variant="secondary" onClick={() => setDeleteContact(null)} disabled={deletingContact}>Cancel</Button><Button className="bd-btn-danger" onClick={() => void confirmDeleteContact()} disabled={deletingContact}>{deletingContact ? "Deleting…" : <><Trash2 size={14} /> Delete contact</>}</Button></>}>
        <div className="bd-contact-optout-summary"><PersonCell name={deleteContact.name} subtitle={deleteContact.phone} /><StatusBadge status={deleteContact.unsubscribed_at ? "opted out" : deleteContact.opted_in ? "opted in" : "not opted in"} /></div>
        <div className="bd-notice">Queued messages for this contact will be cancelled. The linked inbox conversation and message history will be removed. Historical campaign delivery records and campaign totals will be retained, but this contact will appear as <strong>Deleted contact</strong> with its phone number anonymized. A message already submitted to Meta cannot be recalled.</div>
      </Modal>}
      {optOutContact && <Modal title="Opt out this contact?" description="This action immediately removes the contact from future campaign audiences. It does not delete their history." onClose={() => !optingOut && setOptOutContact(null)} footer={<><Button variant="secondary" onClick={() => setOptOutContact(null)} disabled={optingOut}>Keep opted in</Button><Button onClick={() => void confirmOptOut()} disabled={optingOut}>{optingOut ? "Updating…" : "Confirm opt out"}</Button></>}>
        <div className="bd-contact-optout-summary"><PersonCell name={optOutContact.name} subtitle={optOutContact.phone} /><StatusBadge status="opted in" /></div>
        <div className="bd-notice">The contact's consent will be set to inactive and the opt-out timestamp recorded. To respect this choice, the app will not automatically re-subscribe this contact later.</div>
      </Modal>}
      {modalOpen && <Modal title="Import contacts" description="Upload a CSV with customer details. Indian 10-digit mobile numbers are automatically stored with +91." onClose={() => setModalOpen(false)} footer={<><Button variant="secondary" onClick={() => setModalOpen(false)}>Cancel</Button><Button onClick={() => void importContacts()} disabled={!rows.length || importing || Boolean(importValidationError)}>{importing ? "Importing…" : `Import ${formatNumber(rows.length)} rows`}</Button></>}>
        <label className="bd-field"><span className="bd-field-label">CSV file</span><input className="bd-input" type="file" accept=".csv,text/csv" onChange={readFile} /></label>
        <div className="bd-import-template-help"><span className="bd-field-hint">Need the right column names?</span><Button size="sm" variant="secondary" onClick={downloadImportTemplate}><Download size={13} /> Download CSV template</Button></div>
        {fileName && <div className="bd-notice"><strong>{fileName}</strong><br />{formatNumber(rows.length)} data rows found. Expected columns: <code>name, phone, email, tags, opted_in</code>. India is assumed for numbers without a country code. Any extra columns are stored as custom fields.</div>}
        {rows.length > 0 && <div className="bd-import-preview"><strong>Preview · first {Math.min(5, rows.length)} rows</strong><div className="bd-table-wrap"><table className="bd-data-table"><thead><tr>{Object.keys(rows[0]).slice(0, 5).map((key) => <th key={key}>{key}</th>)}</tr></thead><tbody>{rows.slice(0, 5).map((row, index) => <tr key={index}>{Object.keys(rows[0]).slice(0, 5).map((key) => <td key={key}>{String(row[key] ?? "") || "—"}</td>)}</tr>)}</tbody></table></div></div>}
        <Checkbox isSelected={consentConfirmed} onChange={setConsentConfirmed} size="sm" className="bd-consent-checkbox">I confirm the contacts being marked as opted in have given permission to receive WhatsApp marketing messages. Rows explicitly marked no/false remain opted out.</Checkbox>
        <div className="bd-field-hint">A row can also be opted in using an <code>opted_in</code>, <code>optin</code> or <code>consent</code> column containing yes/true/1. Do not mark contacts as opted in without valid permission.</div>
        {importSummary && <div className="bd-notice">{importSummary}</div>}
      </Modal>}
      {toast && <Toast message={toast} onClose={() => setToast("")} />}
    </>
  );
}
