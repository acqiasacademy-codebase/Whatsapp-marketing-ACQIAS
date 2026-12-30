"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { CalendarClock, MessageCircle, Plus, RefreshCw, Search, UserPlus, Users } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectItem } from "@/components/ui/select";
import { EmptyState, Modal, PageError, PageHeading, StatusBadge, Toast, formatDate, formatNumber } from "@/components/ui";
import { useDebouncedValue } from "@/lib/use-debounced-value";

type Contact = { id: string; name: string; phone: string; email: string | null; tags?: string[]; opted_in?: boolean; unsubscribed_at?: string | null };
type Lead = {
  id: string; contact_id: string; conversation_id: string | null; stage: string; source: string;
  follow_up_at: string | null; last_contacted_at: string | null; last_campaign_reply_at: string | null;
  campaign_reply_count: number; created_at: string; updated_at: string; contact: Contact;
};
type Note = { id: string; note: string; author_id: string | null; created_at: string; conversation_id: string | null };
type CampaignReply = { id: string; campaign_id: string; replied_at: string; campaign?: { name?: string } | null };
const stages = [
  { id: "new", label: "New" },
  { id: "contacted", label: "Contacted" },
  { id: "follow_up", label: "Follow up" },
  { id: "proposal", label: "Proposal" },
  { id: "won", label: "Won" },
  { id: "lost", label: "Lost" },
];

function dateInputValue(value: string | null) {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  const local = new Date(date.getTime() - date.getTimezoneOffset() * 60000);
  return local.toISOString().slice(0, 16);
}

export function LeadsScreen() {
  const [leads, setLeads] = useState<Lead[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [query, setQuery] = useState("");
  const [stageFilter, setStageFilter] = useState("all");
  const [selected, setSelected] = useState<Lead | null>(null);
  const [notes, setNotes] = useState<Note[]>([]);
  const [replies, setReplies] = useState<CampaignReply[]>([]);
  const [detailLoading, setDetailLoading] = useState(false);
  const [noteText, setNoteText] = useState("");
  const [savingNote, setSavingNote] = useState(false);
  const [savingLead, setSavingLead] = useState(false);
  const [stage, setStage] = useState("new");
  const [followUpAt, setFollowUpAt] = useState("");
  const [addOpen, setAddOpen] = useState(false);
  const [contacts, setContacts] = useState<Contact[]>([]);
  const [contactId, setContactId] = useState("");
  const [adding, setAdding] = useState(false);
  const [toast, setToast] = useState("");
  const debouncedQuery = useDebouncedValue(query, 250);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams({ page: "1", pageSize: "100", q: debouncedQuery });
      const response = await fetch(`/api/leads?${params}`, { cache: "no-store" });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error || "Could not load leads.");
      setLeads(payload.leads || []);
      setLoadError("");
    } catch (error) {
      setLoadError(error instanceof Error ? error.message : "Leads are unavailable.");
    } finally { setLoading(false); }
  }, [debouncedQuery]);
  useEffect(() => { void load(); }, [load]);

  const visibleLeads = useMemo(() => stageFilter === "all" ? leads : leads.filter((lead) => lead.stage === stageFilter), [leads, stageFilter]);
  const dueCount = useMemo(() => leads.filter((lead) => lead.follow_up_at && new Date(lead.follow_up_at).getTime() <= Date.now() + 86400000).length, [leads]);
  const wonCount = leads.filter((lead) => lead.stage === "won").length;
  const totalReplies = leads.reduce((sum, lead) => sum + lead.campaign_reply_count, 0);

  async function openLead(lead: Lead) {
    setSelected(lead); setStage(lead.stage); setFollowUpAt(dateInputValue(lead.follow_up_at)); setNoteText("");
    setDetailLoading(true);
    try {
      const response = await fetch(`/api/leads/${lead.id}`, { cache: "no-store" });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error || "Could not load lead details.");
      setSelected(payload.lead); setStage(payload.lead.stage); setFollowUpAt(dateInputValue(payload.lead.follow_up_at));
      setNotes(payload.notes || []); setReplies(payload.campaignReplies || []);
    } catch (error) { setToast(error instanceof Error ? error.message : "Lead details unavailable."); }
    finally { setDetailLoading(false); }
  }

  async function saveLead() {
    if (!selected) return;
    setSavingLead(true);
    try {
      const response = await fetch(`/api/leads/${selected.id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ stage, followUpAt: followUpAt ? new Date(followUpAt).toISOString() : null }) });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error || "Could not update lead.");
      setToast("Lead updated.");
      await load();
      setSelected((current) => current ? { ...current, stage, follow_up_at: followUpAt ? new Date(followUpAt).toISOString() : null } : current);
    } catch (error) { setToast(error instanceof Error ? error.message : "Lead update failed."); }
    finally { setSavingLead(false); }
  }

  async function saveNote() {
    if (!selected || !noteText.trim()) return;
    setSavingNote(true);
    try {
      const response = await fetch(`/api/leads/${selected.id}/notes`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ note: noteText }) });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error || "Could not save note.");
      setNotes((current) => [payload.note, ...current]); setNoteText("");
      setToast("Internal note saved.");
    } catch (error) { setToast(error instanceof Error ? error.message : "Note could not be saved."); }
    finally { setSavingNote(false); }
  }

  async function openAddLead() {
    setContactId(""); setAddOpen(true);
    try {
      const response = await fetch("/api/contacts?page=1&pageSize=100&status=all", { cache: "no-store" });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error || "Could not load contacts.");
      setContacts(payload.contacts || []);
    } catch (error) { setToast(error instanceof Error ? error.message : "Could not load contacts."); }
  }

  async function addLead() {
    if (!contactId) return;
    setAdding(true);
    try {
      const response = await fetch("/api/leads", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ contactId }) });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error || "Could not add lead.");
      setAddOpen(false); setToast(payload.message || "Lead added."); await load();
    } catch (error) { setToast(error instanceof Error ? error.message : "Lead could not be added."); }
    finally { setAdding(false); }
  }

  return <div className="bd-leads-page">
    <PageHeading title="Leads" subtitle="Track customers from first WhatsApp conversation to a won or lost opportunity." action={<div className="bd-leads-heading-actions"><Button variant="secondary" onClick={() => void load()} disabled={loading}><RefreshCw size={13} /> Refresh</Button><Button onClick={() => void openAddLead()}><UserPlus size={14} /> Add lead</Button></div>} />
    {loadError && <PageError message={loadError} onRetry={() => void load()} />}
    <section className="bd-card">
      <div className="bd-card-header bd-lead-toolbar">
        <div className="bd-search-box"><Search /><input aria-label="Search leads" placeholder="Search name, phone or email" value={query} onChange={(event) => setQuery(event.currentTarget.value)} /></div>
        <select aria-label="Filter leads by stage" className="bd-select" value={stageFilter} onChange={(event) => setStageFilter(event.currentTarget.value)}><option value="all">All stages</option>{stages.map((item) => <option value={item.id} key={item.id}>{item.label}</option>)}</select>
      </div>
      {loading ? <div className="bd-lead-loading">Loading pipeline…</div> : !leads.length ? <EmptyState title="No leads yet" description="New WhatsApp conversations will appear here automatically. You can also add a lead from an existing contact." icon={<Users />} action={<Button size="sm" onClick={() => void openAddLead()}><Plus size={13} /> Add lead</Button>} /> : (
        <div className="bd-lead-board">
          {stages.map((column) => {
            const items = visibleLeads.filter((lead) => lead.stage === column.id);
            return <section className="bd-lead-column" data-stage={column.id} key={column.id}>
              <header><div><strong>{column.label}</strong><span>{items.length}</span></div></header>
              {items.length ? items.map((lead) => <button type="button" className="bd-lead-card" data-stage={column.id} key={lead.id} onClick={() => void openLead(lead)}>
                <strong>{lead.contact?.name || "Unknown contact"}</strong>
                <span>{lead.contact?.phone}</span>
                <div className="bd-lead-card-meta"><span>{lead.source === "whatsapp" ? <><MessageCircle size={12} /> WhatsApp</> : "Manual"}</span>{lead.campaign_reply_count > 0 && <span>{lead.campaign_reply_count} repl{lead.campaign_reply_count === 1 ? "y" : "ies"}</span>}</div>
                {lead.follow_up_at && <small className="bd-lead-followup"><CalendarClock size={12} /> {formatDate(lead.follow_up_at)}</small>}
              </button>) : <div className="bd-lead-column-empty">No leads</div>}
            </section>;
          })}
        </div>
      )}
    </section>

    {selected && <Modal className="bd-modal-wide" title={selected.contact?.name || "Lead details"} description={`${selected.contact?.phone || ""} · Added ${formatDate(selected.created_at)} · Source: ${selected.source}`} onClose={() => setSelected(null)} footer={<><Button variant="secondary" onClick={() => setSelected(null)}>Close</Button><Button onClick={() => void saveLead()} disabled={savingLead}>{savingLead ? "Saving…" : "Save lead"}</Button></>}>
      {detailLoading ? <div className="bd-lead-loading">Loading lead details…</div> : <div className="bd-lead-detail-grid">
        <div>
          <div className="bd-card-title">Pipeline details</div>
          <label className="bd-field"><span className="bd-field-label">Lead stage</span><Select selectedKey={stage} onSelectionChange={(value) => setStage(value || "new")} className="bd-w-full"><>{stages.map((item) => <SelectItem id={item.id} key={item.id}>{item.label}</SelectItem>)}</></Select></label>
          <label className="bd-field"><span className="bd-field-label">Follow-up date and time</span><Input className="bd-w-full" type="datetime-local" value={followUpAt} onChange={setFollowUpAt} /></label>
          <div className="bd-notice">Campaign replies are attributed when an inbound WhatsApp message arrives within 7 days of a delivered campaign message to this contact. This is an attribution window, not proof that the campaign caused the reply.</div>
          <div className="bd-card-title" style={{ marginTop: 18 }}>Campaign replies</div>
          {replies.length ? <div className="bd-lead-activity-list">{replies.map((reply) => <div key={reply.id}><strong>{reply.campaign?.name || "WhatsApp campaign"}</strong><span>{formatDate(reply.replied_at)}</span></div>)}</div> : <p className="bd-field-hint">No campaign replies have been attributed to this lead yet.</p>}
        </div>
        <div>
          <div className="bd-card-title">Internal notes</div>
          <textarea className="bd-input bd-lead-note-input" rows={4} maxLength={5000} value={noteText} onChange={(event) => setNoteText(event.currentTarget.value)} placeholder="Add context, call summary or next action…" />
          <div className="bd-lead-note-actions"><span>{noteText.length}/5000</span><Button size="sm" onClick={() => void saveNote()} disabled={!noteText.trim() || savingNote}>{savingNote ? "Saving…" : "Add note"}</Button></div>
          <div className="bd-lead-activity-list">{notes.map((note) => <article key={note.id}><p>{note.note}</p><span>{formatDate(note.created_at)}</span></article>)}{!notes.length && <p className="bd-field-hint">No internal notes yet.</p>}</div>
        </div>
      </div>}
    </Modal>}

    {addOpen && <Modal title="Add a lead" description="Choose a contact from your master contact list. New WhatsApp conversations are added to this pipeline automatically." onClose={() => !adding && setAddOpen(false)} footer={<><Button variant="secondary" onClick={() => setAddOpen(false)} disabled={adding}>Cancel</Button><Button onClick={() => void addLead()} disabled={adding || !contactId}>{adding ? "Adding…" : "Add to pipeline"}</Button></>}>
      <label className="bd-field"><span className="bd-field-label">Contact</span><Select selectedKey={contactId || null} onSelectionChange={(value) => setContactId(value || "")} placeholder="Choose a contact" className="bd-w-full"><>{contacts.map((contact) => <SelectItem id={contact.id} key={contact.id}>{contact.name} · {contact.phone}</SelectItem>)}</></Select></label>
      <div className="bd-field-hint">The contact remains in the master Contacts list. Leads add pipeline stage, notes and follow-up tracking on top of that record.</div>
    </Modal>}
    {toast && <Toast message={toast} onClose={() => setToast("")} />}
  </div>;
}
