import { NextResponse } from "next/server";
import { createAdminClient, getAuthedAdmin } from "@/lib/supabase/server";
import { getBodyVariableCount, isWhatsAppConfigured, sendTemplateMessage, type TemplateComponent } from "@/lib/whatsapp/client";
import { finalizeOutboundMessage, markOutboundMessageAfterError } from "@/lib/whatsapp/message-history";
import { errorMessage, jsonError } from "@/lib/http";

export const dynamic = "force-dynamic";
export const maxDuration = 30;

function validateTemplate(components: TemplateComponent[]) {
  const body = components.find((component) => component.type === "BODY")?.text || "";
  const header = components.find((component) => component.type === "HEADER");
  if (/\{\{\s*[^}\d][^}]*\}\}/.test(body)) return "Named variables are not supported. Use numbered placeholders such as {{1}}.";
  if (header?.text && /\{\{[^}]+\}\}/.test(header.text)) return "Dynamic header variables are not supported in Inbox replies yet.";
  if (components.some((component) => component.type === "HEADER" && component.format && component.format !== "TEXT")) return "This sender currently supports text-header templates only.";
  const buttons = components.find((component) => component.type === "BUTTONS") as (TemplateComponent & { buttons?: Array<{ url?: string }> }) | undefined;
  if (buttons?.buttons?.some((button) => button.url && /\{\{[^}]+\}\}/.test(button.url))) return "Dynamic URL button variables are not supported yet.";
  if (components.some((component) => component.type && !["HEADER", "BODY", "FOOTER", "BUTTONS"].includes(component.type))) return "This template includes a component type that is not supported yet.";
  return null;
}

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  let pendingMessageId = "";
  let db: ReturnType<typeof createAdminClient> | null = null;
  try {
    const auth = await getAuthedAdmin();
    if (!auth) return jsonError("Unauthorized", 401);
    db = auth.db;
    if (!isWhatsAppConfigured()) return jsonError("WhatsApp Cloud API credentials are incomplete.", 400);

    const { id } = await context.params;
    const body = await request.json().catch(() => null) as { templateId?: unknown; parameters?: unknown; consentConfirmed?: unknown } | null;
    if (!body || typeof body !== "object") return jsonError("The template message request is invalid.", 400);
    const templateId = typeof body.templateId === "string" ? body.templateId : "";
    const parameters = Array.isArray(body.parameters) ? body.parameters.map((value) => String(value ?? "").trim()) : [];
    if (!templateId) return jsonError("Choose an approved WhatsApp template.", 400);
    if (body.consentConfirmed !== true) return jsonError("Confirm that this contact has agreed to receive WhatsApp messages.", 400);

    const { data: conversation, error: conversationError } = await auth.db.from("conversations")
      .select("id,contact_id").eq("id", id).maybeSingle();
    if (conversationError) throw conversationError;
    if (!conversation) return jsonError("Conversation not found.", 404);
    const [{ data: contact, error: contactError }, { data: template, error: templateError }] = await Promise.all([
      auth.db.from("contacts").select("id,name,phone,opted_in,unsubscribed_at").eq("id", conversation.contact_id).maybeSingle(),
      auth.db.from("templates").select("id,name,language,status,components").eq("id", templateId).eq("status", "APPROVED").maybeSingle(),
    ]);
    if (contactError) throw contactError;
    if (templateError) throw templateError;
    if (!contact) return jsonError("Contact not found.", 404);
    if (contact.opted_in !== true || contact.unsubscribed_at) return jsonError("This contact has no active recorded WhatsApp consent. Do not send a marketing template to an opted-out contact.", 403);
    if (!template) return jsonError("The selected template is not approved or is no longer available. Sync templates and try again.", 400);

    const components = (template.components || []) as TemplateComponent[];
    const issue = validateTemplate(components);
    if (issue) return jsonError(issue, 400);
    const variableCount = getBodyVariableCount(components);
    if (parameters.length !== variableCount || parameters.some((value) => !value)) return jsonError(`Enter all ${variableCount} required template variable(s).`, 400);
    if (parameters.some((value) => value.length > 1024)) return jsonError("Each template variable must be 1,024 characters or fewer.", 400);

    const phoneDigits = String(contact.phone || "").replace(/\D/g, "");
    if (phoneDigits.length < 8 || phoneDigits.length > 15) return jsonError("The contact phone number is invalid. Update the contact with its country code first.", 400);
    const bodyText = components.find((component) => component.type === "BODY")?.text || template.name;
    const preview = bodyText.replace(/\{\{\s*(\d+)\s*\}\}/g, (_match: string, index: string) => parameters[Number(index) - 1] || "").slice(0, 4096);

    // Persist the pending message before contacting Meta so the conversation
    // retains an auditable record even when a send response is interrupted.
    const { data: pending, error: pendingError } = await auth.db.from("messages").insert({
      conversation_id: conversation.id,
      contact_id: contact.id,
      direction: "outbound",
      message_type: "template",
      body: preview,
      status: "sending",
      metadata: { template_name: template.name, language: template.language, parameters, source: "inbox_template" },
    }).select("id").single();
    if (pendingError || !pending) throw pendingError || new Error("Could not create the local template-message record. Nothing was sent.");
    pendingMessageId = pending.id;

    let response: Awaited<ReturnType<typeof sendTemplateMessage>>;
    try {
      response = await sendTemplateMessage({ to: phoneDigits, templateName: template.name, language: template.language, parameters });
    } catch (sendError) {
      try {
        const message = await markOutboundMessageAfterError(auth.db, pendingMessageId, sendError);
        return NextResponse.json({ message });
      } catch (persistError) {
        console.error("Template send outcome could not be saved:", persistError);
        return NextResponse.json({ accepted: true, outcome: "unknown", messageId: pendingMessageId, warning: "The template send outcome is unknown. Do not resend until checked in WhatsApp Manager." }, { status: 202 });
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
      console.error(`Meta accepted Inbox template ${wamid}, but its final state could not be saved:`, persistError);
      const { data: uncertain, error: uncertainError } = await auth.db.from("messages").update({
        wamid,
        status: "unknown",
        sent_at: sentAt,
        error_message: "Meta may have accepted this template, but its delivery state could not be saved. Do not resend until verified.",
      }).eq("id", pendingMessageId)
        .select("id,direction,message_type,body,status,created_at,wamid,error_message").single();
      if (uncertainError || !uncertain) return NextResponse.json({ accepted: true, outcome: "unknown", messageId: pendingMessageId, wamid, sentAt, warning: "Meta accepted the request, but local status could not be confirmed. Do not resend." }, { status: 202 });
      message = uncertain;
    }

    const { error: conversationUpdateError } = await auth.db.from("conversations").update({
      last_message_at: sentAt,
      last_message_preview: preview.slice(0, 180),
      updated_at: sentAt,
    }).eq("id", conversation.id);
    if (conversationUpdateError) console.error("Template was recorded, but conversation preview update failed:", conversationUpdateError);
    return NextResponse.json({ message });
  } catch (error) {
    if (pendingMessageId && db) {
      try {
        const { data: uncertain } = await db.from("messages").update({
          status: "unknown",
          error_message: "The request was interrupted after the template message was recorded. Verify WhatsApp Manager before retrying.",
        }).eq("id", pendingMessageId)
          .select("id,direction,message_type,body,status,created_at,wamid,error_message").single();
        if (uncertain) return NextResponse.json({ message: uncertain });
      } catch (persistError) {
        console.error("Could not persist interrupted template send state:", persistError);
      }
      return NextResponse.json({ accepted: true, outcome: "unknown", messageId: pendingMessageId, warning: "The template send outcome is unknown. Do not resend until verified." }, { status: 202 });
    }
    return jsonError(errorMessage(error), 500);
  }
}
