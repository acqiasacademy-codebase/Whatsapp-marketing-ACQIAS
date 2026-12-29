import dotenv from "dotenv";
import { createClient } from "@supabase/supabase-js";
import { readContactValue, sendTemplateMessage, WhatsAppApiError } from "../src/lib/whatsapp/client";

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

async function processRecipient(recipient: Record<string, unknown>) {
  const recipientId = String(recipient.id);
  const campaignId = String(recipient.campaign_id);
  // Once Meta returns a WAMID, the message has been accepted. Never mark it
  // failed or retry it just because later local persistence needs recovery.
  let acceptedMessage: { wamid: string; sentAt: string } | null = null;
  try {
    if (!recipient.contact_id) {
      await db.from("campaign_recipients").update({ status: "cancelled", processing_started_at: null, retry_after: null, error_message: "Contact was deleted before this message could be sent." }).eq("id", recipientId);
      await db.rpc("refresh_campaign_stats", { p_campaign_id: campaignId });
      return;
    }

    const [contactResult, campaignResult] = await Promise.all([
      db.from("contacts").select("id,name,phone,email,opted_in,unsubscribed_at,custom_fields").eq("id", recipient.contact_id).single(),
      db.from("campaigns").select("id,name,template_name,template_language,variable_mapping,button_variable_mapping,template_id,status,header_media_url").eq("id", campaignId).single(),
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

    const result = await sendTemplateMessage({
      to: String(contact.phone),
      templateName: String(campaign.template_name),
      language: String(campaign.template_language),
      parameters,
      buttonParameters,
      ...(campaign.header_media_url ? {
        headerMedia: {
          type: String(((template.components as unknown as Array<Record<string, unknown>>).find((component) => component.type === "HEADER")?.format || "IMAGE")).toLowerCase() as "image" | "video" | "document",
          link: String(campaign.header_media_url),
        },
      } : {}),
    });
    const wamid = result.messages?.[0]?.id;
    if (!wamid) throw new Error("Meta accepted the request without returning a message ID.");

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
      metadata: { template_name: campaign.template_name, language: campaign.template_language, parameters, button_parameters: buttonParameters, header_media_url: campaign.header_media_url || null },
      sent_at: now,
    });
    if (messageError) {
      // The recipient row is authoritative for campaign totals and webhook
      // correlation. Keep the actual Meta send marked as sent, and log the
      // missing conversation history for later repair.
      console.error(`[sent-with-history-warning] wamid=${wamid}:`, messageError);
    }
    const { error: statsError } = await db.rpc("refresh_campaign_stats", { p_campaign_id: campaignId });
    if (statsError) console.error(`[stats-refresh-warning] campaign=${campaignId}:`, statsError);
    console.info(`[sent] campaign=${campaign.name} recipient=${contact.phone} wamid=${wamid}`);
  } catch (error) {
    if (acceptedMessage) {
      // Meta already accepted the message. Recover the recipient status rather
      // than retrying the external send and risking a duplicate to the customer.
      const { error: recoveryError } = await db.from("campaign_recipients").update({
        status: "sent",
        wamid: acceptedMessage.wamid,
        sent_at: acceptedMessage.sentAt,
        processing_started_at: null,
        error_message: null,
      }).eq("id", recipientId);
      if (recoveryError) console.error(`[accepted-message-recovery-failed] recipient=${recipientId} wamid=${acceptedMessage.wamid}:`, recoveryError);
      const { error: statsError } = await db.rpc("refresh_campaign_stats", { p_campaign_id: campaignId });
      if (statsError) console.error(`[accepted-message-stats-warning] campaign=${campaignId}:`, statsError);
      console.error(`[accepted-but-followup-failed] recipient=${recipientId} wamid=${acceptedMessage.wamid}; not retrying to avoid duplicate send:`, error);
      return;
    }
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
    await db.rpc("refresh_campaign_stats", { p_campaign_id: campaignId });
  }
}

async function main() {
  console.info(`Broadcast Desk worker started · batch=${batchSize} · poll=${pollInterval}ms`);
  while (!stopping) {
    try {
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
