import { NextResponse } from "next/server";
import { getAuthedAdmin } from "@/lib/supabase/server";
import { getBodyVariableCount, type TemplateComponent } from "@/lib/whatsapp/client";
import { jsonError, errorMessage } from "@/lib/http";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function GET() {
  try {
    const auth = await getAuthedAdmin();
    if (!auth) return jsonError("Unauthorized", 401);
    const { data, error } = await auth.db
      .from("campaigns")
      .select("id,name,status,total_recipients,sent_count,delivered_count,read_count,failed_count,created_at,started_at,completed_at,template_name")
      .order("created_at", { ascending: false }).limit(200);
    if (error) throw error;
    return NextResponse.json({ campaigns: data || [] });
  } catch (error) {
    return jsonError(errorMessage(error), 500);
  }
}

export async function POST(request: Request) {
  try {
    const auth = await getAuthedAdmin();
    if (!auth) return jsonError("Unauthorized", 401);
    const body = await request.json().catch(() => null) as Record<string, unknown> | null;
    if (!body) return jsonError("The campaign request is invalid.");
    const name = String(body.name || "").trim();
    const templateId = String(body.templateId || "");
    const mapping: string[] = Array.isArray(body.variableMapping)
      ? (body.variableMapping as unknown[]).map((value: unknown) => String(value ?? "").trim())
      : [];
    if (!name) return jsonError("Add a campaign name.");
    if (name.length > 80) return jsonError("Campaign names must be 80 characters or fewer.");
    if (!templateId) return jsonError("Choose an approved WhatsApp template.");

    const { data: template, error: templateError } = await auth.db.from("templates")
      .select("id,name,language,status,components,category")
      .eq("id", templateId).single();
    if (templateError || !template) return jsonError("The selected template could not be found.");
    if (template.status !== "APPROVED") return jsonError("Only approved templates can be used in a campaign.");
    const components = (template.components || []) as TemplateComponent[];
    const bodyText = components.find((component) => component.type === "BODY")?.text || "";
    const header = components.find((component) => component.type === "HEADER");
    if (/\{\{\s*[^}\d][^}]*\}\}/.test(bodyText)) {
      return jsonError("This first version supports numbered template variables such as {{1}} in the body. Named variables are not supported yet.");
    }
    if (header?.text && /\{\{[^}]+\}\}/.test(header.text)) {
      return jsonError("Dynamic header variables are not supported yet. Use a template with a static text header or no header.");
    }
    const bodyVariableCount = getBodyVariableCount(components);
    if (mapping.length !== bodyVariableCount || mapping.some((value) => !value)) {
      return jsonError(`Map all ${bodyVariableCount} body variable(s) before starting this campaign.`);
    }
    const unsupportedHeader = components.some((component) => component.type === "HEADER" && component.format && component.format !== "TEXT");
    if (unsupportedHeader) return jsonError("This first version supports text-header templates only. Choose a text template without an image, video or document header.");
    const buttons = components.find((component) => component.type === "BUTTONS") as (TemplateComponent & { buttons?: Array<{ url?: string }> }) | undefined;
    if (buttons?.buttons?.some((button) => button.url && /\{\{[^}]+\}\}/.test(button.url))) {
      return jsonError("Dynamic URL button variables are not supported yet. Choose a template with static buttons.");
    }
    if (components.some((component) => component.type && !["HEADER", "BODY", "FOOTER", "BUTTONS"].includes(component.type))) {
      return jsonError("This template uses a component type that is not supported in this first version.");
    }

    const { data: created, error: createError } = await auth.db.from("campaigns").insert({
      name,
      template_id: template.id,
      template_name: template.name,
      template_language: template.language,
      variable_mapping: mapping,
      audience: { type: "all_opted_in" },
      status: "draft",
    }).select("id").single();
    if (createError || !created) throw createError || new Error("Could not create campaign.");

    const recipients: Array<{ campaign_id: string; contact_id: string; phone: string }> = [];
    let offset = 0;
    const pageSize = 1000;
    while (true) {
      const { data: contacts, error: contactsError } = await auth.db.from("contacts")
        .select("id,phone")
        .eq("opted_in", true)
        .is("unsubscribed_at", null)
        .order("created_at", { ascending: true })
        .order("id", { ascending: true })
        .range(offset, offset + pageSize - 1);
      if (contactsError) throw contactsError;
      if (!contacts?.length) break;
      contacts.forEach((contact: { id: string; phone: string }) => recipients.push({ campaign_id: created.id, contact_id: contact.id, phone: contact.phone }));
      if (contacts.length < pageSize) break;
      offset += pageSize;
    }

    if (!recipients.length) {
      await auth.db.from("campaigns").delete().eq("id", created.id);
      return jsonError("There are no contacts with recorded WhatsApp marketing consent. Import contacts and confirm consent before sending.");
    }

    for (let i = 0; i < recipients.length; i += 500) {
      const { error: recipientError } = await auth.db.from("campaign_recipients").insert(recipients.slice(i, i + 500));
      if (recipientError) {
        await auth.db.from("campaigns").delete().eq("id", created.id);
        throw recipientError;
      }
    }
    const { error: updateError } = await auth.db.from("campaigns").update({ total_recipients: recipients.length, status: "queued" }).eq("id", created.id);
    if (updateError) {
      await auth.db.from("campaigns").delete().eq("id", created.id);
      throw updateError;
    }
    return NextResponse.json({ campaignId: created.id, queued: recipients.length, message: "Campaign queued. The worker will begin sending shortly." }, { status: 201 });
  } catch (error) {
    return jsonError(errorMessage(error), 500);
  }
}
