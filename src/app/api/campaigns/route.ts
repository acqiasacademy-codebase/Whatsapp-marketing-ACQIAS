import { NextResponse } from "next/server";
import { getAuthedAdmin } from "@/lib/supabase/server";
import { getBodyVariableCount, isWhatsAppConfigured, type TemplateComponent } from "@/lib/whatsapp/client";
import { jsonError, errorMessage } from "@/lib/http";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function GET() {
  try {
    const auth = await getAuthedAdmin();
    if (!auth) return jsonError("Unauthorized", 401);
    const { data, error } = await auth.db
      .from("campaigns")
      .select("id,name,status,total_recipients,sent_count,delivered_count,read_count,failed_count,created_at,started_at,completed_at,template_name,template_language,audience,template_id")
      .order("created_at", { ascending: false }).order("id", { ascending: false }).limit(250);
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
    if (!isWhatsAppConfigured()) return jsonError("Connect WhatsApp Cloud API in Settings before creating a campaign.", 400);
    const body = await request.json().catch(() => null) as Record<string, unknown> | null;
    if (!body) return jsonError("The campaign request is invalid.", 400);
    const name = String(body.name || "").trim();
    const templateId = String(body.templateId || "");
    const audienceTag = typeof body.audienceTag === "string" ? body.audienceTag.trim().slice(0, 40) : "";
    const largeAudienceConfirmed = body.largeAudienceConfirmed === true;
    const expectedAudienceCount = Number(body.expectedAudienceCount);
    if (!Number.isInteger(expectedAudienceCount) || expectedAudienceCount < 0) return jsonError("Refresh the audience preview before queueing this campaign.", 400);
    const mapping: string[] = Array.isArray(body.variableMapping)
      ? body.variableMapping.map((value: unknown) => String(value ?? "").trim())
      : [];
    if (!name) return jsonError("Add a campaign name.", 400);
    if (name.length > 80) return jsonError("Campaign names must be 80 characters or fewer.", 400);
    if (!templateId) return jsonError("Choose an approved WhatsApp template.", 400);

    const { data: template, error: templateError } = await auth.db.from("templates")
      .select("id,name,language,status,components,category")
      .eq("id", templateId).single();
    if (templateError || !template) return jsonError("The selected template could not be found.", 400);
    if (template.status !== "APPROVED") return jsonError("Only approved templates can be used in a campaign.", 400);
    const components = (template.components || []) as TemplateComponent[];
    const bodyText = components.find((component) => component.type === "BODY")?.text || "";
    const header = components.find((component) => component.type === "HEADER");
    if (/\{\{\s*[^}\d][^}]*\}\}/.test(bodyText)) return jsonError("Named template variables are not supported yet. Use numbered placeholders such as {{1}}.", 400);
    if (header?.text && /\{\{[^}]+\}\}/.test(header.text)) return jsonError("Dynamic header variables are not supported yet.", 400);
    const bodyVariableCount = getBodyVariableCount(components);
    if (mapping.length !== bodyVariableCount || mapping.some((value) => !value)) return jsonError(`Map all ${bodyVariableCount} body variable(s) before starting this campaign.`, 400);
    if (components.some((component) => component.type === "HEADER" && component.format && component.format !== "TEXT")) {
      return jsonError("This campaign sender currently supports text headers only. Choose a template without an image, video or document header.", 400);
    }
    const buttons = components.find((component) => component.type === "BUTTONS") as (TemplateComponent & { buttons?: Array<{ url?: string }> }) | undefined;
    if (buttons?.buttons?.some((button) => button.url && /\{\{[^}]+\}\}/.test(button.url))) return jsonError("Dynamic URL button variables are not supported yet.", 400);
    if (components.some((component) => component.type && !["HEADER", "BODY", "FOOTER", "BUTTONS"].includes(component.type))) {
      return jsonError("This template uses a component type that is not supported by the campaign sender.", 400);
    }

    const { data: created, error: createError } = await auth.db.from("campaigns").insert({
      name,
      template_id: template.id,
      template_name: template.name,
      template_language: template.language,
      variable_mapping: mapping,
      audience: audienceTag ? { type: "tag", tag: audienceTag } : { type: "all_opted_in" },
      status: "draft",
    }).select("id").single();
    if (createError || !created) throw createError || new Error("Could not create campaign.");

    const recipients: Array<{ campaign_id: string; contact_id: string; phone: string }> = [];
    let offset = 0;
    const pageSize = 1000;
    while (true) {
      let contactsQuery = auth.db.from("contacts").select("id,phone")
        .eq("opted_in", true).is("unsubscribed_at", null)
        .order("created_at", { ascending: true }).order("id", { ascending: true });
      if (audienceTag) contactsQuery = contactsQuery.contains("tags", [audienceTag]);
      const { data: contacts, error: contactsError } = await contactsQuery.range(offset, offset + pageSize - 1);
      if (contactsError) throw contactsError;
      if (!contacts?.length) break;
      contacts.forEach((contact: { id: string; phone: string }) => recipients.push({ campaign_id: created.id, contact_id: contact.id, phone: contact.phone }));
      if (contacts.length < pageSize) break;
      offset += pageSize;
    }

    if (!recipients.length) {
      await auth.db.from("campaigns").delete().eq("id", created.id);
      return jsonError(audienceTag ? `There are no opted-in contacts with the “${audienceTag}” tag.` : "There are no contacts with recorded WhatsApp marketing consent.", 400);
    }
    if (recipients.length !== expectedAudienceCount) {
      await auth.db.from("campaigns").delete().eq("id", created.id);
      return jsonError(`The eligible audience changed from ${expectedAudienceCount} to ${recipients.length} while you were preparing the campaign. Refresh the preview and review it again before sending.`, 409);
    }
    if (recipients.length >= 100 && !largeAudienceConfirmed) {
      await auth.db.from("campaigns").delete().eq("id", created.id);
      return jsonError("This audience contains 100 or more contacts. Review the recipient count and confirm the large-audience warning before queueing.", 400);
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
