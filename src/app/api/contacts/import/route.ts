import { NextResponse } from "next/server";
import { getAuthedAdmin } from "@/lib/supabase/server";
import { jsonError, errorMessage } from "@/lib/http";
import { normalizeWhatsAppPhone } from "@/lib/phone";

export const maxDuration = 60;

type ImportRow = Record<string, unknown>;

function truthy(value: unknown) {
  return ["true", "yes", "y", "1", "opted-in", "opted_in"].includes(String(value ?? "").trim().toLowerCase());
}

function explicitlyFalse(value: unknown) {
  return ["false", "no", "n", "0", "unsubscribed", "opted-out", "opted_out"].includes(String(value ?? "").trim().toLowerCase());
}

function normalizePhone(value: unknown) {
  return normalizeWhatsAppPhone(value);
}

function splitTags(value: unknown) {
  if (Array.isArray(value)) return value.map(String).map((v) => v.trim()).filter(Boolean);
  return String(value ?? "").split(/[;,]/).map((v) => v.trim()).filter(Boolean);
}

export async function POST(request: Request) {
  try {
    const auth = await getAuthedAdmin();
    if (!auth) return jsonError("Unauthorized", 401);
    const body = await request.json().catch(() => null) as { rows?: unknown; consentConfirmed?: unknown } | null;
    if (!body || typeof body !== "object") return jsonError("The import payload is invalid.");
    const rows = body.rows as ImportRow[];
    const consentConfirmed = body.consentConfirmed === true;
    if (!Array.isArray(rows) || rows.length === 0) return jsonError("No contact rows were supplied.");
    if (!rows.every((row) => row !== null && typeof row === "object" && !Array.isArray(row))) return jsonError("Every CSV row must be an object of column values.");
    if (rows.length > 10000) return jsonError("Import is limited to 10,000 rows at a time.");

    const invalid: Array<{ row: number; reason: string }> = [];
    const contacts = new Map<string, Record<string, unknown>>();
    const explicitNoPhones = new Set<string>();
    const explicitYesPhones = new Set<string>();
    const reserved = new Set(["name", "full_name", "phone", "phone_number", "mobile", "whatsapp_number", "email", "tags", "opted_in", "optin", "consent"]);
    rows.forEach((row, index) => {
      const phoneValue = row.phone ?? row.phone_number ?? row.mobile ?? row.whatsapp_number ?? row.Phone ?? row.Mobile ?? row.WhatsApp_Number;
      const phone = normalizePhone(phoneValue);
      if (!phone) {
        invalid.push({ row: index + 2, reason: "Missing or invalid phone number. Indian 10-digit mobile numbers are accepted and receive +91 automatically; international numbers must include +country code." });
        return;
      }
      const optInValue = row.opted_in ?? row.optin ?? row.consent;
      if (explicitlyFalse(optInValue)) explicitNoPhones.add(phone);
      else if (consentConfirmed || truthy(optInValue)) explicitYesPhones.add(phone);
      const optedIn = !explicitlyFalse(optInValue) && (consentConfirmed || truthy(optInValue));
      const previousInFile = contacts.get(phone);
      const customFields = Object.fromEntries(
        Object.entries(row).filter(([key]) => !reserved.has(key.toLowerCase()) && !["phone_number", "mobile", "whatsapp_number"].includes(key.toLowerCase())),
      );
      const nameValue = String(row.name ?? row.full_name ?? row.Name ?? "").trim();
      const emailValue = String(row.email ?? row.Email ?? "").trim();
      const tagsValue = row.tags ?? row.Tags;
      contacts.set(phone, {
        phone,
        name: nameValue || String(previousInFile?.name || "Unknown contact"),
        email: emailValue || previousInFile?.email || null,
        tags: tagsValue !== undefined ? splitTags(tagsValue) : (previousInFile?.tags as string[] | undefined) || [],
        opted_in: optedIn,
        opt_in_source: optedIn ? "csv_import" : null,
        opted_in_at: optedIn ? new Date().toISOString() : null,
        custom_fields: { ...((previousInFile?.custom_fields || {}) as Record<string, unknown>), ...customFields },
        updated_at: new Date().toISOString(),
      });
    });

    const list = Array.from(contacts.values());
    if (!list.length) return NextResponse.json({ imported: 0, invalid, message: "No valid phone numbers were found." });

    // A second CSV import without a consent column must not accidentally revoke
    // previously recorded consent. Explicit opt-out values can still revoke it.
    const existingByPhone = new Map<string, { name: string; email: string | null; tags: string[]; custom_fields: Record<string, unknown>; opted_in: boolean; opt_in_source: string | null; opted_in_at: string | null; unsubscribed_at: string | null }>();
    for (let i = 0; i < list.length; i += 500) {
      const phones = list.slice(i, i + 500).map((contact) => String(contact.phone));
      const { data, error } = await auth.db.from("contacts").select("phone,name,email,tags,custom_fields,opted_in,opt_in_source,opted_in_at,unsubscribed_at").in("phone", phones);
      if (error) throw error;
      for (const record of data || []) existingByPhone.set(record.phone, record);
    }
    const now = new Date().toISOString();
    const merged = list.map((contact) => {
      const phone = String(contact.phone);
      const existing = existingByPhone.get(phone);
      const explicitNo = explicitNoPhones.has(phone);
      const explicitYes = explicitYesPhones.has(phone);
      const preservedContact = {
        ...contact,
        name: String(contact.name || "").trim() && contact.name !== "Unknown contact" ? contact.name : existing?.name || "Unknown contact",
        email: contact.email || existing?.email || null,
        tags: Array.isArray(contact.tags) && contact.tags.length ? contact.tags : existing?.tags || [],
        custom_fields: { ...(existing?.custom_fields || {}), ...((contact.custom_fields || {}) as Record<string, unknown>) },
      };
      if (explicitNo) {
        return { ...preservedContact, opted_in: false, opt_in_source: null, opted_in_at: null, unsubscribed_at: existing?.opted_in ? now : existing?.unsubscribed_at || null };
      }
      if (explicitYes) {
        return { ...preservedContact, opted_in: true, opt_in_source: "csv_import", opted_in_at: existing?.opted_in ? existing.opted_in_at : now, unsubscribed_at: null };
      }
      return {
        ...preservedContact,
        opted_in: existing?.opted_in || false,
        opt_in_source: existing?.opt_in_source || null,
        opted_in_at: existing?.opted_in_at || null,
        unsubscribed_at: existing?.unsubscribed_at || null,
      };
    });

    let imported = 0;
    for (let i = 0; i < merged.length; i += 500) {
      const batch = merged.slice(i, i + 500);
      const { data, error } = await auth.db.from("contacts").upsert(batch, { onConflict: "phone" }).select("id");
      if (error) throw error;
      imported += data?.length || batch.length;
    }
    return NextResponse.json({ imported, invalid, duplicatesInFileRemoved: rows.length - list.length - invalid.length });
  } catch (error) {
    return jsonError(errorMessage(error), 500);
  }
}
