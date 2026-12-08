"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { CheckCheck, Eye, Plus, RefreshCw, Search, Send, Users } from "lucide-react";
import { Button } from "@/components/ui/button";
import { DataTable, EmptyState, Modal, PageHeading, PageError, SegmentedTabs, StatCard, StatGrid, StatusBadge, TableSkeleton, Toast, formatDate, formatNumber } from "@/components/ui";
import { useDebouncedValue } from "@/lib/use-debounced-value";
import { Select, SelectItem } from "@/components/ui/select";
import { Input } from "@/components/ui/input";

type Template = { id: string; name: string; language: string; category: string; status: string; components: Array<{ type?: string; format?: string; text?: string }> };
type Campaign = { id: string; name: string; template_name: string; status: string; total_recipients: number; sent_count: number; delivered_count: number; read_count: number; failed_count: number; created_at: string };

function bodyVariableCount(template?: Template) {
  const body = template?.components?.find((component) => component.type === "BODY");
  const vars = body?.text?.match(/\{\{\s*\d+\s*\}\}/g) || [];
  return vars.length ? Math.max(...vars.map((variable) => Number(variable.replace(/[{}\s]/g, "")))) : 0;
}

export function CampaignsScreen() {
  const [campaigns, setCampaigns] = useState<Campaign[]>([]);
  const [templates, setTemplates] = useState<Template[]>([]);
  const [eligible, setEligible] = useState(0);
  const [loading, setLoading] = useState(true);
  const [modalOpen, setModalOpen] = useState(false);
  const [name, setName] = useState("");
  const [templateId, setTemplateId] = useState("");
  const [mapping, setMapping] = useState<string[]>([]);
  const [submitting, setSubmitting] = useState(false);
  const [toast, setToast] = useState("");
  const [loadError, setLoadError] = useState("");
  const [formError, setFormError] = useState("");
  const [query, setQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState("all");
  const debouncedQuery = useDebouncedValue(query, 220);

  const selectedTemplate = templates.find((template) => template.id === templateId);
  const variableCount = bodyVariableCount(selectedTemplate);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [campaignResponse, templateResponse, dashboardResponse] = await Promise.all([
        fetch("/api/campaigns", { cache: "no-store" }),
        fetch("/api/templates", { cache: "no-store" }),
        fetch("/api/dashboard", { cache: "no-store" }),
      ]);
      const [campaignPayload, templatePayload, dashboardPayload] = await Promise.all([campaignResponse.json(), templateResponse.json(), dashboardResponse.json()]);
      if (!campaignResponse.ok) throw new Error(campaignPayload.error || "Could not load campaigns.");
      if (!templateResponse.ok) throw new Error(templatePayload.error || "Could not load templates.");
      if (!dashboardResponse.ok) throw new Error(dashboardPayload.error || "Could not load the eligible campaign audience.");
      setCampaigns(campaignPayload.campaigns || []);
      setTemplates(templatePayload.templates || []);
      setEligible(dashboardPayload.stats?.optedIn || 0);
      setLoadError("");
    } catch (err) { setLoadError(err instanceof Error ? err.message : "Campaign data unavailable."); }
    finally { setLoading(false); }
  }, []);
  useEffect(() => { void load(); }, [load]);

  function handleTemplateChange(nextTemplateId: string) {
    setTemplateId(nextTemplateId);
    const nextTemplate = templates.find((template) => template.id === nextTemplateId);
    const count = bodyVariableCount(nextTemplate);
    setMapping((current) => Array.from({ length: count }, (_, index) => current[index] || (index === 0 ? "name" : `custom_fields.field${index + 1}`)));
  }

  const filteredCampaigns = useMemo(() => campaigns.filter((campaign) => {
    const matchesQuery = `${campaign.name} ${campaign.template_name}`.toLowerCase().includes(debouncedQuery.toLowerCase());
    const matchesStatus = statusFilter === "all" || campaign.status.toLowerCase() === statusFilter;
    return matchesQuery && matchesStatus;
  }), [campaigns, debouncedQuery, statusFilter]);

  const summary = useMemo(() => campaigns.reduce((acc, campaign) => ({ sent: acc.sent + campaign.sent_count, delivered: acc.delivered + campaign.delivered_count, read: acc.read + campaign.read_count, failed: acc.failed + campaign.failed_count }), { sent: 0, delivered: 0, read: 0, failed: 0 }), [campaigns]);

  async function createCampaign() {
    if (!name.trim() || name.trim().length > 80 || !templateId || (selectedTemplate && mapping.length !== variableCount) || mapping.some((value) => !value.trim())) {
      setFormError("Complete the campaign name, approved template and every template variable before continuing.");
      return;
    }
    if (eligible === 0) { setFormError("There are no opted-in contacts available for this campaign."); return; }
    setSubmitting(true);
    setFormError("");
    try {
      const response = await fetch("/api/campaigns", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name, templateId, variableMapping: mapping }) });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error || "Could not create campaign.");
      setToast(`${payload.queued} recipients added to the campaign queue`);
      setModalOpen(false);
      setName(""); setTemplateId(""); setMapping([]);
      await load();
    } catch (err) { setFormError(err instanceof Error ? err.message : "Campaign could not be created."); }
    finally { setSubmitting(false); }
  }

  function openCreate() {
    setFormError(""); setName(""); setTemplateId(""); setMapping([]); setModalOpen(true);
  }

  return (
    <>
      <PageHeading title="Campaigns" subtitle="Create a broadcast using an approved WhatsApp template." action={<Button onClick={openCreate}><Plus size={15} /> New campaign</Button>} />
      {loadError && <PageError message={loadError} onRetry={() => void load()} />}
      <StatGrid>
        <StatCard loading={loading} icon={<Users />} label="Eligible audience" value={formatNumber(eligible)} foot="Contacts with active marketing consent" />
        <StatCard loading={loading} icon={<Send />} label="Messages sent" value={formatNumber(summary.sent)} foot="Across all campaigns" />
        <StatCard loading={loading} icon={<CheckCheck />} label="Delivered" value={formatNumber(summary.delivered)} foot="Confirmed by WhatsApp" />
        <StatCard loading={loading} icon={<Eye />} label="Read" value={formatNumber(summary.read)} foot="Read receipts received" />
      </StatGrid>
      <section className="bd-card">
        <div className="bd-card-header"><div><div className="bd-card-title">All campaigns</div><div className="bd-card-desc">Monitor queued messages and campaign performance</div></div><Button variant="secondary" size="sm" onClick={() => void load()} disabled={loading}><RefreshCw size={13} /> Refresh</Button></div>
        <div className="bd-campaign-toolbar"><div className="bd-search-box"><Search /><input aria-label="Search campaigns" placeholder="Search campaign or template" value={query} onChange={(event) => setQuery(event.target.value)} /></div><SegmentedTabs ariaLabel="Filter campaigns by status" value={statusFilter} onChange={setStatusFilter} options={[{ id: "all", label: "All" }, { id: "queued", label: "Queued" }, { id: "running", label: "Running" }, { id: "completed", label: "Completed" }, { id: "failed", label: "Failed" }, { id: "cancelled", label: "Cancelled" }]} /><span className="bd-campaign-result-count">{filteredCampaigns.length} of {campaigns.length}</span></div>
        {loading ? <TableSkeleton columns={8} rows={5} /> : filteredCampaigns.length ? <DataTable ariaLabel="Campaigns table" rows={filteredCampaigns} getRowId={(campaign) => campaign.id} columns={[
          { id: "campaign", header: "Campaign", cell: (campaign) => <div className="bd-primary-cell">{campaign.name}</div> },
          { id: "template", header: "Template", cell: (campaign) => campaign.template_name },
          { id: "status", header: "Status", cell: (campaign) => <StatusBadge status={campaign.status} /> },
          { id: "recipients", header: "Recipients", cell: (campaign) => formatNumber(campaign.total_recipients) },
          { id: "delivered", header: "Delivered", cell: (campaign) => formatNumber(campaign.delivered_count) },
          { id: "read", header: "Read", cell: (campaign) => formatNumber(campaign.read_count) },
          { id: "failed", header: "Failed", cell: (campaign) => formatNumber(campaign.failed_count) },
          { id: "created", header: "Created", cell: (campaign) => formatDate(campaign.created_at) },
        ]} /> : <EmptyState title={campaigns.length ? "No matching campaigns" : "Nothing has been sent yet"} description={campaigns.length ? "Try another search or status filter." : "Sync your approved WhatsApp templates and create your first campaign. Campaigns only include contacts with recorded marketing consent."} action={campaigns.length ? <Button variant="secondary" size="sm" onClick={() => { setQuery(""); setStatusFilter("all"); }}>Clear filters</Button> : <Button size="sm" onClick={openCreate}><Plus size={13} /> Create campaign</Button>} icon={<Send />} />}
      </section>
      <div className="bd-notice" style={{ marginTop: 14 }}><strong>Sending:</strong> Campaigns stay queued until the background sender is available. Only contacts with recorded marketing consent are included.</div>
      {modalOpen && <Modal title="Create campaign" description="A campaign sends one approved template to all eligible contacts. It starts as soon as the worker is running." onClose={() => setModalOpen(false)} footer={<><Button variant="secondary" onClick={() => setModalOpen(false)}>Cancel</Button><Button onClick={() => void createCampaign()} disabled={submitting || !name.trim() || name.trim().length > 80 || !templateId || eligible === 0 || mapping.some((value) => !value.trim())}>{submitting ? "Queuing…" : <><Send size={14} /> Queue campaign</>}</Button></>}>
        <label className="bd-field"><span className="bd-field-label">Campaign name</span><Input className="bd-w-full" value={name} maxLength={80} onChange={setName} placeholder="December product update" isInvalid={name.trim().length > 80} /><span className="bd-field-hint">{name.length}/80 characters</span></label>
        <label className="bd-field"><span className="bd-field-label">Approved message template</span><Select aria-label="Approved message template" selectedKey={templateId || null} onSelectionChange={(key) => handleTemplateChange(key == null ? "" : String(key))} placeholder="Choose an approved template" className="bd-w-full" triggerClassName="bd-w-full" >{templates.filter((template) => template.status === "APPROVED").map((template) => <SelectItem id={template.id} textValue={`${template.name} ${template.language} ${template.category}`} key={template.id}>{template.name} · {template.language} · {template.category}</SelectItem>)}</Select><span className="bd-field-hint">Only templates approved by Meta can be used to start a business-initiated conversation.</span></label>
        {selectedTemplate && variableCount > 0 && <div className="bd-field"><span className="bd-field-label">Template variable mapping</span><span className="bd-field-hint">Map each template placeholder to a contact field. Use <code>name</code>, <code>phone</code>, <code>email</code>, or <code>custom_fields.city</code> for extra CSV columns.</span>{mapping.map((value, index) => <label className="bd-field" key={index}><span className="bd-field-hint">Placeholder {`{{${index + 1}}}`}</span><Input className="bd-w-full" value={value} onChange={(nextValue) => setMapping((current) => current.map((item, itemIndex) => itemIndex === index ? nextValue : item))} placeholder={index === 0 ? "name" : "custom_fields.city"} /></label>)}</div>}
        {selectedTemplate && <div className="bd-notice"><strong>Audience:</strong> {formatNumber(eligible)} contacts with marketing consent. Contacts that have opted out or lack a recorded opt-in are excluded.</div>}
        {!templates.some((template) => template.status === "APPROVED") && <div className="bd-notice">No approved templates found. <Link href="/templates" style={{ color: "var(--bd-blue)", fontWeight: 650 }}>Sync templates</Link> from Meta first.</div>}
        {formError && <div className="bd-form-error" role="alert">{formError}</div>}
      </Modal>}
      {toast && <Toast message={toast} onClose={() => setToast("")} />}
    </>
  );
}
