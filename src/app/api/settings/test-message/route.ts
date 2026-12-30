import { NextResponse } from "next/server";
import { createAdminClient, getAuthedAdmin } from "@/lib/supabase/server";
import { errorMessage, jsonError } from "@/lib/http";
import {
  getBodyVariableCount,
  isWhatsAppConfigured,
  sendTemplateMessage,
  type TemplateComponent,
} from "@/lib/whatsapp/client";
import { finalizeOutboundMessage, markOutboundMessageAfterError } from "@/lib/whatsapp/message-history";

export const dynamic = "force-dynamic";
export const maxDuration = 30;

type TestTemplate = {
  id: string;
  name: string;
  language: string;
  status: string;
  components: TemplateComponent[] | null;
};

function validateTemplate(components: TemplateComponent[]) {
  const bodyText = components.find((component) => component.type === "BODY")?.text || "";
  const header = components.find((component) => component.type === "HEADER");

  if (/\{\{\s*[^}\d][^}]*\}\}/.test(bodyText)) {
    return "This template uses named variables. The test sender currently supports numbered body variables such as {{1}}.";
  }
  if (header?.text && /\{\{[^}]+\}\}/.test(header.text)) {
    return "Dynamic header variables are not supported by the test sender yet.";
  }
  if (components.some((component) => component.type === "HEADER" && component.format && component.format !== "TEXT")) {
    return "The test sender currently supports text-header templates only. Choose a template without an image, video or document header.";
  }
  const buttons = components.find((component) => component.type === "BUTTONS") as (TemplateComponent & { buttons?: Array<{ url?: string }> }) | undefined;
  if (buttons?.buttons?.some((button) => button.url && /\{\{[^}]+\}\}/.test(button.url))) {
    return "Dynamic URL button variables are not supported by the test sender yet.";
  }
  if (components.some((component) => component.type && !["HEADER", "BODY", "FOOTER", "BUTTONS"].includes(component.type))) {
    return "This template contains a component type that the test sender does not support yet.";
  }
  return null;
}

export async function GET(request: Request) {
  try {
    const auth = await getAuthedAdmin();
    if (!auth) return jsonError("Unauthorized", 401);

    const url = new URL(request.url);
    const wamid = url.searchParams.get("wamid");
    if (wamid) {
      if (wamid.length > 255 || !wamid.startsWith("wamid.")) return jsonError("Invalid message reference.", 400);
      const { data, error } = await auth.db.from("messages")
        .select("wamid,status,error_message,sent_at,delivered_at,read_at,metadata")
        .eq("wamid", wamid)
        .eq("direction", "outbound")
        .maybeSingle();
      if (error) throw error;
      const metadata = data?.metadata as Record<string, unknown> | null;
      if (!data || metadata?.source !== "settings_test") return jsonError("Test message not found.", 404);
      return NextResponse.json({ message: data });
    }

    const [{ data: contacts, error: contactsError }, { data: templates, error: templatesError }] = await Promise.all([
      auth.db.from("contacts")
        .select("id,name,phone")
        .eq("opted_in", true)
        .is("unsubscribed_at", null)
        .order("name", { ascending: true })
        .limit(2000),
      auth.db.from("templates")
        .select("id,name,language,category,status,components")
        .eq("status", "APPROVED")
        .order("name", { ascending: true })
        .limit(500),
    ]);
    if (contactsError) throw contactsError;
    if (templatesError) throw templatesError;

    return NextResponse.json({ contacts: contacts || [], templates: templates || [] });
  } catch (error) {
    return jsonError(errorMessage(error), 500);
  }
}

export async function POST(request: Request) {
  let pendingMessageId = "";
  let db: ReturnType<typeof createAdminClient> | null = null;
  try {
    const auth = await getAuthedAdmin();
    if (!auth) return jsonError("Unauthorized", 401);
    db = auth.db;
    if (!isWhatsAppConfigured()) return jsonError("WhatsApp Cloud API credentials are incomplete.", 400);

    const body = await request.json().catch(() => null) as {
      contactId?: unknown;
      templateId?: unknown;
      parameters?: unknown;
      consentConfirmed?: unknown;
    } | null;
    if (!body || typeof body !== "object") return jsonError("The test message request is invalid.", 400);

    const contactId = typeof body.contactId === "string" ? body.contactId : "";
    const templateId = typeof body.templateId === "string" ? body.templateId : "";
    const parameters = Array.isArray(body.parameters) ? body.parameters.map((value) => String(value ?? "").trim()) : [];
    if (!contactId) return jsonError("Choose an opted-in contact.", 400);
    if (!templateId) return jsonError("Choose an approved template.", 400);
    if (body.consentConfirmed !== true) return jsonError("Confirm that the selected recipient has agreed to receive messages.", 400);

    const [{ data: contact, error: contactError }, { data: template, error: templateError }] = await Promise.all([
      auth.db.from("contacts").select("id,name,phone,opted_in,unsubscribed_at")
        .eq("id", contactId).eq("opted_in", true).is("unsubscribed_at", null).maybeSingle(),
      auth.db.from("templates").select("id,name,language,status,components")
        .eq("id", templateId).eq("status", "APPROVED").maybeSingle(),
    ]);
    if (contactError) throw contactError;
    if (templateError) throw templateError;
    if (!contact) return jsonError("This contact is not eligible. Select a contact with recorded WhatsApp consent.", 400);
    if (!template) return jsonError("The selected template is not approved or is no longer available. Sync templates and try again.", 400);

    const components = (template.components || []) as TemplateComponent[];
    const templateIssue = validateTemplate(components);
    if (templateIssue) return jsonError(templateIssue, 400);
    const variableCount = getBodyVariableCount(components);
    if (parameters.length !== variableCount || parameters.some((value) => !value)) return jsonError(`Enter all ${variableCount} required template variable(s).`, 400);
    if (parameters.some((value) => value.length > 1024)) return jsonError("Each template variable must be 1,024 characters or fewer.", 400);

    const phoneDigits = String(contact.phone || "").replace(/\D/g, "");
    if (phoneDigits.length < 8 || phoneDigits.length > 15) return jsonError("The selected contact has an invalid phone number. Include the country code and update the contact before testing.", 400);

    const bodyText = components.find((component) => component.type === "BODY")?.text || template.name;
    const preview = bodyText.replace(/\{\{\s*(\d+)\s*\}\}/g, (_match: string, index: string) => parameters[Number(index) - 1] || "").slice(0, 4096);
    const { data: pending, error: pendingError } = await auth.db.from("messages").insert({
      contact_id: contact.id,
      direction: "outbound",
      message_type: "template",
      body: preview || `Test message: ${template.name}`,
      status: "sending",
      metadata: {
        source: "settings_test",
        template_id: template.id,
        template_name: template.name,
        template_language: template.language,
      },
    }).select("id").single();
    if (pendingError || !pending) throw pendingError || new Error("Could not create the local test-message record. Nothing was sent.");
    pendingMessageId = pending.id;

    let response: Awaited<ReturnType<typeof sendTemplateMessage>>;
    try {
      response = await sendTemplateMessage({ to: phoneDigits, templateName: template.name, language: template.language, parameters });
    } catch (sendError) {
      try {
        const message = await markOutboundMessageAfterError(auth.db, pendingMessageId, sendError);
        return NextResponse.json({
          wamid: message.wamid,
          status: message.status,
          sent_at: message.sent_at,
          delivered_at: message.delivered_at,
          read_at: message.read_at,
          error_message: message.error_message,
          recipient: { name: contact.name, phone: contact.phone },
          template: { name: template.name, language: template.language },
        });
      } catch (persistError) {
        console.error("Test message send outcome could not be saved:", persistError);
        return NextResponse.json({ status: "unknown", warning: "The test send outcome is unknown. Do not resend until checked in WhatsApp Manager." }, { status: 202 });
      }
    }

    const wamid = response.messages?.[0]?.id;
    if (!wamid) {
      const { data: message, error: updateError } = await auth.db.from("messages").update({
        status: "unknown",
        error_message: "Meta returned no message ID. Verify the send in WhatsApp Manager before attempting another send.",
      }).eq("id", pendingMessageId)
        .select("id,status,error_message,sent_at,delivered_at,read_at,wamid").single();
      if (updateError || !message) throw updateError || new Error("Meta returned no message ID and the local outcome could not be updated.");
      return NextResponse.json({ ...message, recipient: { name: contact.name, phone: contact.phone }, template: { name: template.name, language: template.language } });
    }

    const sentAt = new Date().toISOString();
    let message;
    try {
      message = await finalizeOutboundMessage(auth.db, pendingMessageId, wamid, sentAt);
    } catch (persistError) {
      console.error(`Meta accepted test message ${wamid}, but its final state could not be saved:`, persistError);
      const { data: uncertain, error: uncertainError } = await auth.db.from("messages").update({
        wamid,
        status: "unknown",
        sent_at: sentAt,
        error_message: "Meta may have accepted this test message, but its delivery state could not be saved. Do not resend until verified.",
      }).eq("id", pendingMessageId)
        .select("id,status,error_message,sent_at,delivered_at,read_at,wamid").single();
      if (uncertainError || !uncertain) {
        return NextResponse.json({ status: "unknown", wamid, warning: "Meta accepted the request but local status could not be confirmed. Do not resend." }, { status: 202 });
      }
      message = uncertain;
    }

    return NextResponse.json({
      wamid: message.wamid,
      status: message.status,
      sent_at: message.sent_at,
      delivered_at: message.delivered_at,
      read_at: message.read_at,
      error_message: message.error_message,
      recipient: { name: contact.name, phone: contact.phone },
      template: { name: template.name, language: template.language },
    }, { status: 201 });
  } catch (error) {
    if (pendingMessageId && db) {
      try {
        const { data: uncertain } = await db.from("messages").update({
          status: "unknown",
          error_message: "The request was interrupted after the test message was recorded. Verify WhatsApp Manager before retrying.",
        }).eq("id", pendingMessageId).select("id,status,error_message,sent_at,delivered_at,read_at,wamid").single();
        if (uncertain) return NextResponse.json({ ...uncertain, warning: uncertain.error_message });
      } catch (persistError) {
        console.error("Could not persist interrupted test-message state:", persistError);
      }
      return NextResponse.json({ status: "unknown", warning: "The test send outcome is unknown. Do not resend until verified." }, { status: 202 });
    }
    return jsonError(errorMessage(error), 500);
  }
}
