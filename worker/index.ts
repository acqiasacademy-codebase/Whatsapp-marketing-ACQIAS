import dotenv from "dotenv";
import { createClient } from "@supabase/supabase-js";
import { readContactValue, sendTemplateMessage, uploadWhatsAppMedia, WhatsAppApiError } from "../src/lib/whatsapp/client";

dotenv.config({ path: [".env.local", ".env"] });

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!supabaseUrl || !serviceKey) {
  throw new Error("Worker needs NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY in .env.local.");
}
if (!process.env.WHATSAPP_ACCESS_TOKEN || !process.env.WHATSAPP_PHONE_NUMBER_ID) {
  throw new Error("Worker needs WHATSAPP_ACCESS_TOKEN and WHATSAPP_PHONE_NUMBER_ID in .env.local.");
}

const db = createClient(supabaseUrl, serviceKey, { auth: { autoRefreshToken: false, persistSession: false } });
function positiveInteger(value: string | undefined, fallback: number, maximum = Number.MAX_SAFE_INTEGER) {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed > 0 ? Math.min(parsed, maximum) : fallback;
}

const pollInterval = positiveInteger(process.env.WORKER_POLL_INTERVAL_MS, 2500, 60000);
const batchSize = positiveInteger(process.env.WORKER_BATCH_SIZE, 5, 25);
let stopping = false;
let lastManualSendRecoveryAt = 0;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function ensureConversation(contactId: string, preview: string) {
  const now = new Date().toISOString();
  const { data: existing, error: lookupError } = await db.from("conversations").select("id").eq("contact_id", contactId).maybeSingle();
  if (lookupError) throw lookupError;
  if (existing?.id) {
    const { error: updateError } = await db.from("conversations").update({ last_message_at: now, last_message_preview: preview.slice(0, 180), updated_at: now }).eq("id", existing.id);
    if (updateError) throw updateError;
    return existing.id as string;
  }
  const { data, error } = await db.from("conversations").insert({ contact_id: contactId, unread_count: 0, last_message_at: now, last_message_preview: preview.slice(0, 180) }).select("id").single();
  if (error) throw error;
  return data.id as string;
}

function isRetryable(error: unknown) {
  if (error instanceof WhatsAppApiError) return [4, 17, 80007, 130429].includes(error.code || 0);
  return false;
}

async function reconcileEarlyStatus(wamid: string, recipientId: string) {
  // A status webhook can arrive in the short interval between Meta accepting
  // a send and the worker inserting its local message row. Webhook events are
  // stored first; replay them after the row exists so dashboard/history status
  // cannot remain stuck at "sent" while the recipient row says "read".
  const { data: events, error: eventError } = await db.from("message_events")
    .select("status,payload,received_at")
    .eq("wamid", wamid)
    .order("received_at", { ascending: true })
    .limit(20);
  if (eventError) throw eventError;
  if (!events?.length) return;

  for (const event of events) {
    const eventStatus = String(event.status || "");
    if (!["sent", "delivered", "read", "failed"].includes(eventStatus)) continue;
    const eventPayload = (event.payload || {}) as { timestamp?: string; errors?: Array<{ message?: string; title?: string; code?: number }> };
    const epoch = Number(eventPayload.timestamp);
    const eventAt = Number.isFinite(epoch) && epoch > 0 ? new Date(epoch * 1000).toISOString() : event.received_at;
    const errorMessage = eventPayload.errors?.map((item) => item.message || item.title || `Meta error ${item.code || ""}`).join("; ") || null;
    const { error: applyError } = await db.rpc("apply_whatsapp_status", {
      p_wamid: wamid,
      p_status: eventStatus,
      p_event_at: eventAt,
      p_error: errorMessage,
    });
    if (applyError) throw applyError;
  }
}

async function resolveCampaignHeaderMedia(
  campaign: Record<string, unknown>,
  format: "image" | "video" | "document",
): Promise<{ type: "image" | "video" | "document"; id: string; fileName?: string } | { type: "image" | "video" | "document"; link: string }> {
  const fileName = String(campaign.header_media_file_name || "campaign-media");
  const legacyUrl = String(campaign.header_media_url || "");
  const storagePath = String(campaign.header_media_path || "");

  if (!storagePath && legacyUrl) return { type: format, link: legacyUrl };
  if (!storagePath) throw new Error(`This campaign is missing its ${format} header media. Edit the campaign or create it again with a media upload.`);

  const cachedId = String(campaign.header_media_meta_id || "");
  const cachedAt = Date.parse(String(campaign.header_media_meta_id_created_at || ""));
  const cacheAge = Date.now() - cachedAt;
  const mediaIdIsFresh = Boolean(cachedId && Number.isFinite(cachedAt) && cacheAge >= 0 && cacheAge < 29 * 24 * 60 * 60 * 1000);
  if (mediaIdIsFresh) return { type: format, id: cachedId, ...(format === "document" ? { fileName } : {}) };

  const { data: file, error: downloadError } = await db.storage.from("campaign-media").download(storagePath);
  if (downloadError || !file) throw downloadError || new Error("The campaign media file could not be downloaded from Supabase Storage.");

  const mimeType = String(campaign.header_media_mime_type || file.type || "").toLowerCase();
  const validTypes = format === "image" ? ["image/jpeg", "image/png"]
    : format === "video" ? ["video/mp4"]
      : ["application/pdf"];
  if (!validTypes.includes(mimeType)) throw new Error(`The stored media type does not match this ${format} template header.`);

  const uploaded = await uploadWhatsAppMedia({ file, fileName, mimeType });
  const uploadedAt = new Date().toISOString();
  const { error: updateError } = await db.from("campaigns").update({
    header_media_meta_id: uploaded.id,
    header_media_meta_id_created_at: uploadedAt,
  }).eq("id", String(campaign.id));
  if (updateError) throw updateError;

  return { type: format, id: uploaded.id, ...(format === "document" ? { fileName } : {}) };
}

async function processRecipient(recipient: Record<string, unknown>) {
  const recipientId = String(recipient.id);
  const campaignId = String(recipient.campaign_id);
  // Once Meta returns a WAMID, the message has been accepted. Never mark it
  // failed or retry it just because later local persistence needs recovery.
  let acceptedMessage: { wamid: string; sentAt: string } | null = null;
  let sendRequestInFlight = false;
  let sendOutcomeUncertain = false;
  try {
    if (!recipient.contact_id) {
      await db.from("campaign_recipients").update({ status: "cancelled", processing_started_at: null, retry_after: null, error_message: "Contact was deleted before this message could be sent." }).eq("id", recipientId);
      await db.rpc("refresh_campaign_stats", { p_campaign_id: campaignId });
      return;
    }

    const [contactResult, campaignResult] = await Promise.all([
      db.from("contacts").select("id,name,phone,email,opted_in,unsubscribed_at,custom_fields").eq("id", recipient.contact_id).single(),
      db.from("campaigns").select("id,name,template_name,template_language,variable_mapping,button_variable_mapping,template_id,status,header_media_url,header_media_path,header_media_file_name,header_media_mime_type,header_media_meta_id,header_media_meta_id_created_at").eq("id", campaignId).single(),
    ]);
    if (contactResult.error?.code === "PGRST116" || (!contactResult.error && !contactResult.data)) {
      await db.from("campaign_recipients").update({ status: "cancelled", processing_started_at: null, retry_after: null, error_message: "Contact was deleted before this message could be sent." }).eq("id", recipientId);
      await db.rpc("refresh_campaign_stats", { p_campaign_id: campaignId });
      return;
    }
    if (contactResult.error) throw contactResult.error;
    if (campaignResult.error || !campaignResult.data) throw campaignResult.error || new Error("Campaign record not found.");
    const contact = contactResult.data as Record<string, unknown>;
    const campaign = campaignResult.data as Record<string, unknown>;

    if (contact.opted_in !== true || contact.unsubscribed_at) {
      await db.from("campaign_recipients").update({ status: "cancelled", processing_started_at: null, error_message: "Contact is not currently opted in." }).eq("id", recipientId);
      await db.rpc("refresh_campaign_stats", { p_campaign_id: campaignId });
      return;
    }
    if (campaign.status === "cancelled") {
      await db.from("campaign_recipients").update({ status: "cancelled", processing_started_at: null }).eq("id", recipientId);
      await db.rpc("refresh_campaign_stats", { p_campaign_id: campaignId });
      return;
    }

    const { data: template, error: templateError } = await db.from("templates").select("status,components").eq("id", campaign.template_id).single();
    if (templateError || !template) throw templateError || new Error("Template record not found.");
    if (template.status !== "APPROVED") throw new Error(`Template is no longer approved (current status: ${template.status}).`);

    const mapping = (campaign.variable_mapping || []) as string[];
    const parameters = mapping.map((key) => readContactValue(contact, key));
    if (parameters.some((value) => !value.trim())) throw new Error("A mapped contact field is empty. Check the contact data or campaign variable mapping.");
    const buttonMapping = (campaign.button_variable_mapping || []) as Array<{ buttonIndex: number; field: string }>;
    const buttonParameters = buttonMapping.map((item) => {
      const value = readContactValue(contact, item.field);
      if (!value.trim()) throw new Error(`The mapped CTA URL value for button ${item.buttonIndex + 1} is empty. Check the contact data or campaign mapping.`);
      return { index: item.buttonIndex, text: encodeURIComponent(value) };
    });

    // Re-check the queue row immediately before calling Meta. A contact deletion
    // cancels queued/processing recipient rows and clears contact_id in one DB transaction.
    const { data: sendGuard, error: sendGuardError } = await db.from("campaign_recipients")
      .select("contact_id,status")
      .eq("id", recipientId)
      .single();
    if (sendGuardError) throw sendGuardError;
    if (!sendGuard?.contact_id || sendGuard.status !== "processing") {
      await db.from("campaign_recipients").update({ status: "cancelled", processing_started_at: null, retry_after: null, error_message: "Contact was deleted before this message could be sent." }).eq("id", recipientId);
      await db.rpc("refresh_campaign_stats", { p_campaign_id: campaignId });
      return;
    }

    const headerFormat = String(((template.components as unknown as Array<Record<string, unknown>>).find((component) => component.type === "HEADER")?.format || "")).toUpperCase();
    const mediaFormat = ["IMAGE", "VIDEO", "DOCUMENT"].includes(headerFormat)
      ? headerFormat.toLowerCase() as "image" | "video" | "document"
      : null;
    const headerMedia = mediaFormat ? await resolveCampaignHeaderMedia(campaign, mediaFormat) : undefined;

    sendRequestInFlight = true;
    const result = await sendTemplateMessage({
      to: String(contact.phone),
      templateName: String(campaign.template_name),
      language: String(campaign.template_language),
      parameters,
      buttonParameters,
      headerMedia,
    });
    sendRequestInFlight = false;
    const wamid = result.messages?.[0]?.id;
    if (!wamid) {
      sendOutcomeUncertain = true;
      throw new Error("Meta returned success without a WhatsApp message ID. Delivery outcome cannot be confirmed; this recipient will not be retried automatically.");
    }

    const now = new Date().toISOString();
    const preview = `[Template] ${campaign.template_name}`;
    acceptedMessage = { wamid, sentAt: now };

    // Persist the accepted WAMID on the recipient before any secondary work.
    // The webhook can still update this recipient if message-history storage
    // or conversation creation subsequently fails.
    const { error: recipientUpdateError } = await db.from("campaign_recipients").update({ status: "sent", wamid, sent_at: now, processing_started_at: null, error_message: null }).eq("id", recipientId);
    if (recipientUpdateError) throw recipientUpdateError;

    const conversationId = await ensureConversation(String(contact.id), preview);
    const { error: messageError } = await db.from("messages").insert({
      conversation_id: conversationId,
      contact_id: contact.id,
      campaign_id: campaignId,
      recipient_id: recipientId,
      wamid,
      direction: "outbound",
      message_type: "template",
      body: preview,
      status: "sent",
      metadata: { template_name: campaign.template_name, language: campaign.template_language, parameters, button_parameters: buttonParameters, header_media_path: campaign.header_media_path || null, header_media_file_name: campaign.header_media_file_name || null },
      sent_at: now,
    });
    if (messageError) {
      // The recipient row is authoritative for campaign totals and webhook
      // correlation. Keep the actual Meta send marked as sent, and log the
      // missing conversation history for later repair.
      console.error(`[sent-with-history-warning] wamid=${wamid}:`, messageError);
    } else {
      try {
        await reconcileEarlyStatus(wamid, recipientId);
      } catch (reconcileError) {
        // Do not mark an externally accepted message as failed because the
        // optional local webhook-reconciliation pass encountered a DB error.
        console.error(`[early-status-reconciliation-warning] wamid=${wamid}:`, reconcileError);
      }
    }
    const { error: statsError } = await db.rpc("refresh_campaign_stats", { p_campaign_id: campaignId });
    if (statsError) console.error(`[stats-refresh-warning] campaign=${campaignId}:`, statsError);
    console.info(`[sent] campaign=${campaign.name} recipient=${contact.phone} wamid=${wamid}`);
  } catch (error) {
    if (acceptedMessage) {
      // Meta already accepted the message. Recover the recipient status rather
      // than retrying the external send and risking a duplicate to the customer.
      const { data: currentRecipient, error: currentRecipientError } = await db.from("campaign_recipients")
        .select("status,wamid").eq("id", recipientId).maybeSingle();
      if (currentRecipientError) console.error(`[accepted-message-state-lookup-failed] recipient=${recipientId}:`, currentRecipientError);
      const statusAlreadyAdvanced = currentRecipient && currentRecipient.wamid === acceptedMessage.wamid
        && ["sent", "delivered", "read", "failed"].includes(currentRecipient.status);
      if (!statusAlreadyAdvanced) {
        const { error: recoveryError } = await db.from("campaign_recipients").update({
          status: "sent",
          wamid: acceptedMessage.wamid,
          sent_at: acceptedMessage.sentAt,
          processing_started_at: null,
          error_message: null,
        }).eq("id", recipientId);
        if (recoveryError) console.error(`[accepted-message-recovery-failed] recipient=${recipientId} wamid=${acceptedMessage.wamid}:`, recoveryError);
      }
      try {
        await reconcileEarlyStatus(acceptedMessage.wamid, recipientId);
      } catch (reconcileError) {
        console.error(`[accepted-message-reconciliation-warning] recipient=${recipientId} wamid=${acceptedMessage.wamid}:`, reconcileError);
      }
      const { error: statsError } = await db.rpc("refresh_campaign_stats", { p_campaign_id: campaignId });
      if (statsError) console.error(`[accepted-message-stats-warning] campaign=${campaignId}:`, statsError);
      console.error(`[accepted-but-followup-failed] recipient=${recipientId} wamid=${acceptedMessage.wamid}; not retrying to avoid duplicate send:`, error);
      return;
    }
    const ambiguousProviderOutcome = sendOutcomeUncertain || (
      sendRequestInFlight && (!(error instanceof WhatsAppApiError) || (error.httpStatus || 0) >= 500)
    );
    if (ambiguousProviderOutcome) {
      const message = `${error instanceof Error ? error.message : "The connection ended before Meta confirmed the send."} — outcome unknown; verify in WhatsApp Manager before contacting this recipient again.`;
      const { error: unknownError } = await db.from("campaign_recipients").update({
        status: "unknown",
        processing_started_at: null,
        retry_after: null,
        error_message: message,
      }).eq("id", recipientId);
      if (unknownError) console.error(`[unknown-outcome-save-failed] recipient=${recipientId}:`, unknownError);
      else console.warn(`[unknown-outcome] campaign=${campaignId} recipient=${recipientId}: ${message}`);
    } else {
      const attempts = Number(recipient.attempt_count || 1);
      if (isRetryable(error) && attempts < 3) {
        const retryAt = new Date(Date.now() + attempts * 8000).toISOString();
        await db.from("campaign_recipients").update({ status: "queued", processing_started_at: null, retry_after: retryAt, error_message: `${error instanceof Error ? error.message : "Temporary API error"} — retry scheduled ${retryAt}` }).eq("id", recipientId);
        console.warn(`[retry] campaign=${campaignId} recipient=${recipientId} attempt=${attempts}:`, error);
      } else {
        const message = error instanceof Error ? error.message : "Unknown sending error.";
        await db.from("campaign_recipients").update({ status: "failed", processing_started_at: null, retry_after: null, error_message: message, failed_at: new Date().toISOString() }).eq("id", recipientId);
        console.error(`[failed] campaign=${campaignId} recipient=${recipientId}: ${message}`);
      }
    }
    await db.rpc("refresh_campaign_stats", { p_campaign_id: campaignId });
  }
}

async function recoverStaleManualSends() {
  if (Date.now() - lastManualSendRecoveryAt < 60_000) return;
  lastManualSendRecoveryAt = Date.now();
  const staleBefore = new Date(Date.now() - 30 * 60 * 1000).toISOString();
  const { error } = await db.from("messages").update({
    status: "unknown",
    error_message: "The sender stopped while this message was in progress. Verify WhatsApp Manager before attempting another send.",
  }).eq("direction", "outbound").eq("status", "sending").is("wamid", null).lt("created_at", staleBefore);
  if (error) console.error("Could not recover stale manual WhatsApp sends:", error);
}

async function main() {
  console.info(`Broadcast Desk worker started · batch=${batchSize} · poll=${pollInterval}ms`);
  while (!stopping) {
    try {
      await recoverStaleManualSends();
      const { data, error } = await db.rpc("claim_campaign_recipients", { p_limit: batchSize });
      if (error) throw error;
      const recipients = (data || []) as Array<Record<string, unknown>>;
      if (!recipients.length) {
        await sleep(pollInterval);
        continue;
      }
      // Sequential sending keeps throughput conservative and respects API throttling.
      for (const recipient of recipients) {
        if (stopping) break;
        await processRecipient(recipient);
        await sleep(350);
      }
    } catch (error) {
      console.error("Worker loop error:", error);
      await sleep(Math.max(pollInterval, 5000));
    }
  }
  console.info("Broadcast Desk worker stopped.");
}

process.on("SIGINT", () => { stopping = true; });
process.on("SIGTERM", () => { stopping = true; });
main().catch((error) => {
  console.error("Worker fatal error:", error);
  process.exitCode = 1;
});
