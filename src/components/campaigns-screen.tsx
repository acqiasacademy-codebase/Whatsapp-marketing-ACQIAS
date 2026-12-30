"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import Papa from "papaparse";
import { CheckCheck, ChevronLeft, ChevronRight, Eye, FileText, PauseCircle, Plus, RefreshCw, Search, Send, Users, Upload, X, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Select, SelectItem } from "@/components/ui/select";
import { DataTable, EmptyState, Modal, PageHeading, PageError, SegmentedTabs, StatCard, StatGrid, StatusBadge, TableSkeleton, Toast, formatDate, formatNumber } from "@/components/ui";
import { useDebouncedValue } from "@/lib/use-debounced-value";
import { MetaTemplatePreview } from "@/components/meta-template-preview";
import { createClient as createSupabaseBrowserClient } from "@/lib/supabase/client";

type TemplateComponent = { type?: string; format?: string; text?: string; buttons?: Array<{ type?: string; text?: string; url?: string; phone_number?: string }> };
type DynamicUrlButton = { buttonIndex: number; text: string; placeholder: string };

function dynamicUrlButtons(components: TemplateComponent[] = []): DynamicUrlButton[] {
  const buttons = components.find((component) => component.type === "BUTTONS")?.buttons || [];
  return buttons.flatMap((button, buttonIndex) => {
    if (String(button.type || "").toUpperCase() !== "URL" || !button.url) return [];
    const match = button.url.match(/\{\{\s*\d+\s*\}\}/);
    return match ? [{ buttonIndex, text: button.text || `CTA button ${buttonIndex + 1}`, placeholder: match[0] }] : [];
  });
}
type Template = { id: string; name: string; language: string; category: string; status: string; components: TemplateComponent[] };
type Campaign = { id: string; name: string; status: string; total_recipients: number; sent_count: number; delivered_count: number; read_count: number; failed_count: number; unknown_count: number; created_at: string; started_at?: string | null; completed_at?: string | null; template_name: string; template_language?: string; audience?: { type?: string; tag?: string; mode?: string; filename?: string } };
type ContactSample = { id?: string; name: string; phone: string; email?: string | null; custom_fields?: Record<string, unknown> };
type AudiencePreviewRow = { rowNumber: number; phone: string; name: string; email: string | null; tags: string[]; customFields: Record<string, unknown>; matchType: "existing" | "new"; contactId: string | null; consent: string; eligible: boolean; reason: string | null };
type Recipient = { id: string; contact_id: string | null; phone: string; name: string; status: string; attempt_count: number; error_message: string | null; queued_at: string; sent_at: string | null; delivered_at: string | null; read_at: string | null; wamid: string | null };
const RECIPIENT_PAGE_SIZE = 50;
const CAMPAIGN_PAGE_SIZE = 50;

function bodyVariableCount(components: TemplateComponent[] = []) {
  const body = components.find((component) => component.type === "BODY")?.text || "";
  const indexes = (body.match(/\{\{\s*\d+\s*\}\}/g) || []).map((match) => Number(match.replace(/[{}\s]/g, "")));
  return indexes.length ? Math.max(...indexes) : 0;
}

function contactField(contact: ContactSample | null, key: string) {
  if (!contact) return "";
  if (key === "name" || key === "phone" || key === "email") return String(contact[key] || "");
  if (key.startsWith("custom_fields.")) return String(contact.custom_fields?.[key.slice("custom_fields.".length)] ?? "");
  return "";
}

function templatePreview(template: Template | undefined, mapping: string[], sample: ContactSample | null) {
  if (!template) return "Choose a template to preview the message.";
  const body = template.components?.find((component) => component.type === "BODY")?.text || "(This template has no body text.)";
  return body.replace(/\{\{\s*(\d+)\s*\}\}/g, (_match, index: string) => contactField(sample, mapping[Number(index) - 1] || "name") || `[{{${index}}}]`);
}

export function CampaignsScreen() {
  const [campaigns, setCampaigns] = useState<Campaign[]>([]);
  const [templates, setTemplates] = useState<Template[]>([]);
  const [eligible, setEligible] = useState(0);
  const [tags, setTags] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [query, setQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState("all");
  const [campaignPage, setCampaignPage] = useState(1);
  const [campaignTotal, setCampaignTotal] = useState(0);
  const [campaignTotalPages, setCampaignTotalPages] = useState(1);
  const [modalOpen, setModalOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [name, setName] = useState("");
  const [templateId, setTemplateId] = useState("");
  const [mapping, setMapping] = useState<string[]>([]);
  const [buttonMapping, setButtonMapping] = useState<Array<{ buttonIndex: number; field: string }>>([]);
  const [headerMediaFile, setHeaderMediaFile] = useState<File | null>(null);
  const [headerMediaPath, setHeaderMediaPath] = useState("");
  const [headerMediaPreviewUrl, setHeaderMediaPreviewUrl] = useState("");
  const [mediaUploading, setMediaUploading] = useState(false);
  const [mediaUploadProgress, setMediaUploadProgress] = useState(0);
  const [audienceTag, setAudienceTag] = useState("");
  const [audienceCount, setAudienceCount] = useState(0);
  const [audienceSample, setAudienceSample] = useState<ContactSample | null>(null);
  const [audienceLoading, setAudienceLoading] = useState(false);
  const [audienceCsvRows, setAudienceCsvRows] = useState<Record<string, unknown>[]>([]);
  const [audienceFileName, setAudienceFileName] = useState("");
  const [audiencePreviewRows, setAudiencePreviewRows] = useState<AudiencePreviewRow[]>([]);
  const [audiencePreviewSummary, setAudiencePreviewSummary] = useState<{ total: number; existing: number; new: number; eligible: number; ineligible: number; invalid: number; duplicates: number } | null>(null);
  const [audienceInvalidRows, setAudienceInvalidRows] = useState<Array<{ row: number; reason: string }>>([]);
  const [audienceMode, setAudienceMode] = useState<"all" | "existing" | "new">("all");
  const [selectedAudiencePhones, setSelectedAudiencePhones] = useState<string[]>([]);
  const [newContactsConsentConfirmed, setNewContactsConsentConfirmed] = useState(false);
  const [largeAudienceConfirmed, setLargeAudienceConfirmed] = useState(false);
  const [formError, setFormError] = useState("");
  const [loadError, setLoadError] = useState("");
  const [toast, setToast] = useState("");
  const [selectedCampaign, setSelectedCampaign] = useState<Campaign | null>(null);
  const [recipients, setRecipients] = useState<Recipient[]>([]);
  const [recipientTotal, setRecipientTotal] = useState(0);
  const [recipientPage, setRecipientPage] = useState(1);
  const [recipientPages, setRecipientPages] = useState(1);
  const [queueCounts, setQueueCounts] = useState({ queued: 0, processing: 0, cancelled: 0 });
  const [recipientStatus, setRecipientStatus] = useState("all");
  const [detailsLoading, setDetailsLoading] = useState(false);
  const [retrying, setRetrying] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [deletingCampaign, setDeletingCampaign] = useState(false);
  const [exportingRecipients, setExportingRecipients] = useState(false);
  const debouncedQuery = useDebouncedValue(query, 220);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const campaignParams = new URLSearchParams({ page: String(campaignPage), pageSize: String(CAMPAIGN_PAGE_SIZE), q: debouncedQuery, status: statusFilter });
      const [campaignResponse, templateResponse, audienceResponse, tagsResponse] = await Promise.all([
        fetch(`/api/campaigns?${campaignParams.toString()}`, { cache: "no-store" }),
        fetch("/api/templates", { cache: "no-store" }),
        fetch("/api/campaigns/audience", { cache: "no-store" }),
        fetch("/api/contacts/tags", { cache: "no-store" }),
      ]);
      const [campaignPayload, templatePayload, audiencePayload, tagsPayload] = await Promise.all([campaignResponse.json(), templateResponse.json(), audienceResponse.json(), tagsResponse.json()]);
      if (!campaignResponse.ok) throw new Error(campaignPayload.error || "Could not load campaigns.");
      if (!templateResponse.ok) throw new Error(templatePayload.error || "Could not load templates.");
      if (!audienceResponse.ok) throw new Error(audiencePayload.error || "Could not load the eligible campaign audience.");
      setCampaigns(campaignPayload.campaigns || []);
      setCampaignTotal(Number(campaignPayload.total || 0));
      setCampaignTotalPages(Number(campaignPayload.totalPages || 1));
      setTemplates(templatePayload.templates || []);
      setEligible(Number(audiencePayload.count || 0));
      setTags(tagsResponse.ok ? tagsPayload.tags || [] : []);
      setLoadError("");
    } catch (err) { setLoadError(err instanceof Error ? err.message : "Campaign data unavailable."); }
    finally { setLoading(false); }
  }, [campaignPage, debouncedQuery, statusFilter]);
  useEffect(() => { void load(); }, [load]);

  const selectedTemplate = useMemo(() => templates.find((template) => template.id === templateId), [templates, templateId]);
  const variableCount = useMemo(() => bodyVariableCount(selectedTemplate?.components || []), [selectedTemplate]);
  const dynamicButtons = useMemo(() => dynamicUrlButtons(selectedTemplate?.components || []), [selectedTemplate]);
  const selectedUploadRows = useMemo(() => audiencePreviewRows.filter((row) => row.eligible && selectedAudiencePhones.includes(row.phone)), [audiencePreviewRows, selectedAudiencePhones]);
  const effectiveAudienceCount = audienceCsvRows.length ? selectedUploadRows.length : audienceCount;
  const effectiveAudienceSample = audienceCsvRows.length
    ? (selectedUploadRows[0] ? { id: selectedUploadRows[0].contactId || undefined, name: selectedUploadRows[0].name, phone: selectedUploadRows[0].phone, email: selectedUploadRows[0].email, custom_fields: selectedUploadRows[0].customFields } : null)
    : audienceSample;
  const preview = useMemo(() => templatePreview(selectedTemplate, mapping, effectiveAudienceSample), [selectedTemplate, mapping, effectiveAudienceSample]);
  const mediaHeaderFormat = selectedTemplate?.components?.find((component) => component.type === "HEADER" && ["IMAGE", "VIDEO", "DOCUMENT"].includes(component.format || ""))?.format?.toUpperCase() || "";

  useEffect(() => {
    if (!headerMediaFile) {
      setHeaderMediaPreviewUrl("");
      return;
    }
    const previewUrl = URL.createObjectURL(headerMediaFile);
    setHeaderMediaPreviewUrl(previewUrl);
    return () => URL.revokeObjectURL(previewUrl);
  }, [headerMediaFile]);

  useEffect(() => {
    if (!modalOpen) return;
    let active = true;
    setAudienceLoading(true);
    const params = new URLSearchParams(); if (audienceTag) params.set("tag", audienceTag);
    fetch(`/api/campaigns/audience?${params.toString()}`, { cache: "no-store" })
      .then(async (response) => { const payload = await response.json(); if (!response.ok) throw new Error(payload.error || "Audience preview unavailable."); return payload; })
      .then((payload) => { if (active) { setAudienceCount(payload.count || 0); setAudienceSample(payload.sample?.[0] || null); setLargeAudienceConfirmed(false); } })
      .catch((err) => { if (active) setFormError(err instanceof Error ? err.message : "Audience preview unavailable."); })
      .finally(() => { if (active) setAudienceLoading(false); });
    return () => { active = false; };
  }, [modalOpen, audienceTag]);

  const filteredCampaigns = campaigns;
  const summary = useMemo(() => campaigns.reduce((acc, campaign) => ({ sent: acc.sent + campaign.sent_count, delivered: acc.delivered + campaign.delivered_count, read: acc.read + campaign.read_count, failed: acc.failed + campaign.failed_count }), { sent: 0, delivered: 0, read: 0, failed: 0 }), [campaigns]);

  function handleAudienceCsvFile(file: File | null) {
    setFormError("");
    setAudiencePreviewRows([]);
    setAudiencePreviewSummary(null);
    setAudienceInvalidRows([]);
    setSelectedAudiencePhones([]);
    setAudienceCsvRows([]);
    setAudienceFileName(file?.name || "");
    if (!file) return;
    if (!/\.csv$/i.test(file.name)) { setFormError("Upload a CSV file for campaign audience matching."); return; }
    Papa.parse<Record<string, unknown>>(file, {
      header: true,
      skipEmptyLines: "greedy",
      transformHeader: (header) => header.trim(),
      complete: (result) => {
        const rows = result.data.filter((row) => row && Object.keys(row).length > 0);
        const fields = (result.meta.fields || []).map((field) => field.toLowerCase());
        if (result.errors.length) { setFormError("The CSV could not be read cleanly. Fix the file and upload it again."); return; }
        if (!fields.some((field) => ["phone", "phone_number", "mobile", "whatsapp_number"].includes(field))) {
          setFormError("Your CSV needs a phone, phone_number, mobile or whatsapp_number column."); return;
        }
        if (!rows.length || rows.length > 10000) { setFormError("Upload a CSV with 1 to 10,000 contact rows."); return; }
        setAudienceCsvRows(rows);
      },
      error: () => setFormError("The CSV file could not be read. Please try another file."),
    });
  }

  async function analyzeAudienceCsv() {
    if (!audienceCsvRows.length) return;
    setAudienceLoading(true); setFormError("");
    try {
      const response = await fetch("/api/campaigns/audience-preview", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ rows: audienceCsvRows, newContactsConsentConfirmed }),
      });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error || "Could not match uploaded contacts.");
      const rows = (payload.rows || []) as AudiencePreviewRow[];
      setAudiencePreviewRows(rows);
      setAudiencePreviewSummary(payload.summary || null);
      setAudienceInvalidRows(payload.invalid || []);
      setAudienceMode("all");
      setSelectedAudiencePhones(rows.filter((row) => row.eligible).map((row) => row.phone));
      setLargeAudienceConfirmed(false);
    } catch (error) { setFormError(error instanceof Error ? error.message : "Could not analyze the uploaded audience."); }
    finally { setAudienceLoading(false); }
  }

  function changeAudienceMode(mode: "all" | "existing" | "new") {
    setAudienceMode(mode);
    setSelectedAudiencePhones(audiencePreviewRows.filter((row) => row.eligible && (mode === "all" || row.matchType === mode)).map((row) => row.phone));
    setLargeAudienceConfirmed(false);
  }

  function toggleAudiencePhone(phone: string, checked: boolean) {
    setSelectedAudiencePhones((current) => checked ? Array.from(new Set([...current, phone])) : current.filter((value) => value !== phone));
    setLargeAudienceConfirmed(false);
  }

  function handleTemplateChange(nextTemplateId: string) {
    setTemplateId(nextTemplateId);
    setHeaderMediaFile(null);
    setHeaderMediaPath("");
    const nextTemplate = templates.find((template) => template.id === nextTemplateId);
    const count = bodyVariableCount(nextTemplate?.components || []);
    setMapping(Array.from({ length: count }, (_, index) => index === 0 ? "name" : `custom_fields.field${index + 1}`));
    setButtonMapping(dynamicUrlButtons(nextTemplate?.components || []).map((button) => ({ buttonIndex: button.buttonIndex, field: `custom_fields.cta_url_${button.buttonIndex + 1}` })));
  }

  function handleHeaderMediaChange(file: File | null) {
    setFormError("");
    setHeaderMediaPath("");
    setMediaUploadProgress(0);
    if (!file) {
      setHeaderMediaFile(null);
      return;
    }
    const format = mediaHeaderFormat;
    const acceptedTypes = format === "IMAGE" ? ["image/jpeg", "image/png"]
      : format === "VIDEO" ? ["video/mp4"]
        : format === "DOCUMENT" ? ["application/pdf"] : [];
    const maximumBytes = format === "IMAGE" ? 5 * 1024 * 1024
      : format === "VIDEO" ? 16 * 1024 * 1024
        : format === "DOCUMENT" ? 100 * 1024 * 1024 : 0;
    if (!acceptedTypes.includes(file.type)) {
      setFormError(format === "IMAGE" ? "Choose a JPG or PNG image." : format === "VIDEO" ? "Choose an MP4 video." : "Choose a PDF document.");
      return;
    }
    if (file.size <= 0 || file.size > maximumBytes) {
      setFormError(`This file is larger than the ${Math.round(maximumBytes / (1024 * 1024))} MB limit for this template header.`);
      return;
    }
    setHeaderMediaFile(file);
  }

  async function uploadHeaderMedia(file: File, format: string) {
    const ticketResponse = await fetch("/api/campaign-media/upload-url", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ format, mimeType: file.type, size: file.size }),
    });
    const ticketPayload = await ticketResponse.json();
    if (!ticketResponse.ok) throw new Error(ticketPayload.error || "Could not prepare the Supabase media upload.");

    const projectUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const publishableKey = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
    if (!projectUrl || !publishableKey) throw new Error("Supabase browser configuration is missing.");

    // TUS uploads using a user JWT are authorized by storage.objects RLS.
    // The API route has already verified the same signed-in user and scoped
    // the object path to that user's UUID folder.
    const supabase = createSupabaseBrowserClient();
    const { data: sessionData, error: sessionError } = await supabase.auth.getSession();
    const accessToken = sessionData.session?.access_token;
    if (sessionError || !accessToken) throw new Error("Your Supabase session has expired. Sign in again and retry the upload.");

    const parsedProjectUrl = new URL(projectUrl);
    const projectRefMatch = parsedProjectUrl.hostname.match(/^([a-z0-9]+)\.supabase\.co$/i);
    const storageOrigin = projectRefMatch ? `https://${projectRefMatch[1]}.storage.supabase.co` : projectUrl.replace(/\/$/, "");
    const endpoint = `${storageOrigin}/storage/v1/upload/resumable`;
    const metadata = [
      ["bucketName", "campaign-media"],
      ["objectName", String(ticketPayload.path)],
      ["contentType", file.type],
      ["cacheControl", "3600"],
    ].map(([key, value]) => `${key} ${btoa(value)}`).join(",");
    const createResponse = await fetch(endpoint, {
      method: "POST",
      headers: {
        "Tus-Resumable": "1.0.0",
        "Upload-Length": String(file.size),
        "Upload-Metadata": metadata,
        authorization: `Bearer ${accessToken}`,
        apikey: publishableKey,
      },
    });
    if (!createResponse.ok) throw new Error(`Supabase could not start the resumable upload (${createResponse.status}): ${(await createResponse.text()).slice(0, 240)}`);
    const location = createResponse.headers.get("Location");
    if (!location) throw new Error("Supabase did not return a resumable upload location.");
    const uploadUrl = new URL(location, endpoint).toString();
    const chunkSize = 6 * 1024 * 1024;
    let offset = 0;
    while (offset < file.size) {
      const end = Math.min(offset + chunkSize, file.size);
      const chunkResponse = await fetch(uploadUrl, {
        method: "PATCH",
        headers: {
          "Tus-Resumable": "1.0.0",
          "Upload-Offset": String(offset),
          "Content-Type": "application/offset+octet-stream",
          authorization: `Bearer ${accessToken}`,
          apikey: publishableKey,
        },
        body: file.slice(offset, end),
      });
      if (!chunkResponse.ok) throw new Error(`Supabase media upload stopped at ${Math.round((offset / file.size) * 100)}% (${chunkResponse.status}): ${(await chunkResponse.text()).slice(0, 240)}`);
      const returnedOffset = Number(chunkResponse.headers.get("Upload-Offset"));
      offset = Number.isFinite(returnedOffset) && returnedOffset > offset ? returnedOffset : end;
      setMediaUploadProgress(Math.min(100, Math.round((offset / file.size) * 100)));
    }
    return String(ticketPayload.path);
  }

  async function createCampaign() {
    if (!name.trim() || name.trim().length > 80 || !templateId || mapping.length !== variableCount || mapping.some((value) => !value.trim()) || buttonMapping.length !== dynamicButtons.length || buttonMapping.some((item) => !item.field.trim())) {
      setFormError("Complete the campaign name, approved template and every template variable before continuing."); return;
    }
    if (audienceLoading) { setFormError("Wait for the audience preview to finish loading."); return; }
    if (mediaHeaderFormat && !headerMediaFile && !headerMediaPath) { setFormError(`Choose a ${mediaHeaderFormat.toLowerCase()} file from your computer for this template header.`); return; }
    if (effectiveAudienceCount === 0) { setFormError("There are no eligible contacts selected in this audience."); return; }
    if (effectiveAudienceCount >= 100 && !largeAudienceConfirmed) { setFormError("Confirm the large-audience sending warning before queueing this campaign."); return; }
    setSubmitting(true); setFormError("");
    try {
      let uploadedPath = headerMediaPath;
      if (mediaHeaderFormat && headerMediaFile && !uploadedPath) {
        setMediaUploading(true);
        setMediaUploadProgress(0);
        uploadedPath = await uploadHeaderMedia(headerMediaFile, mediaHeaderFormat);
        setHeaderMediaPath(uploadedPath);
        setMediaUploading(false);
      }
      const response = await fetch("/api/campaigns", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name,
          templateId,
          variableMapping: mapping,
          buttonVariableMapping: buttonMapping,
          headerMediaPath: uploadedPath || null,
          headerMediaFileName: headerMediaFile?.name || null,
          headerMediaMimeType: headerMediaFile?.type || null,
          audienceTag: audienceCsvRows.length ? null : audienceTag || null,
          expectedAudienceCount: effectiveAudienceCount,
          largeAudienceConfirmed,
          ...(audienceCsvRows.length ? { audienceRows: audienceCsvRows, selectedPhones: selectedAudiencePhones, audienceMode, audienceFileName, newContactsConsentConfirmed } : {}),
        }),
      });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error || "Could not create campaign.");
      setToast(`${formatNumber(payload.queued)} recipients added to the campaign queue`); setModalOpen(false);
      setName(""); setTemplateId(""); setMapping([]); setButtonMapping([]); setHeaderMediaFile(null); setHeaderMediaPath(""); setAudienceTag(""); setLargeAudienceConfirmed(false); if (campaignPage === 1) await load(); else setCampaignPage(1);
    } catch (err) { setFormError(err instanceof Error ? err.message : "Campaign could not be created."); }
    finally { setSubmitting(false); setMediaUploading(false); }
  }

  function openCreate() {
    setFormError(""); setName(""); setTemplateId(""); setMapping([]); setButtonMapping([]); setHeaderMediaFile(null); setHeaderMediaPath(""); setAudienceTag("");
    setAudienceCsvRows([]); setAudienceFileName(""); setAudiencePreviewRows([]); setAudiencePreviewSummary(null); setAudienceInvalidRows([]); setSelectedAudiencePhones([]); setAudienceMode("all"); setNewContactsConsentConfirmed(false);
    setLargeAudienceConfirmed(false); setModalOpen(true);
  }

  async function loadDetails(id: string, page = 1, status = "all") {
    setDetailsLoading(true);
    try {
      const params = new URLSearchParams({ page: String(page), pageSize: String(RECIPIENT_PAGE_SIZE), status });
      const response = await fetch(`/api/campaigns/${id}?${params.toString()}`, { cache: "no-store" });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error || "Could not load campaign details.");
      setSelectedCampaign(payload.campaign); setRecipients(payload.recipients || []); setRecipientTotal(payload.total || 0); setRecipientPage(payload.page || 1); setRecipientPages(payload.totalPages || 1); setQueueCounts(payload.queue || { queued: 0, processing: 0, cancelled: 0 });
    } catch (err) { setToast(err instanceof Error ? err.message : "Campaign details unavailable."); }
    finally { setDetailsLoading(false); }
  }

  async function retryFailed() {
    if (!selectedCampaign) return;
    setRetrying(true);
    try {
      const response = await fetch(`/api/campaigns/${selectedCampaign.id}/retry`, { method: "POST" });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error || "Could not retry failed recipients.");
      setToast(payload.message || "Failed recipients queued again."); await load(); await loadDetails(selectedCampaign.id, 1, recipientStatus);
    } catch (err) { setToast(err instanceof Error ? err.message : "Retry failed."); }
    finally { setRetrying(false); }
  }

  async function exportRecipients() {
    if (!selectedCampaign) return;
    setExportingRecipients(true);
    try {
      const response = await fetch(`/api/campaigns/${selectedCampaign.id}/export`, { cache: "no-store" });
      if (!response.ok) { const payload = await response.json(); throw new Error(payload.error || "Could not export campaign recipients."); }
      const blob = await response.blob(); const url = URL.createObjectURL(blob);
      const link = document.createElement("a"); link.href = url; link.download = `campaign-${selectedCampaign.id}-recipients.csv`; link.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000); setToast("Campaign recipient report exported.");
    } catch (err) { setToast(err instanceof Error ? err.message : "Could not export campaign recipients."); }
    finally { setExportingRecipients(false); }
  }

  async function cancelCampaign() {
    if (!selectedCampaign) return;
    if (!window.confirm("Cancel this campaign? Messages already being submitted to WhatsApp may still complete.")) return;
    setCancelling(true);
    try {
      const response = await fetch(`/api/campaigns/${selectedCampaign.id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "cancel" }) });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error || "Could not cancel campaign.");
      setToast(payload.message || "Campaign cancelled."); await load(); await loadDetails(selectedCampaign.id, recipientPage, recipientStatus);
    } catch (err) { setToast(err instanceof Error ? err.message : "Cancellation failed."); }
    finally { setCancelling(false); }
  }

  async function deleteCampaign(target: Campaign) {
    if (["queued", "running"].includes(target.status)) return;
    const campaignId = target.id;
    if (!window.confirm(`Permanently delete “${target.name}”? Its recipient rows and campaign report entry will be removed. Raw message history will remain, but its campaign link will be cleared. This cannot be undone.`)) return;
    setDeletingCampaign(true);
    try {
      const response = await fetch(`/api/campaigns/${campaignId}`, { method: "DELETE" });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error || "Could not delete campaign.");
      setSelectedCampaign((current) => current?.id === campaignId ? null : current);
      setToast(payload.warning ? `Campaign deleted. ${payload.warning}` : "Campaign deleted.");
      // If the deleted row was the only item on the last page, move back so
      // the list does not remain on an empty page after the server count drops.
      if (campaigns.length === 1 && campaignPage > 1) setCampaignPage((current) => Math.max(1, current - 1));
      else await load();
    } catch (err) { setToast(err instanceof Error ? err.message : "Campaign deletion failed."); }
    finally { setDeletingCampaign(false); }
  }

  const audienceDescription = audienceCsvRows.length
    ? `${audienceMode === "all" ? "Selected eligible uploaded contacts" : `${audienceMode === "existing" ? "Existing" : "New"} uploaded contacts`} · ${selectedUploadRows.length} selected`
    : audienceTag ? `Contacts tagged “${audienceTag}” with active marketing consent` : "All contacts with active marketing consent";

  return (
    <>
      <PageHeading title="Campaigns" subtitle="Build consent-based audiences, preview your template and monitor every recipient." action={<Button onClick={openCreate}><Plus size={15} /> New campaign</Button>} />
      {loadError && <PageError message={loadError} onRetry={() => void load()} />}
      <section className="bd-card">
        <div className="bd-card-header"><div><div className="bd-card-title">All campaigns</div><div className="bd-card-desc">Open a campaign to inspect individual delivery statuses, retry safe failures or cancel remaining queue items.</div></div><Button variant="secondary" size="sm" onClick={() => void load()} disabled={loading}><RefreshCw size={13} /> Refresh</Button></div>
        <div className="bd-campaign-toolbar"><div className="bd-search-box"><Search /><input aria-label="Search campaigns" placeholder="Search campaign or template" value={query} onChange={(event) => { setQuery(event.currentTarget.value); setCampaignPage(1); }} /></div><SegmentedTabs ariaLabel="Filter campaigns by status" value={statusFilter} onChange={(value) => { setStatusFilter(value); setCampaignPage(1); }} options={[{ id: "all", label: "All" }, { id: "queued", label: "Queued" }, { id: "running", label: "Running" }, { id: "completed", label: "Completed" }, { id: "failed", label: "Failed" }, { id: "cancelled", label: "Cancelled" }]} /><span className="bd-campaign-result-count">{filteredCampaigns.length} shown · {formatNumber(campaignTotal)} matching</span></div>
        {loading ? <TableSkeleton columns={9} rows={5} /> : filteredCampaigns.length ? <DataTable ariaLabel="Campaigns table" rows={filteredCampaigns} getRowId={(campaign) => campaign.id} columns={[
          { id: "campaign", header: "Campaign", cell: (campaign) => <div className="bd-primary-cell">{campaign.name}<div className="bd-secondary-cell">{campaign.audience?.type === "csv_upload" ? `CSV upload · ${campaign.audience.mode || "selected"}` : campaign.audience?.tag ? `Tag: ${campaign.audience.tag}` : "All opted-in contacts"}</div></div> },
          { id: "template", header: "Template", cell: (campaign) => campaign.template_name },
          { id: "status", header: "Status", cell: (campaign) => <StatusBadge status={campaign.status} /> },
          { id: "recipients", header: "Recipients", cell: (campaign) => formatNumber(campaign.total_recipients) },
          { id: "delivered", header: "Delivered", cell: (campaign) => formatNumber(campaign.delivered_count) },
          { id: "read", header: "Read", cell: (campaign) => formatNumber(campaign.read_count) },
          { id: "failed", header: "Failed", cell: (campaign) => formatNumber(campaign.failed_count) },
          { id: "unknown", header: "Outcome unknown", cell: (campaign) => formatNumber(campaign.unknown_count || 0) },
          { id: "created", header: "Created", cell: (campaign) => formatDate(campaign.created_at) },
          { id: "actions", header: "Actions", cell: (campaign) => <div className="bd-row-actions"><Button size="sm" variant="secondary" onClick={() => { setRecipientStatus("all"); void loadDetails(campaign.id); }}><Eye size={13} /> Details</Button><Button size="sm" variant="ghost" className="bd-contact-delete-action" disabled={deletingCampaign || ["queued", "running"].includes(campaign.status)} title={["queued", "running"].includes(campaign.status) ? "Cancel the campaign and wait for processing to finish before deleting." : "Delete campaign"} aria-label={`Delete campaign ${campaign.name}`} onClick={() => void deleteCampaign(campaign)}><Trash2 size={13} /></Button></div> },
        ]} /> : <EmptyState title={debouncedQuery || statusFilter !== "all" ? "No matching campaigns" : "Nothing has been sent yet"} description={debouncedQuery || statusFilter !== "all" ? "Try another search or status filter." : "Sync your approved WhatsApp templates and create your first campaign. Campaigns only include contacts with recorded marketing consent."} action={debouncedQuery || statusFilter !== "all" ? <Button variant="secondary" size="sm" onClick={() => { setQuery(""); setStatusFilter("all"); setCampaignPage(1); }}>Clear filters</Button> : <Button size="sm" onClick={openCreate}><Plus size={13} /> Create campaign</Button>} icon={<Send />} />}
        {!loading && campaignTotal > CAMPAIGN_PAGE_SIZE && <div className="bd-pagination"><span>Page {campaignPage} of {campaignTotalPages}</span><div><Button size="sm" variant="secondary" disabled={campaignPage <= 1} onClick={() => setCampaignPage((current) => Math.max(1, current - 1))}><ChevronLeft size={14} /> Previous</Button><Button size="sm" variant="secondary" disabled={campaignPage >= campaignTotalPages} onClick={() => setCampaignPage((current) => Math.min(campaignTotalPages, current + 1))}>Next <ChevronRight size={14} /></Button></div></div>}
      </section>
      <div className="bd-notice" style={{ marginTop: 14 }}><strong>Sending:</strong> Campaigns stay queued until the background sender is available. Before each send, the worker checks that the contact still has active marketing consent.</div>

      {modalOpen && <Modal title="Create campaign" description="Choose an approved template and a consent-based audience. The exact recipient count is checked before queueing." onClose={() => !submitting && setModalOpen(false)} footer={<><Button variant="secondary" onClick={() => setModalOpen(false)} disabled={submitting}>Cancel</Button><Button onClick={() => void createCampaign()} disabled={submitting || audienceLoading || !name.trim() || !templateId || effectiveAudienceCount === 0 || mapping.some((value) => !value.trim()) || (Boolean(mediaHeaderFormat) && !headerMediaFile && !headerMediaPath) || buttonMapping.length !== dynamicButtons.length || buttonMapping.some((item) => !item.field.trim()) || (effectiveAudienceCount >= 100 && !largeAudienceConfirmed)}>{mediaUploading ? "Uploading media…" : submitting ? "Queuing…" : <><Send size={14} /> Queue campaign</>}</Button></>}>
        <label className="bd-field"><span className="bd-field-label">Campaign name</span><Input className="bd-w-full" value={name} maxLength={80} onChange={setName} placeholder="December UPSC update" /><span className="bd-field-hint">{name.length}/80 characters</span></label>
        <label className="bd-field"><span className="bd-field-label">Approved message template</span><Select aria-label="Approved message template" selectedKey={templateId || null} onSelectionChange={(key) => handleTemplateChange(key == null ? "" : String(key))} placeholder="Choose an approved template" className="bd-w-full" triggerClassName="bd-w-full">{templates.filter((template) => template.status === "APPROVED").map((template) => <SelectItem id={template.id} textValue={`${template.name} ${template.language} ${template.category}`} key={template.id}>{template.name} · {template.language} · {template.category}</SelectItem>)}</Select><span className="bd-field-hint">Meta-approved templates are required to start business-initiated conversations.</span></label>
        <label className="bd-field"><span className="bd-field-label">Audience segment</span><Select aria-label="Campaign audience segment" selectedKey={audienceTag || "all"} onSelectionChange={(key) => setAudienceTag(key === "all" || key === null ? "" : String(key))} className="bd-w-full" triggerClassName="bd-w-full"><SelectItem id="all">All opted-in contacts</SelectItem>{tags.map((tag) => <SelectItem id={tag} key={tag}>{tag}</SelectItem>)}</Select><span className="bd-field-hint">Only active marketing opt-ins are included. Opted-out contacts are always excluded.</span></label>
        <div className="bd-field bd-audience-upload">
          <div className="bd-card-title">Or upload a campaign audience</div>
          <span className="bd-field-hint">Upload a CSV to compare each number with your master Contacts list. Bare 10-digit Indian mobile numbers are matched as +91 automatically. New contacts are added to Contacts only when this campaign is queued.</span>
          <input type="file" accept=".csv,text/csv" className="bd-input" aria-label="Upload campaign audience CSV" onChange={(event) => handleAudienceCsvFile(event.currentTarget.files?.[0] || null)} disabled={submitting || audienceLoading} />
          {audienceFileName && <div className="bd-notice"><strong>{audienceFileName}</strong> · {audienceCsvRows.length ? `${formatNumber(audienceCsvRows.length)} rows parsed` : "Waiting for a valid CSV"}</div>}
          <Checkbox isSelected={newContactsConsentConfirmed} onChange={(checked) => { setNewContactsConsentConfirmed(checked); setAudiencePreviewRows([]); setAudiencePreviewSummary(null); setSelectedAudiencePhones([]); }} size="sm">I confirm that every new contact selected from this upload has explicitly opted in to receive WhatsApp marketing messages.</Checkbox>
          <div className="bd-inline-actions"><Button size="sm" variant="secondary" onClick={() => void analyzeAudienceCsv()} disabled={!audienceCsvRows.length || audienceLoading || submitting}>{audienceLoading ? "Matching contacts…" : "Match uploaded contacts"}</Button><Button size="sm" variant="ghost" onClick={() => { setAudienceCsvRows([]); setAudienceFileName(""); setAudiencePreviewRows([]); setAudiencePreviewSummary(null); setAudienceInvalidRows([]); setSelectedAudiencePhones([]); setNewContactsConsentConfirmed(false); }} disabled={!audienceCsvRows.length || submitting}>Clear upload</Button></div>
          {audiencePreviewSummary && <div className="bd-audience-match-summary"><span><strong>{formatNumber(audiencePreviewSummary.existing)}</strong> Existing</span><span><strong>{formatNumber(audiencePreviewSummary.new)}</strong> New</span><span><strong>{formatNumber(audiencePreviewSummary.eligible)}</strong> Eligible</span><span><strong>{formatNumber(audiencePreviewSummary.invalid + audiencePreviewSummary.duplicates)}</strong> Invalid / duplicate</span></div>}
          {audiencePreviewSummary && <><label className="bd-field"><span className="bd-field-label">Choose uploaded audience</span><Select selectedKey={audienceMode} onSelectionChange={(value) => changeAudienceMode((value || "all") as "all" | "existing" | "new")}><SelectItem id="all">All eligible contacts</SelectItem><SelectItem id="existing">Existing contacts only</SelectItem><SelectItem id="new">New contacts only</SelectItem></Select></label><div className="bd-field-hint">{selectedAudiencePhones.length} selected. You can also include or exclude individual rows below.</div><div className="bd-audience-upload-table"><table className="bd-data-table"><thead><tr><th>Select</th><th>Contact</th><th>Number</th><th>Match</th><th>Consent</th></tr></thead><tbody>{audiencePreviewRows.slice(0, 30).map((row) => <tr key={`${row.rowNumber}-${row.phone}`}><td><Checkbox isSelected={selectedAudiencePhones.includes(row.phone)} onChange={(checked) => toggleAudiencePhone(row.phone, checked)} disabled={!row.eligible || submitting} aria-label={`Select ${row.phone}`}>Select</Checkbox></td><td>{row.name || "Unknown contact"}</td><td>{row.phone}</td><td>{row.matchType === "existing" ? "Existing" : "New"}</td><td>{row.eligible ? "Eligible" : row.reason || "Not eligible"}</td></tr>)}</tbody></table>{audiencePreviewRows.length > 30 && <div className="bd-field-hint">Showing first 30 of {formatNumber(audiencePreviewRows.length)} matched rows. Mode selection includes all eligible rows in that group.</div>}</div></>}
          {audienceInvalidRows.length > 0 && <div className="bd-field-hint">{audienceInvalidRows.length} invalid phone row(s) will be skipped. Duplicate phone numbers in the CSV are counted separately.</div>}
        </div>
        {mediaHeaderFormat && <div className="bd-field">
          <span className="bd-field-label">Header media · {mediaHeaderFormat.toLowerCase()}</span>
          <label className="bd-campaign-media-upload">
            <Upload size={18} />
            <span><strong>{headerMediaFile ? "Replace selected file" : "Choose file from computer"}</strong><small>{mediaHeaderFormat === "IMAGE" ? "JPG or PNG · up to 5 MB" : mediaHeaderFormat === "VIDEO" ? "MP4 · up to 16 MB" : "PDF · up to 100 MB"}</small></span>
            <input type="file" accept={mediaHeaderFormat === "IMAGE" ? "image/jpeg,image/png" : mediaHeaderFormat === "VIDEO" ? "video/mp4" : "application/pdf"} onChange={(event) => handleHeaderMediaChange(event.currentTarget.files?.[0] || null)} disabled={submitting} />
          </label>
          {headerMediaFile && <div className="bd-campaign-media-file"><FileText size={15} /><span><strong>{headerMediaFile.name}</strong><small>{(headerMediaFile.size / (1024 * 1024)).toFixed(2)} MB{headerMediaPath ? " · Uploaded to Supabase" : " · Ready to upload"}</small></span><button type="button" onClick={() => handleHeaderMediaChange(null)} disabled={submitting} aria-label="Remove selected media"><X size={15} /></button></div>}
          <span className="bd-field-hint">Your file is uploaded privately to Supabase Storage. The campaign worker sends it to Meta and reuses the returned media ID while it remains valid. No public URL is required.</span>
          {mediaUploading && <span className="bd-field-hint">Uploading to Supabase Storage… {mediaUploadProgress}%</span>}
        </div>}
        {selectedTemplate && variableCount > 0 && <div className="bd-field"><span className="bd-field-label">Template variable mapping</span><span className="bd-field-hint">Map each numbered body variable to a field from your contact record.</span>{mapping.map((value, index) => <label className="bd-field" key={index}><span className="bd-field-hint">Placeholder {`{{${index + 1}}}`}</span><Input className="bd-w-full" value={value} onChange={(nextValue) => setMapping((current) => current.map((item, itemIndex) => itemIndex === index ? nextValue : item))} placeholder={index === 0 ? "name" : "custom_fields.city"} /></label>)}</div>}
        {selectedTemplate && dynamicButtons.length > 0 && <div className="bd-field"><span className="bd-field-label">CTA button variable mapping</span><span className="bd-field-hint">Meta buttons with a dynamic URL suffix need one contact field per button. Store only the suffix value in the contact field, not the full URL; Meta keeps the approved URL prefix and button text.</span>{dynamicButtons.map((button) => { const current = buttonMapping.find((item) => item.buttonIndex === button.buttonIndex); return <label className="bd-field" key={button.buttonIndex}><span className="bd-field-hint">{button.text} · {button.placeholder}</span><Input className="bd-w-full" value={current?.field || ""} onChange={(nextValue) => setButtonMapping((items) => items.map((item) => item.buttonIndex === button.buttonIndex ? { ...item, field: nextValue } : item))} placeholder="custom_fields.cta_url_1" /></label>; })}</div>}
        <div className="bd-audience-preview"><div className="bd-audience-preview-head"><div><div className="bd-card-title">Audience preview</div><div className="bd-card-desc">{audienceDescription}</div></div><strong>{audienceLoading ? "…" : formatNumber(effectiveAudienceCount)}</strong></div>{effectiveAudienceSample && <div className="bd-field-hint">Example recipient: <strong>{effectiveAudienceSample.name || "Unknown contact"}</strong> · {effectiveAudienceSample.phone}</div>}{effectiveAudienceCount >= 100 && <div className="bd-warning-inline">This campaign will queue {formatNumber(effectiveAudienceCount)} messages. Check the selected recipients, consent and template before proceeding.</div>}{effectiveAudienceCount >= 100 && <Checkbox isSelected={largeAudienceConfirmed} onChange={setLargeAudienceConfirmed} size="sm">I have reviewed this audience and confirm that these contacts may receive this message.</Checkbox>}{effectiveAudienceCount === 0 && !audienceLoading && <div className="bd-field-hint">No eligible contacts are currently selected in this audience.</div>}</div>
        {selectedTemplate && <div className="bd-template-preview-inline"><div className="bd-template-preview-label"><FileText size={14} /> Meta template preview · actual audience sample</div><MetaTemplatePreview components={selectedTemplate.components || []} bodyText={preview} headerMediaPreviewUrl={headerMediaPreviewUrl} headerMediaFileName={headerMediaFile?.name} /><span className="bd-field-hint">Header, body, footer and CTA buttons are displayed from the synced Meta template. The CTA buttons are already part of that approved template; you do not need to recreate them here. Body values are generated per recipient.</span></div>}
        {!templates.some((template) => template.status === "APPROVED") && <div className="bd-notice">No approved templates found. <Link href="/templates" style={{ color: "var(--bd-blue)", fontWeight: 650 }}>Sync templates</Link> from Meta first.</div>}
        {formError && <div className="bd-form-error" role="alert">{formError}</div>}
      </Modal>}

      {selectedCampaign && <Modal className="bd-modal-wide" title={selectedCampaign.name} description={`${selectedCampaign.template_name} · ${selectedCampaign.template_language || ""} · Created ${formatDate(selectedCampaign.created_at)}`} onClose={() => !deletingCampaign && setSelectedCampaign(null)} footer={<div className="bd-campaign-detail-footer"><span>{formatNumber(recipientTotal)} matching recipients</span><div><Button variant="secondary" onClick={() => void exportRecipients()} disabled={exportingRecipients}><FileText size={13} /> {exportingRecipients ? "Exporting…" : "Export report"}</Button>{["queued", "running"].includes(selectedCampaign.status) && <Button variant="secondary" onClick={() => void cancelCampaign()} disabled={cancelling}><PauseCircle size={13} /> {cancelling ? "Cancelling…" : "Cancel remaining"}</Button>}{selectedCampaign.failed_count > 0 && ["completed", "failed", "running", "queued"].includes(selectedCampaign.status) && <Button onClick={() => void retryFailed()} disabled={retrying}><RefreshCw size={13} /> {retrying ? "Re-queueing…" : "Retry safe failures"}</Button>}{!["queued", "running"].includes(selectedCampaign.status) && queueCounts.queued === 0 && queueCounts.processing === 0 && <Button className="bd-btn-danger" onClick={() => void deleteCampaign(selectedCampaign)} disabled={deletingCampaign || detailsLoading}><Trash2 size={13} /> {deletingCampaign ? "Deleting…" : "Delete campaign"}</Button>}</div></div>}>
        <div className="bd-campaign-detail-stats"><div><span>Recipients</span><strong>{formatNumber(selectedCampaign.total_recipients)}</strong></div><div><span>Queued</span><strong>{formatNumber(queueCounts.queued)}</strong></div><div><span>Processing</span><strong>{formatNumber(queueCounts.processing)}</strong></div><div><span>Sent</span><strong>{formatNumber(selectedCampaign.sent_count)}</strong></div><div><span>Delivered</span><strong>{formatNumber(selectedCampaign.delivered_count)}</strong></div><div><span>Read</span><strong>{formatNumber(selectedCampaign.read_count)}</strong></div><div><span>Failed</span><strong>{formatNumber(selectedCampaign.failed_count)}</strong></div><div><span>Outcome unknown</span><strong>{formatNumber(selectedCampaign.unknown_count || 0)}</strong></div><div><span>Cancelled</span><strong>{formatNumber(queueCounts.cancelled)}</strong></div></div>
        <div className="bd-campaign-detail-toolbar"><label><span className="bd-field-label">Recipient status</span><Select selectedKey={recipientStatus} onSelectionChange={(value) => { const next = value || "all"; setRecipientStatus(next); void loadDetails(selectedCampaign.id, 1, next); }}><SelectItem id="all">All statuses</SelectItem>{["queued", "processing", "sent", "delivered", "read", "failed", "unknown", "cancelled"].map((status) => <SelectItem id={status} key={status}>{status.replaceAll("_", " ")}</SelectItem>)}</Select></label><Button size="sm" variant="secondary" onClick={() => void loadDetails(selectedCampaign.id, recipientPage, recipientStatus)} disabled={detailsLoading}><RefreshCw size={13} /> Refresh</Button></div>
        {detailsLoading ? <TableSkeleton columns={5} rows={4} /> : recipients.length ? <DataTable ariaLabel="Campaign recipient statuses" rows={recipients} getRowId={(recipient) => recipient.id} columns={[
          { id: "recipient", header: "Recipient", cell: (recipient) => <div className="bd-primary-cell">{recipient.name}<div className="bd-secondary-cell">{recipient.phone}</div></div> },
          { id: "status", header: "Status", cell: (recipient) => <StatusBadge status={recipient.status} /> },
          { id: "attempts", header: "Attempts", cell: (recipient) => recipient.attempt_count },
          { id: "updated", header: "Last activity", cell: (recipient) => formatDate(recipient.read_at || recipient.delivered_at || recipient.sent_at || recipient.queued_at) },
          { id: "error", header: "Issue", cell: (recipient) => recipient.error_message ? <span className="bd-recipient-error" title={recipient.error_message}>{recipient.error_message}</span> : <span className="bd-secondary-cell">—</span> },
        ]} /> : <EmptyState compact title="No recipients in this view" description="Try another status filter or refresh the campaign." />}
        <div className="bd-pagination"><span>Page {recipientPage} of {recipientPages}</span><div><Button size="sm" variant="secondary" disabled={recipientPage <= 1 || detailsLoading} onClick={() => void loadDetails(selectedCampaign.id, recipientPage - 1, recipientStatus)}><ChevronLeft size={14} /> Previous</Button><Button size="sm" variant="secondary" disabled={recipientPage >= recipientPages || detailsLoading} onClick={() => void loadDetails(selectedCampaign.id, recipientPage + 1, recipientStatus)}>Next <ChevronRight size={14} /></Button></div></div>
        {selectedCampaign.failed_count > 0 && <div className="bd-notice">Retry only re-queues recipients whose send was explicitly rejected and has no WhatsApp message ID. Messages already accepted by Meta are never resent.</div>}
        {(selectedCampaign.unknown_count || 0) > 0 && <div className="bd-notice">{formatNumber(selectedCampaign.unknown_count)} send outcome(s) could not be confirmed after a connection/API error. They are not automatically retried because Meta may have accepted them. Check WhatsApp Manager before contacting these recipients again.</div>}
        {selectedCampaign.status === "cancelled" && <div className="bd-notice">This campaign is cancelled. Messages already in an external send request may still complete.</div>}
      </Modal>}
      {toast && <Toast message={toast} onClose={() => setToast("")} />}
    </>
  );
}
