import { NextResponse } from "next/server";
import { getAuthedAdmin } from "@/lib/supabase/server";
import { errorMessage, jsonError } from "@/lib/http";
import { normalizeWhatsAppPhone, phoneLookupAliases } from "@/lib/phone";

export const dynamic = "force-dynamic";

type ImportRow = Record<string, unknown>;
const explicitYes = (value: unknown) => ["true", "yes", "y", "1", "opted-in", "opted_in"].includes(String(value ?? "").trim().toLowerCase());
const explicitNo = (value: unknown) => ["false", "no", "n", "0", "unsubscribed", "opted-out", "opted_out"].includes(String(value ?? "").trim().toLowerCase());
const pick = (row: ImportRow, keys: string[]) => {
  for (const key of keys) if (row[key] !== undefined && row[key] !== null && String(row[key]).trim()) return row[key];
  const lower = new Map(Object.entries(row).map(([key, value]) => [key.toLowerCase(), value]));
  for (const key of keys) {
    const value = lower.get(key.toLowerCase());
    if (value !== undefined && value !== null && String(value).trim()) return value;
  }
  return undefined;
};

export async function POST(request: Request) {
  try {
    const auth = await getAuthedAdmin();
    if (!auth) return jsonError("Unauthorized", 401);
    const body = await request.json().catch(() => null) as { rows?: unknown; newContactsConsentConfirmed?: unknown } | null;
    if (!body || !Array.isArray(body.rows) || body.rows.length === 0) return jsonError("Upload a CSV containing contact rows first.", 400);
    if (body.rows.length > 10000) return jsonError("Campaign audience uploads are limited to 10,000 rows at a time.", 400);
    if (!body.rows.every((row) => row && typeof row === "object" && !Array.isArray(row))) return jsonError("The uploaded CSV contains an invalid row.", 400);

    const normalizedRows: Array<{ rowNumber: number; phone: string; name: string; email: string | null; tags: string[]; optedInValue: unknown; customFields: Record<string, unknown>; raw: ImportRow }> = [];
    const invalid: Array<{ row: number; reason: string }> = [];
    const seen = new Set<string>();
    let duplicates = 0;
    (body.rows as ImportRow[]).forEach((row, index) => {
      const phoneValue = pick(row, ["phone", "phone_number", "mobile", "whatsapp_number"]);
      const phone = normalizeWhatsAppPhone(phoneValue);
      if (!phone) { invalid.push({ row: index + 2, reason: "Invalid phone number. Enter a 10-digit Indian mobile number or an explicit international number." }); return; }
      if (seen.has(phone)) { duplicates += 1; return; }
      seen.add(phone);
      const reserved = new Set(["name", "full_name", "phone", "phone_number", "mobile", "whatsapp_number", "email", "tags", "opted_in", "optin", "consent"]);
      const customFields = Object.fromEntries(Object.entries(row).filter(([key]) => !reserved.has(key.toLowerCase())));
      const tagsValue = pick(row, ["tags"]);
      const tags = Array.isArray(tagsValue) ? tagsValue.map(String) : String(tagsValue ?? "").split(/[;,]/);
      normalizedRows.push({
        rowNumber: index + 2,
        phone,
        name: String(pick(row, ["name", "full_name"]) ?? "").trim(),
        email: String(pick(row, ["email"]) ?? "").trim().toLowerCase() || null,
        tags: Array.from(new Set(tags.map((tag) => tag.trim()).filter(Boolean))).slice(0, 20),
        optedInValue: pick(row, ["opted_in", "optin", "consent"]),
        customFields,
        raw: row,
      });
    });

    const existingByPhone = new Map<string, { id: string; phone: string; name: string; email: string | null; opted_in: boolean; unsubscribed_at: string | null; tags: string[]; custom_fields: Record<string, unknown> }>();
    const aliases = Array.from(new Set(normalizedRows.flatMap((row) => phoneLookupAliases(row.phone))));
    for (let i = 0; i < aliases.length; i += 500) {
      const { data, error } = await auth.db.from("contacts").select("id,phone,name,email,opted_in,unsubscribed_at,tags,custom_fields").in("phone", aliases.slice(i, i + 500));
      if (error) throw error;
      for (const contact of data || []) existingByPhone.set(contact.phone, contact);
    }

    const consentConfirmed = body.newContactsConsentConfirmed === true;
    const rows = normalizedRows.map((row) => {
      const match = phoneLookupAliases(row.phone).map((alias) => existingByPhone.get(alias)).find(Boolean) || null;
      const isExplicitlyNo = explicitNo(row.optedInValue);
      const isExplicitlyYes = explicitYes(row.optedInValue);
      const eligible = match
        ? Boolean(match.opted_in && !match.unsubscribed_at && !isExplicitlyNo)
        : !isExplicitlyNo && (isExplicitlyYes || consentConfirmed);
      return {
        rowNumber: row.rowNumber,
        phone: row.phone,
        name: row.name || match?.name || "Unknown contact",
        email: row.email || match?.email || null,
        tags: row.tags.length ? row.tags : match?.tags || [],
        customFields: { ...(match?.custom_fields || {}), ...row.customFields },
        matchType: match ? "existing" : "new",
        contactId: match?.id || null,
        consent: match ? (match.unsubscribed_at ? "opted_out" : match.opted_in ? "opted_in" : "not_recorded") : isExplicitlyNo ? "opted_out" : isExplicitlyYes || consentConfirmed ? "confirmed_for_import" : "not_recorded",
        eligible,
        reason: eligible ? null : match ? "This contact has no active marketing consent or has opted out." : isExplicitlyNo ? "The CSV explicitly marks this contact as opted out." : "Confirm valid marketing consent for new contacts, or mark opted_in=true in the CSV.",
      };
    });
    return NextResponse.json({
      rows,
      summary: {
        total: (body.rows as ImportRow[]).length,
        existing: rows.filter((row) => row.matchType === "existing").length,
        new: rows.filter((row) => row.matchType === "new").length,
        eligible: rows.filter((row) => row.eligible).length,
        ineligible: rows.filter((row) => !row.eligible).length,
        invalid: invalid.length,
        duplicates,
      },
      invalid,
      consentConfirmed,
    });
  } catch (error) {
    return jsonError(errorMessage(error), 500);
  }
}
