import { NextResponse } from "next/server";
import { getAuthedAdmin } from "@/lib/supabase/server";
import { getBodyVariableCount, sendTemplateMessage, type TemplateComponent } from "@/lib/whatsapp/client";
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
  try {
    const auth = await getAuthedAdmin();
    if (!auth) return jsonError("Unauthorized", 401);
    const { id } = await context.params;
    const body = await request.json().catch(() => null) as { templateId?: unknown; parameters?: unknown; consentConfirmed?: unknown } | null;
    if (!body || typeof body !== "object") return jsonError("The template message request is invalid.", 400);
    const templateId = typeof body.templateId === "string" ? body.templateId : "";
    const parameters = Array.isArray(body.parameters) ? body.parameters.map((value) => String(value ?? "").trim()) : [];
    if (!templateId) return jsonError("Choose an approved WhatsApp template.", 400);
    if (body.consentConfirmed !== true) return jsonError("Confirm that this contact has agreed to receive WhatsApp messages.", 400);

    const { data: conversation, error: conversationError } = await auth.db.from("conversations").select("id,contact_id").eq("id", id).maybeSingle();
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
    const response = await sendTemplateMessage({ to: phoneDigits, templateName: template.name, language: template.language, parameters });
    const wamid = response.messages?.[0]?.id;
    if (!wamid) return jsonError("Meta did not return a message ID. Check WhatsApp Manager before trying again.", 502);

    const sentAt = new Date().toISOString();
    const bodyText = components.find((component) => component.type === "BODY")?.text || template.name;
    const preview = bodyText.replace(/\{\{\s*(\d+)\s*\}\}/g, (_match: string, index: string) => parameters[Number(index) - 1] || "").slice(0, 4096);
    const { data: message, error: insertError } = await auth.db.from("messages").insert({
      conversation_id: conversation.id,
      contact_id: contact.id,
      wamid,
      direction: "outbound",
      message_type: "template",
      body: preview,
      status: "sent",
      metadata: { template_name: template.name, language: template.language, parameters, source: "inbox_template" },
      sent_at: sentAt,
    }).select("id,direction,message_type,body,status,created_at,wamid,error_message").single();
    const { error: conversationUpdateError } = await auth.db.from("conversations").update({ last_message_at: sentAt, last_message_preview: preview.slice(0, 180), updated_at: sentAt }).eq("id", conversation.id);
    if (conversationUpdateError) console.error("WhatsApp accepted a template reply, but conversation preview update failed:", conversationUpdateError);
    if (insertError || !message) {
      console.error(`WhatsApp accepted Inbox template ${wamid}, but local history persistence failed:`, insertError);
      return NextResponse.json({ accepted: true, wamid, sentAt, warning: "WhatsApp accepted the template, but local history could not be saved. Do not resend it." }, { status: 202 });
    }
    return NextResponse.json({ message });
  } catch (error) {
    return jsonError(errorMessage(error), 500);
  }
}
