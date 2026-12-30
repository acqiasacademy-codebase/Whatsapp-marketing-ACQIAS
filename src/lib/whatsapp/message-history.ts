import { createAdminClient } from "@/lib/supabase/server";
import { WhatsAppApiError } from "@/lib/whatsapp/client";

type AdminDb = ReturnType<typeof createAdminClient>;

function metaEventTime(payload: unknown, fallback: string) {
  const timestamp = (payload as { timestamp?: string } | null)?.timestamp;
  if (!timestamp || !/^\d+$/.test(timestamp)) return fallback;
  const date = new Date(Number(timestamp) * 1000);
  return Number.isNaN(date.getTime()) ? fallback : date.toISOString();
}

/**
 * Persist Meta's send result against the already-created local message row.
 * Status webhooks can arrive before the response is saved, so apply any early
 * events after associating the WhatsApp message ID with this row.
 */
export async function finalizeOutboundMessage(
  db: AdminDb,
  messageId: string,
  wamid: string,
  sentAt: string,
) {
  const { error: linkError } = await db.from("messages").update({
    wamid,
    status: "sent",
    sent_at: sentAt,
    error_message: null,
  }).eq("id", messageId);
  if (linkError) throw linkError;

  const { data: events, error: eventError } = await db.from("message_events")
    .select("status,payload,received_at")
    .eq("wamid", wamid)
    .order("received_at", { ascending: true })
    .limit(50);

  if (eventError) throw eventError;
  for (const event of events || []) {
    const eventStatus = String(event.status || "");
    if (!["sent", "delivered", "read", "failed"].includes(eventStatus)) continue;
    const payload = event.payload as { errors?: Array<{ message?: string; title?: string; code?: number }> } | null;
    const detail = payload?.errors?.map((item) => item.message || item.title || `Meta error ${item.code || ""}`).join("; ") || null;
    const { error: applyError } = await db.rpc("apply_whatsapp_status", {
      p_wamid: wamid,
      p_status: eventStatus,
      p_event_at: metaEventTime(event.payload, event.received_at || sentAt),
      p_error: detail,
    });
    if (applyError) throw applyError;
  }

  const { data: message, error: readError } = await db.from("messages")
    .select("id,direction,message_type,body,status,created_at,wamid,error_message,sent_at,delivered_at,read_at")
    .eq("id", messageId)
    .single();
  if (readError || !message) throw readError || new Error("Saved WhatsApp message could not be reloaded.");
  return message;
}

/**
 * A Meta 4xx response is a confirmed rejection. Network failures and 5xx
 * responses are ambiguous: Meta may have accepted the send before the response
 * was lost, so the message must not be automatically retried.
 */
export async function markOutboundMessageAfterError(
  db: AdminDb,
  messageId: string,
  error: unknown,
) {
  const httpStatus = error instanceof WhatsAppApiError ? error.httpStatus : undefined;
  const confirmedRejection = typeof httpStatus === "number" && httpStatus >= 400 && httpStatus < 500;
  const status = confirmedRejection ? "failed" : "unknown";
  const detail = error instanceof Error ? error.message : "WhatsApp send outcome could not be confirmed.";
  const errorMessage = confirmedRejection
    ? detail
    : `${detail} The send outcome is unknown. Check WhatsApp Manager before attempting another send.`;

  const { data: message, error: updateError } = await db.from("messages").update({
    status,
    error_message: errorMessage,
  }).eq("id", messageId)
    .select("id,direction,message_type,body,status,created_at,wamid,error_message,sent_at,delivered_at,read_at")
    .single();
  if (updateError || !message) throw updateError || new Error("Could not save the WhatsApp send outcome.");
  return message;
}
