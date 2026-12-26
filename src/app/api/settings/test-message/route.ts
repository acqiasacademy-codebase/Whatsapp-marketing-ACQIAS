import { NextResponse } from "next/server";
import { getAuthedAdmin } from "@/lib/supabase/server";
import { errorMessage, jsonError } from "@/lib/http";
import {
  getBodyVariableCount,
  isWhatsAppConfigured,
  sendTemplateMessage,
  type TemplateComponent,
} from "@/lib/whatsapp/client";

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
  try {
    const auth = await getAuthedAdmin();
    if (!auth) return jsonError("Unauthorized", 401);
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
    const parameters = Array.isArray(body.parameters)
      ? body.parameters.map((value) => String(value ?? "").trim())
      : [];

    if (!contactId) return jsonError("Choose an opted-in contact.", 400);
    if (!templateId) return jsonError("Choose an approved template.", 400);
    if (body.consentConfirmed !== true) return jsonError("Confirm that the selected recipient has agreed to receive WhatsApp messages.", 400);

    const [{ data: contact, error: contactError }, { data: template, error: templateError }] = await Promise.all([
      auth.db.from("contacts")
        .select("id,name,phone,opted_in,unsubscribed_at")
        .eq("id", contactId)
        .eq("opted_in", true)
        .is("unsubscribed_at", null)
        .maybeSingle(),
      auth.db.from("templates")
        .select("id,name,language,status,components")
        .eq("id", templateId)
        .eq("status", "APPROVED")
        .maybeSingle(),
    ]);
    if (contactError) throw contactError;
    if (templateError) throw templateError;
    if (!contact) return jsonError("This contact is not eligible. Select a contact with recorded WhatsApp consent.", 400);
    if (!template) return jsonError("The selected template is not approved or is no longer available. Sync templates and try again.", 400);

    const components = (template.components || []) as TemplateComponent[];
    const templateIssue = validateTemplate(components);
    if (templateIssue) return jsonError(templateIssue, 400);

    const variableCount = getBodyVariableCount(components);
    if (parameters.length !== variableCount || parameters.some((value) => !value)) {
      return jsonError(`Enter all ${variableCount} required template variable(s).`, 400);
    }
    if (parameters.some((value) => value.length > 1024)) {
      return jsonError("Each template variable must be 1,024 characters or fewer.", 400);
    }

    const phoneDigits = String(contact.phone || "").replace(/\D/g, "");
    if (phoneDigits.length < 8 || phoneDigits.length > 15) {
      return jsonError("The selected contact has an invalid phone number. Include the country code and update the contact before testing.", 400);
    }

    const response = await sendTemplateMessage({
      to: phoneDigits,
      templateName: template.name,
      language: template.language,
      parameters,
    });
    const wamid = response.messages?.[0]?.id;
    if (!wamid) {
      return jsonError("Meta did not return a message ID. Check WhatsApp Manager before trying again.", 502);
    }

    const sentAt = new Date().toISOString();
    const bodyText = components.find((component) => component.type === "BODY")?.text || template.name;
    const preview = bodyText.replace(/\{\{\s*(\d+)\s*\}\}/g, (_match: string, index: string) => parameters[Number(index) - 1] || "").slice(0, 4096);
    const { error: saveError } = await auth.db.from("messages").insert({
      contact_id: contact.id,
      wamid,
      direction: "outbound",
      message_type: "template",
      body: preview || `Test message: ${template.name}`,
      status: "sent",
      sent_at: sentAt,
      metadata: {
        source: "settings_test",
        template_id: template.id,
        template_name: template.name,
        template_language: template.language,
      },
    });

    if (saveError) {
      console.error("WhatsApp accepted a test message, but its status record could not be saved:", saveError);
      return NextResponse.json({
        accepted: true,
        wamid,
        status: "sent",
        sent_at: sentAt,
        warning: "Meta accepted the test message, but delivery tracking could not be saved. Do not resend it yet.",
      }, { status: 202 });
    }

    // A fast webhook can arrive between Meta accepting the send and this row being saved.
    // Reapply any status events already recorded for this message so the test result is accurate.
    const { data: earlyEvents, error: eventLookupError } = await auth.db.from("message_events")
      .select("status,payload,received_at")
      .eq("wamid", wamid)
      .order("received_at", { ascending: true })
      .limit(20);
    let finalStatus = "sent";
    let deliveredAt: string | null = null;
    let readAt: string | null = null;
    let deliveryError: string | null = null;

    if (!eventLookupError) {
      const priority: Record<string, number> = { received: 0, sent: 1, delivered: 2, read: 3, failed: 4 };
      for (const event of earlyEvents || []) {
        const nextStatus = String(event.status || "");
        const previousPriority = priority[finalStatus] ?? -1;
        const nextPriority = priority[nextStatus] ?? -1;
        if (nextPriority < previousPriority || (nextStatus === "failed" && ["delivered", "read"].includes(finalStatus))) continue;

        finalStatus = nextStatus;
        if (nextStatus === "delivered") deliveredAt = event.received_at;
        if (nextStatus === "read") readAt = event.received_at;
        if (nextStatus === "failed") {
          const eventPayload = event.payload as { errors?: Array<{ message?: string; title?: string; code?: number }> } | null;
          deliveryError = eventPayload?.errors?.map((item) => item.message || item.title || `Meta error ${item.code || ""}`).join("; ") || null;
        }
      }

      if (finalStatus !== "sent") {
        const statusUpdates: Record<string, string | null> = { status: finalStatus };
        if (deliveredAt) statusUpdates.delivered_at = deliveredAt;
        if (readAt) statusUpdates.read_at = readAt;
        if (finalStatus === "failed") statusUpdates.error_message = deliveryError;
        const { error: statusUpdateError } = await auth.db.from("messages").update(statusUpdates).eq("wamid", wamid);
        if (statusUpdateError) console.error("Could not reconcile an early test-message status event:", statusUpdateError);
      }
    }

    return NextResponse.json({
      accepted: true,
      wamid,
      status: finalStatus,
      sent_at: sentAt,
      delivered_at: deliveredAt,
      read_at: readAt,
      error_message: deliveryError,
      recipient: { name: contact.name, phone: contact.phone },
      template: { name: template.name, language: template.language },
    }, { status: 201 });
  } catch (error) {
    return jsonError(errorMessage(error), 500);
  }
}
