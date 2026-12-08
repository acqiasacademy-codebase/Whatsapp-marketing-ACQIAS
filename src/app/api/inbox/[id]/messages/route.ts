import { NextResponse } from "next/server";
import { getAuthedAdmin } from "@/lib/supabase/server";
import { sendTextMessage } from "@/lib/whatsapp/client";
import { jsonError, errorMessage } from "@/lib/http";

export const maxDuration = 30;

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const auth = await getAuthedAdmin();
    if (!auth) return jsonError("Unauthorized", 401);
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
      auth.db.from("contacts").select("id,phone,name").eq("id", conversation.contact_id).single(),
      auth.db.from("messages").select("created_at").eq("conversation_id", id).eq("direction", "inbound").order("created_at", { ascending: false }).limit(1).maybeSingle(),
    ]);
    if (contactError || !contact) throw contactError || new Error("Contact not found.");
    if (inboundError) throw inboundError;
    const inboundAge = inbound?.created_at ? Date.now() - new Date(inbound.created_at).getTime() : Number.POSITIVE_INFINITY;
    if (!Number.isFinite(inboundAge) || inboundAge < 0 || inboundAge > 24 * 60 * 60 * 1000) {
      return jsonError("The 24-hour customer service window is closed. Start a new conversation with an approved template campaign instead.", 400);
    }

    const response = await sendTextMessage(contact.phone, text);
    const wamid = response.messages?.[0]?.id;
    if (!wamid) return jsonError("Meta did not return a message ID. Check the WhatsApp conversation before trying again.", 502);
    const sentAt = new Date().toISOString();
    const { data: message, error: insertError } = await auth.db.from("messages").insert({
      conversation_id: id,
      contact_id: contact.id,
      wamid,
      direction: "outbound",
      message_type: "text",
      body: text,
      status: "sent",
      sent_at: sentAt,
    }).select("id,direction,message_type,body,status,created_at,wamid").single();
    const { error: conversationUpdateError } = await auth.db.from("conversations").update({ last_message_at: sentAt, last_message_preview: text.slice(0, 180), updated_at: sentAt }).eq("id", id);
    if (conversationUpdateError) console.error("Message was accepted, but conversation preview update failed:", conversationUpdateError);
    if (insertError || !message) {
      // Meta has accepted the message. Do not return a generic failure that
      // encourages the operator to resend and potentially duplicate it.
      console.error(`WhatsApp accepted manual reply ${wamid}, but message-history persistence failed:`, insertError);
      return NextResponse.json({ accepted: true, wamid, sentAt, warning: "WhatsApp accepted the reply, but its local history could not be saved. Do not resend it." }, { status: 202 });
    }
    return NextResponse.json({ message });
  } catch (error) {
    return jsonError(errorMessage(error), 500);
  }
}
