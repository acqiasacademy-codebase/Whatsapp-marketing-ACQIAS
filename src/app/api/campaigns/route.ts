import { NextResponse } from "next/server";
import { getAuthedAdmin } from "@/lib/supabase/server";
import { getBodyVariableCount, isWhatsAppConfigured, type TemplateComponent } from "@/lib/whatsapp/client";
import { jsonError, errorMessage } from "@/lib/http";
import { normalizeWhatsAppPhone, phoneLookupAliases } from "@/lib/phone";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

type AudienceCsvRow = Record<string, unknown>;
const isExplicitYes = (value: unknown) => ["true", "yes", "y", "1", "opted-in", "opted_in"].includes(String(value ?? "").trim().toLowerCase());
const isExplicitNo = (value: unknown) => ["false", "no", "n", "0", "unsubscribed", "opted-out", "opted_out"].includes(String(value ?? "").trim().toLowerCase());
function csvValue(row: AudienceCsvRow, keys: string[]) {
  for (const key of keys) {
    const match = Object.entries(row).find(([name]) => name.toLowerCase() === key.toLowerCase());
    if (match && match[1] !== null && match[1] !== undefined && String(match[1]).trim()) return match[1];
  }
  return undefined;
}

export async function GET(request: Request) {
  try {
    const auth = await getAuthedAdmin();
    if (!auth) return jsonError("Unauthorized", 401);
    const url = new URL(request.url);
    const page = Math.max(1, Math.min(100000, Number.parseInt(url.searchParams.get("page") || "1", 10) || 1));
    const pageSize = Math.max(10, Math.min(100, Number.parseInt(url.searchParams.get("pageSize") || "50", 10) || 50));
    const rawQuery = (url.searchParams.get("q") || "").trim();
    const query = rawQuery.replace(/[^\p{L}\p{N}\s+@._-]/gu, "").slice(0, 80).trim();
    const rawStatus = (url.searchParams.get("status") || "all").toLowerCase();
    const validStatuses = ["queued", "running", "completed", "failed", "cancelled"];
    const status = validStatuses.includes(rawStatus) ? rawStatus : "all";

    let campaignsQuery = auth.db.from("campaigns").select(
      "id,name,status,total_recipients,sent_count,delivered_count,read_count,failed_count,unknown_count,created_at,started_at,completed_at,template_name,template_language,audience,template_id,header_media_path,header_media_file_name",
      { count: "exact" },
    );
    if (status !== "all") campaignsQuery = campaignsQuery.eq("status", status);
    if (query) campaignsQuery = campaignsQuery.or(`name.ilike.%${query}%,template_name.ilike.%${query}%`);
    const offset = (page - 1) * pageSize;
    const { data, count, error } = await campaignsQuery
      .order("created_at", { ascending: false }).order("id", { ascending: false })
      .range(offset, offset + pageSize - 1);
    if (error) throw error;
    const total = count || 0;
    return NextResponse.json({ campaigns: data || [], total, page, pageSize, totalPages: Math.max(1, Math.ceil(total / pageSize)) });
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
    const mediaHeaderFormat = header?.format && ["IMAGE", "VIDEO", "DOCUMENT"].includes(header.format)
      ? header.format.toUpperCase() as "IMAGE" | "VIDEO" | "DOCUMENT"
      : null;
    const headerMediaPath = typeof body.headerMediaPath === "string" ? body.headerMediaPath.trim() : "";
    const headerMediaFileName = typeof body.headerMediaFileName === "string"
      ? body.headerMediaFileName.replace(/[\u0000-\u001F\u007F]/g, "").trim().slice(0, 180)
      : "";
    const headerMediaMimeType = typeof body.headerMediaMimeType === "string" ? body.headerMediaMimeType.trim().toLowerCase() : "";
    // Keep support for campaigns already created with the earlier URL-based flow.
    const headerMediaUrl = typeof body.headerMediaUrl === "string" ? body.headerMediaUrl.trim() : "";
    if (mediaHeaderFormat) {
      if (headerMediaPath) {
        if (!headerMediaPath.startsWith(`${auth.user.id}/`) || headerMediaPath.includes("..") || headerMediaPath.split("/").length !== 2) {
          return jsonError("The uploaded campaign media path is invalid. Upload the file again.", 400);
        }
        const allowedTypes = mediaHeaderFormat === "IMAGE" ? ["image/jpeg", "image/png"]
          : mediaHeaderFormat === "VIDEO" ? ["video/mp4"]
            : ["application/pdf"];
        if (!allowedTypes.includes(headerMediaMimeType)) return jsonError(`The selected file does not match this ${mediaHeaderFormat.toLowerCase()} header.`, 400);
        if (!headerMediaFileName) return jsonError("The uploaded media file name is missing. Select the file again.", 400);

        const objectName = headerMediaPath.split("/").pop()!;
        const { data: storedFiles, error: storageError } = await auth.db.storage.from("campaign-media").list(auth.user.id, { search: objectName, limit: 10 });
        if (storageError) throw storageError;
        const uploadedFiles = (storedFiles || []) as unknown as Array<{ name: string; metadata?: Record<string, unknown> | null }>;
        const storedFile = uploadedFiles.find((file) => file.name === objectName);
        if (!storedFile) return jsonError("The uploaded file could not be found in Supabase Storage. Upload it again before creating the campaign.", 400);
        const metadata = (storedFile.metadata || {}) as Record<string, unknown>;
        const storedSize = Number(metadata.size || 0);
        if (storedSize <= 0) return jsonError("Supabase could not verify the uploaded file. Please upload it again.", 400);
        const sizeLimit = mediaHeaderFormat === "IMAGE" ? 5 * 1024 * 1024 : mediaHeaderFormat === "VIDEO" ? 16 * 1024 * 1024 : 100 * 1024 * 1024;
        if (storedSize > sizeLimit) return jsonError(`The selected file exceeds the ${Math.round(sizeLimit / (1024 * 1024))} MB WhatsApp media limit.`, 400);
        const storedMimeType = String(metadata.mimetype || metadata.contentType || "").toLowerCase();
        if (storedMimeType && storedMimeType !== headerMediaMimeType) return jsonError("The uploaded file's content type does not match the selected template header. Upload it again.", 400);
      } else if (headerMediaUrl) {
        // Compatibility for older clients; the current dashboard uses private uploads.
        try {
          const mediaUrl = new URL(headerMediaUrl);
          if (mediaUrl.protocol !== "https:") return jsonError("Header media must use a publicly accessible HTTPS URL.", 400);
        } catch {
          return jsonError("Enter a valid publicly accessible HTTPS URL for the header media.", 400);
        }
      } else {
        return jsonError(`Upload a ${mediaHeaderFormat.toLowerCase()} file from your computer for this template's header.`, 400);
      }
    } else if (headerMediaPath || headerMediaUrl) {
      return jsonError("This template does not use an image, video or document header.", 400);
    }
    const buttonsComponent = components.find((component) => component.type === "BUTTONS") as (TemplateComponent & { buttons?: Array<{ type?: string; text?: string; url?: string }> }) | undefined;
    const dynamicUrlButtons: Array<{ buttonIndex: number }> = [];
    for (const [buttonIndex, button] of (buttonsComponent?.buttons || []).entries()) {
      if (String(button.type || "").toUpperCase() !== "URL" || !button.url) continue;
      const placeholders = button.url.match(/\{\{\s*([^}]+?)\s*\}\}/g) || [];
      if (!placeholders.length) continue;
      if (placeholders.length !== 1 || !/^\{\{\s*\d+\s*\}\}$/.test(placeholders[0])) {
        return jsonError(`CTA button ${buttonIndex + 1} must use one numbered URL placeholder such as {{1}}.`, 400);
      }
      dynamicUrlButtons.push({ buttonIndex });
    }
    const buttonVariableMapping = Array.isArray(body.buttonVariableMapping)
      ? body.buttonVariableMapping.map((entry) => {
          const item = entry && typeof entry === "object" ? entry as Record<string, unknown> : {};
          return { buttonIndex: Number(item.buttonIndex), field: String(item.field || "").trim() };
        })
      : [];
    if (buttonVariableMapping.length !== dynamicUrlButtons.length || buttonVariableMapping.some((mapping) => !Number.isInteger(mapping.buttonIndex) || !mapping.field)) {
      return jsonError(`Map every dynamic URL CTA button (${dynamicUrlButtons.length} required) to a contact field before queueing this campaign.`, 400);
    }
    if (dynamicUrlButtons.some((button) => !buttonVariableMapping.some((mapping) => mapping.buttonIndex === button.buttonIndex)) || new Set(buttonVariableMapping.map((mapping) => mapping.buttonIndex)).size !== buttonVariableMapping.length) {
      return jsonError("The CTA button mappings do not match the selected Meta template. Re-select the template and map its dynamic URL buttons again.", 400);
    }
    if (components.some((component) => component.type && !["HEADER", "BODY", "FOOTER", "BUTTONS"].includes(component.type))) {
      return jsonError("This template uses a component type that is not supported by the campaign sender.", 400);
    }

    const uploadRows = Array.isArray(body.audienceRows) ? body.audienceRows as AudienceCsvRow[] : null;
    const selectedPhonesInput = Array.isArray(body.selectedPhones) ? body.selectedPhones : null;
    const newContactsConsentConfirmed = body.newContactsConsentConfirmed === true;
    const audienceMode = String(body.audienceMode || "all");
    const newContacts: Array<Record<string, unknown>> = [];
    let recipientPhones: string[] = [];
    let audienceMetadata: Record<string, unknown>;

    if (uploadRows) {
      if (uploadRows.length > 10000 || !uploadRows.every((row) => row && typeof row === "object" && !Array.isArray(row))) {
        return jsonError("The campaign CSV must contain valid rows and be limited to 10,000 rows.", 400);
      }
      if (!selectedPhonesInput || selectedPhonesInput.length === 0 || selectedPhonesInput.length > 10000) {
        return jsonError("Select at least one eligible contact from the uploaded audience preview.", 400);
      }
      if (!["all", "existing", "new"].includes(audienceMode)) return jsonError("Choose all, existing or new uploaded contacts.", 400);

      const selectedPhones = Array.from(new Set(selectedPhonesInput.map((value) => normalizeWhatsAppPhone(value)).filter((value): value is string => Boolean(value))));
      if (selectedPhones.length !== selectedPhonesInput.length) return jsonError("The selected audience contains an invalid or duplicate phone number. Preview the CSV again.", 400);
      const rowsByPhone = new Map<string, AudienceCsvRow>();
      for (const row of uploadRows) {
        const phone = normalizeWhatsAppPhone(csvValue(row, ["phone", "phone_number", "mobile", "whatsapp_number"]));
        if (phone && !rowsByPhone.has(phone)) rowsByPhone.set(phone, row);
      }
      if (selectedPhones.some((phone) => !rowsByPhone.has(phone))) return jsonError("The selected audience no longer matches the uploaded CSV. Upload and preview the file again.", 409);

      const aliases = Array.from(new Set(selectedPhones.flatMap((phone) => phoneLookupAliases(phone))));
      const existingByPhone = new Map<string, { id: string; phone: string; name: string; opted_in: boolean; unsubscribed_at: string | null }>();
      for (let i = 0; i < aliases.length; i += 500) {
        const { data, error } = await auth.db.from("contacts").select("id,phone,name,opted_in,unsubscribed_at").in("phone", aliases.slice(i, i + 500));
        if (error) throw error;
        for (const contact of data || []) existingByPhone.set(contact.phone, contact);
      }

      for (const phone of selectedPhones) {
        const row = rowsByPhone.get(phone)!;
        const aliasesForPhone = phoneLookupAliases(phone);
        const existing = aliasesForPhone.map((alias) => existingByPhone.get(alias)).find(Boolean) || null;
        const consentValue = csvValue(row, ["opted_in", "optin", "consent"]);
        if (isExplicitNo(consentValue)) return jsonError(`The uploaded row for ${phone} is marked opted out and cannot be selected.`, 400);
        if (existing) {
          if (!existing.opted_in || existing.unsubscribed_at) return jsonError(`The existing contact ${phone} does not have active marketing consent. Refresh the preview.`, 409);
          if (audienceMode === "new") return jsonError("The selected audience includes an existing contact while the mode is set to new. Refresh the preview.", 409);
          recipientPhones.push(existing.phone);
        } else {
          if (audienceMode === "existing") return jsonError("The selected audience includes a new contact while the mode is set to existing. Refresh the preview.", 409);
          if (!isExplicitYes(consentValue) && !newContactsConsentConfirmed) {
            return jsonError(`Confirm valid WhatsApp marketing consent for new contact ${phone}, or mark opted_in=true in the CSV.`, 400);
          }
          const tagsValue = csvValue(row, ["tags"]);
          const tags = Array.isArray(tagsValue) ? tagsValue.map(String) : String(tagsValue ?? "").split(/[;,]/);
          const reserved = new Set(["name", "full_name", "phone", "phone_number", "mobile", "whatsapp_number", "email", "tags", "opted_in", "optin", "consent"]);
          const customFields = Object.fromEntries(Object.entries(row).filter(([key]) => !reserved.has(key.toLowerCase())));
          newContacts.push({
            phone,
            name: String(csvValue(row, ["name", "full_name"]) ?? "").trim() || "Unknown contact",
            email: String(csvValue(row, ["email"]) ?? "").trim().toLowerCase() || null,
            tags: Array.from(new Set(tags.map((tag) => tag.trim()).filter(Boolean))).slice(0, 20),
            opted_in: true,
            custom_fields: customFields,
          });
          recipientPhones.push(phone);
        }
      }
      if (recipientPhones.length !== expectedAudienceCount) return jsonError("The selected audience changed. Match the CSV again and review the selected contacts.", 409);
      audienceMetadata = { type: "csv_upload", mode: audienceMode, filename: String(body.audienceFileName || "uploaded-audience.csv").slice(0, 160) };
    } else {
      const contacts: Array<{ id: string; phone: string }> = [];
      let offset = 0;
      const pageSize = 1000;
      while (true) {
        let contactsQuery = auth.db.from("contacts").select("id,phone")
          .eq("opted_in", true).is("unsubscribed_at", null)
          .order("created_at", { ascending: true }).order("id", { ascending: true });
        if (audienceTag) contactsQuery = contactsQuery.contains("tags", [audienceTag]);
        const { data, error } = await contactsQuery.range(offset, offset + pageSize - 1);
        if (error) throw error;
        if (!data?.length) break;
        contacts.push(...data);
        if (data.length < pageSize) break;
        offset += pageSize;
      }
      recipientPhones = contacts.map((contact) => contact.phone);
      audienceMetadata = audienceTag ? { type: "tag", tag: audienceTag } : { type: "all_opted_in" };
      if (recipientPhones.length !== expectedAudienceCount) {
        return jsonError(`The eligible audience changed from ${expectedAudienceCount} to ${recipientPhones.length} while you were preparing the campaign. Refresh the preview and review it again before sending.`, 409);
      }
    }

    if (!recipientPhones.length) return jsonError("There are no eligible contacts in this audience.", 400);
    if (recipientPhones.length >= 100 && !largeAudienceConfirmed) {
      return jsonError("This audience contains 100 or more contacts. Review the recipient count and confirm the large-audience warning before queueing.", 400);
    }

    const { data: queueResult, error: queueError } = await auth.db.rpc("queue_campaign_with_recipients", {
      p_campaign: {
        name, template_id: template.id, template_name: template.name, template_language: template.language,
        variable_mapping: mapping, button_variable_mapping: buttonVariableMapping,
        header_media_url: headerMediaUrl || null, header_media_path: headerMediaPath || null,
        header_media_file_name: headerMediaFileName || null, header_media_mime_type: headerMediaMimeType || null,
        audience: audienceMetadata,
      },
      p_new_contacts: newContacts,
      p_recipient_phones: recipientPhones,
    });
    if (queueError) throw queueError;
    return NextResponse.json(queueResult, { status: 201 });
  } catch (error) {
    return jsonError(errorMessage(error), 500);
  }
}
