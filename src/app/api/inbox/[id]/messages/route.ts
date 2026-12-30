import { NextResponse } from "next/server";
import { createAdminClient, getAuthedAdmin } from "@/lib/supabase/server";
import { isWhatsAppConfigured, sendTextMessage } from "@/lib/whatsapp/client";
import { finalizeOutboundMessage, markOutboundMessageAfterError } from "@/lib/whatsapp/message-history";
import { jsonError, errorMessage } from "@/lib/http";

export const maxDuration = 30;

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  let pendingMessageId = "";
  let db: ReturnType<typeof createAdminClient> | null = null;
  try {
    const auth = await getAuthedAdmin();
    if (!auth) return jsonError("Unauthorized", 401);
    db = auth.db;
    if (!isWhatsAppConfigured()) return jsonError("WhatsApp Cloud API credentials are incomplete.", 400);

    const { id } = await context.params;
    const body = await request.json().catch(() => null) as { text?: unknown } | null;
    if (!body || typeof body !== "object") return jsonError("The message request is invalid.", 400);
    const text = String(body.text || "").trim();
    if (!text) return jsonError("Write a message first.");
    if (text.length > 4096) return jsonError("Message is too long. Keep it under 4,096 characters.");

    const { data: conversation, error: conversationError } = await auth.db.from("conversations")
      .select("id,contact_id").eq("id", id).single();
    if (conversationError || !conversation) return jsonError("Conversation not found.", 404);
    const [{ data: contact, error: contactError }, { data: inbound, error: inboundError }] = await Promise.all([
      auth.db.from("contacts").select("id,phone,unsubscribed_at").eq("id", conversation.contact_id).single(),
      auth.db.from("messages").select("created_at").eq("conversation_id", id).eq("direction", "inbound").order("created_at", { ascending: false }).limit(1).maybeSingle(),
    ]);
    if (contactError || !contact) throw contactError || new Error("Contact not found.");
    if (inboundError) throw inboundError;
    if (contact.unsubscribed_at) {
      return jsonError("This contact has opted out. Do not send another message unless they provide fresh consent through your approved process.", 403);
    }
    if (!inbound?.created_at) {
      return jsonError("No inbound WhatsApp message is recorded for this conversation. The 24-hour reply window cannot open until the customer messages your business. Check that the Meta webhook is receiving and saving inbound messages.", 400);
    }
    const inboundTimestamp = new Date(inbound.created_at).getTime();
    const inboundAge = Date.now() - inboundTimestamp;
    if (!Number.isFinite(inboundTimestamp) || inboundAge < 0) {
      return jsonError("The latest customer-message timestamp is invalid. Refresh the inbox and check the saved inbound message record.", 400);
    }
    if (inboundAge >= 24 * 60 * 60 * 1000) {
      const lastCustomerMessage = new Date(inboundTimestamp).toISOString();
      return jsonError(`The 24-hour WhatsApp customer-service window closed after the customer's last message at ${lastCustomerMessage}. Use an approved template if this contact has active recorded consent, or wait for the customer to message again.`, 409);
    }

    const phoneDigits = String(contact.phone || "").replace(/\D/g, "");
    if (phoneDigits.length < 8 || phoneDigits.length > 15) return jsonError("The contact phone number is invalid. Update it with a country code before sending.", 400);

    // Save first. If Meta accepts the request but the response is interrupted,
    // the local history still contains an explicit, non-retryable send record.
    const { data: pending, error: pendingError } = await auth.db.from("messages").insert({
      conversation_id: id,
      contact_id: contact.id,
      direction: "outbound",
      message_type: "text",
      body: text,
      status: "sending",
      metadata: { source: "inbox_manual" },
    }).select("id").single();
    if (pendingError || !pending) throw pendingError || new Error("Could not create the local message record. Nothing was sent.");
    pendingMessageId = pending.id;

    let response: Awaited<ReturnType<typeof sendTextMessage>>;
    try {
      response = await sendTextMessage(phoneDigits, text);
    } catch (sendError) {
      try {
        const message = await markOutboundMessageAfterError(auth.db, pendingMessageId, sendError);
        return NextResponse.json({ message });
      } catch (persistError) {
        console.error("WhatsApp send failed or timed out, and its outcome could not be saved:", persistError);
        return NextResponse.json({
          accepted: true,
          outcome: "unknown",
          messageId: pendingMessageId,
          warning: "The send outcome could not be confirmed. Do not resend until this message has been checked in WhatsApp Manager.",
        }, { status: 202 });
      }
    }

    const wamid = response.messages?.[0]?.id;
    if (!wamid) {
      const { data: message, error: updateError } = await auth.db.from("messages").update({
        status: "unknown",
        error_message: "Meta returned no message ID. Verify the send in WhatsApp Manager before attempting another send.",
      }).eq("id", pendingMessageId)
        .select("id,direction,message_type,body,status,created_at,wamid,error_message").single();
      if (updateError || !message) throw updateError || new Error("Meta returned no message ID and the local outcome could not be updated.");
      return NextResponse.json({ message });
    }

    const sentAt = new Date().toISOString();
    let message;
    try {
      message = await finalizeOutboundMessage(auth.db, pendingMessageId, wamid, sentAt);
    } catch (persistError) {
      console.error(`Meta accepted manual reply ${wamid}, but its final state could not be saved:`, persistError);
      const { data: uncertain, error: uncertainError } = await auth.db.from("messages").update({
        wamid,
        status: "unknown",
        sent_at: sentAt,
        error_message: "Meta may have accepted this reply, but delivery state could not be saved. Do not resend until verified.",
      }).eq("id", pendingMessageId)
        .select("id,direction,message_type,body,status,created_at,wamid,error_message").single();
      if (uncertainError || !uncertain) {
        return NextResponse.json({ accepted: true, outcome: "unknown", messageId: pendingMessageId, wamid, sentAt, warning: "Meta accepted the request, but local status could not be confirmed. Do not resend." }, { status: 202 });
      }
      message = uncertain;
    }

    const { error: conversationUpdateError } = await auth.db.from("conversations").update({
      last_message_at: sentAt,
      last_message_preview: text.slice(0, 180),
      updated_at: sentAt,
    }).eq("id", id);
    if (conversationUpdateError) console.error("Message was recorded, but conversation preview update failed:", conversationUpdateError);
    return NextResponse.json({ message });
  } catch (error) {
    if (pendingMessageId && db) {
      try {
        const { data: uncertain } = await db.from("messages").update({
          status: "unknown",
          error_message: "The request was interrupted after the message was recorded. Verify WhatsApp Manager before retrying.",
        }).eq("id", pendingMessageId)
          .select("id,direction,message_type,body,status,created_at,wamid,error_message").single();
        if (uncertain) return NextResponse.json({ message: uncertain });
      } catch (persistError) {
        console.error("Could not persist interrupted WhatsApp send state:", persistError);
      }
      return NextResponse.json({ accepted: true, outcome: "unknown", messageId: pendingMessageId, warning: "The send outcome is unknown. Do not resend until verified in WhatsApp Manager." }, { status: 202 });
    }
    return jsonError(errorMessage(error), 500);
  }
}
