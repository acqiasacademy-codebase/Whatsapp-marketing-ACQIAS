import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

function verifySignature(rawBody: string, signature: string | null) {
  const secret = process.env.META_APP_SECRET;
  if (!secret || !signature?.startsWith("sha256=")) return false;
  const expected = createHmac("sha256", secret).update(rawBody).digest("hex");
  const supplied = signature.slice("sha256=".length);
  if (!/^[0-9a-f]{64}$/i.test(supplied) || expected.length !== supplied.length) return false;
  return timingSafeEqual(Buffer.from(expected, "hex"), Buffer.from(supplied, "hex"));
}

function toPhone(value: string) {
  const digits = value.replace(/\D/g, "");
  return digits.length >= 8 && digits.length <= 15 ? `+${digits}` : "";
}

function metaTimestamp(value?: string) {
  const milliseconds = Number(value) * 1000;
  const date = new Date(milliseconds);
  return value && Number.isFinite(milliseconds) && Number.isFinite(date.getTime())
    ? date.toISOString()
    : new Date().toISOString();
}

export async function GET(request: Request) {
  const url = new URL(request.url);
  const mode = url.searchParams.get("hub.mode");
  const token = url.searchParams.get("hub.verify_token");
  const challenge = url.searchParams.get("hub.challenge");
  if (mode === "subscribe" && token && token === process.env.WHATSAPP_WEBHOOK_VERIFY_TOKEN && challenge) {
    return new Response(challenge, { status: 200, headers: { "Content-Type": "text/plain" } });
  }
  return NextResponse.json({ error: "Webhook verification failed." }, { status: 403 });
}

export async function POST(request: Request) {
  const rawBody = await request.text();
  if (!verifySignature(rawBody, request.headers.get("x-hub-signature-256"))) {
    return NextResponse.json({ error: "Invalid webhook signature. Set META_APP_SECRET and configure the Meta app correctly." }, { status: 401 });
  }

  try {
    const payload = JSON.parse(rawBody) as {
      entry?: Array<{ changes?: Array<{ value?: { messages?: Array<Record<string, unknown>>; statuses?: Array<Record<string, unknown>>; contacts?: Array<Record<string, unknown>> } }> }>;
    };
    const db = createAdminClient();

    for (const entry of payload.entry || []) {
      for (const change of entry.changes || []) {
        const value = change.value || {};
        const profiles = new Map<string, string>();
        for (const person of value.contacts || []) {
          const waId = String(person.wa_id || "");
          const profile = person.profile as { name?: string } | undefined;
          const profileName = profile?.name?.trim();
          if (waId && profileName) profiles.set(waId, profileName);
        }

        for (const rawMessage of value.messages || []) {
          const message = rawMessage as {
            id?: string; from?: string; timestamp?: string; type?: string;
            text?: { body?: string };
            button?: { text?: string; payload?: string };
            interactive?: { button_reply?: { title?: string }; list_reply?: { title?: string } };
            image?: { caption?: string; mime_type?: string; id?: string };
            document?: { filename?: string; caption?: string; mime_type?: string; id?: string };
            video?: { caption?: string; mime_type?: string; id?: string };
          };
          if (!message.from || !message.id) continue;
          const { data: alreadyReceived, error: duplicateLookupError } = await db.from("messages").select("id").eq("wamid", message.id).maybeSingle();
          if (duplicateLookupError) throw duplicateLookupError;
          if (alreadyReceived) continue;
          const phone = toPhone(message.from);
          if (!phone) continue;
          const profileName = profiles.get(message.from);
          const { data: existingContact, error: lookupError } = await db.from("contacts")
            .select("id,name").eq("phone", phone).maybeSingle();
          if (lookupError) throw lookupError;
          const existingName = existingContact?.name?.trim();
          const hasOperatorName = Boolean(existingName && existingName !== "Unknown contact" && existingName !== "WhatsApp contact");
          const contactPayload = {
            phone,
            // Keep a name already imported/curated by the operator. Only use
            // Meta's profile name to fill an unknown contact name.
            name: hasOperatorName && existingName ? existingName : profileName || existingName || "WhatsApp contact",
          };
          const { data: contact, error: contactError } = await db.from("contacts")
            .upsert(contactPayload, { onConflict: "phone" })
            .select("id,phone,name").single();
          if (contactError || !contact) throw contactError || new Error("Could not save incoming contact.");

          let preview = message.text?.body || message.button?.text || message.interactive?.button_reply?.title || message.interactive?.list_reply?.title || "";
          if (!preview) {
            const type = message.type || "message";
            preview = message.image?.caption || message.document?.caption || message.video?.caption || `Received ${type}`;
          }
          // Honour explicit opt-out keywords sent by customers. A re-opt-in must
          // be collected through a separate consent process, not inferred here.
          const normalizedOptOut = preview.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, " ").replace(/\s+/g, " ").trim();
          const optOutWords = new Set(["stop", "stop all", "stopall", "unsubscribe", "unsubscribe all", "opt out", "optout", "cancel", "end", "quit"]);
          if (optOutWords.has(normalizedOptOut)) {
            const { error: optOutError } = await db.from("contacts").update({ opted_in: false, unsubscribed_at: new Date().toISOString(), opt_in_source: null, opted_in_at: null }).eq("id", contact.id);
            if (optOutError) throw optOutError;
          }

          const { data: existingConversation, error: existingError } = await db.from("conversations")
            .select("id").eq("contact_id", contact.id).maybeSingle();
          if (existingError) throw existingError;
          const messageTime = metaTimestamp(message.timestamp);
          let conversationId = existingConversation?.id;
          if (!conversationId) {
            const { data: created, error } = await db.from("conversations").insert({
              contact_id: contact.id,
              unread_count: 0,
              last_message_at: messageTime,
              last_message_preview: preview.slice(0, 180),
            }).select("id").single();
            if (error) throw error;
            conversationId = created.id;
          }

          const { error: messageError } = await db.from("messages").insert({
            conversation_id: conversationId,
            contact_id: contact.id,
            wamid: message.id,
            direction: "inbound",
            message_type: message.type || "unknown",
            body: preview,
            status: "received",
            metadata: rawMessage,
            created_at: messageTime,
          });
          // Meta retries webhooks. Do not increment unread counts for duplicate wamids.
          if (messageError?.code === "23505") continue;
          if (messageError) throw messageError;

          const { error: conversationUpdateError } = await db.rpc("increment_conversation_unread", {
            p_conversation_id: conversationId,
            p_message_time: messageTime,
            p_preview: preview.slice(0, 180),
          });
          if (conversationUpdateError) throw conversationUpdateError;
        }

        for (const rawStatus of value.statuses || []) {
          const status = rawStatus as {
            id?: string; status?: string; timestamp?: string;
            errors?: Array<{ title?: string; message?: string; code?: number }>;
          };
          if (!status.id || !status.status) continue;
          const eventTime = metaTimestamp(status.timestamp);
          const errorText = status.errors?.map((item) => item.message || item.title || `Meta error ${item.code || ""}`).join("; ") || null;
          const eventKey = createHash("md5")
            .update(`${status.id}|${status.status}|${status.timestamp || ""}`)
            .digest("hex");
          const { error: eventError } = await db.from("message_events").upsert({
            event_key: eventKey,
            wamid: status.id,
            status: status.status,
            payload: rawStatus,
          }, { onConflict: "event_key", ignoreDuplicates: true });
          if (eventError) throw eventError;
          const { error: applyStatusError } = await db.rpc("apply_whatsapp_status", {
            p_wamid: status.id,
            p_status: status.status,
            p_event_at: eventTime,
            p_error: errorText,
          });
          if (applyStatusError) throw applyStatusError;
        }
      }
    }
    return NextResponse.json({ ok: true });
  } catch (error) {
    console.error("WhatsApp webhook processing failed:", error);
    return NextResponse.json({ error: "Webhook processing failed." }, { status: 500 });
  }
}
