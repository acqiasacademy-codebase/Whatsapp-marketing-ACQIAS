import { NextResponse } from "next/server";
import { getAuthedAdmin } from "@/lib/supabase/server";
import { jsonError, errorMessage } from "@/lib/http";

export const dynamic = "force-dynamic";


type ContactInput = {
  name?: unknown;
  phone?: unknown;
  email?: unknown;
  tags?: unknown;
  consentConfirmed?: unknown;
};

function normalizePhone(value: unknown) {
  const raw = String(value ?? '').trim();
  if (!raw.startsWith('+')) return null;
  const digits = raw.replace(/\D/g, '');
  if (digits.length < 8 || digits.length > 15 || digits.startsWith('0')) return null;
  return `+${digits}`;
}

function normalizeTags(value: unknown): { tags: string[] } | { error: string } {
  const source = Array.isArray(value) ? value : String(value ?? '').split(/[;,]/);
  const unique = new Map<string, string>();
  for (const item of source) {
    const tag = String(item ?? '').trim().replace(/\s+/g, ' ');
    if (!tag) continue;
    if (tag.length > 40) return { error: 'Each tag must be 40 characters or fewer.' };
    unique.set(tag.toLowerCase(), tag);
  }
  if (unique.size > 20) return { error: 'Use 20 tags or fewer for a contact.' };
  return { tags: Array.from(unique.values()) };
}

export async function GET() {
  try {
    const auth = await getAuthedAdmin();
    if (!auth) return jsonError("Unauthorized", 401);
    const [contactsResult, eligibleResult] = await Promise.all([
      auth.db.from("contacts")
        .select("id,name,phone,email,tags,opted_in,opted_in_at,unsubscribed_at,custom_fields,created_at", { count: "exact" })
        .order("created_at", { ascending: false })
        .limit(2000),
      auth.db.from("contacts")
        .select("id", { count: "exact", head: true })
        .eq("opted_in", true)
        .is("unsubscribed_at", null),
    ]);
    if (contactsResult.error) throw contactsResult.error;
    if (eligibleResult.error) throw eligibleResult.error;
    return NextResponse.json({
      contacts: contactsResult.data || [],
      total: contactsResult.count || 0,
      optedInTotal: eligibleResult.count || 0,
    });
  } catch (error) {
    return jsonError(errorMessage(error), 500);
  }
}


export async function POST(request: Request) {
  try {
    const auth = await getAuthedAdmin();
    if (!auth) return jsonError("Unauthorized", 401);

    const body = await request.json().catch(() => null) as ContactInput | null;
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      return jsonError("The contact details are invalid.", 400);
    }

    const phone = normalizePhone(body.phone);
    if (!phone) {
      return jsonError("Enter a valid phone number with its country code, for example +91 98765 43210.", 400);
    }

    const name = String(body.name ?? "").trim();
    if (name.length > 120) return jsonError("Contact names must be 120 characters or fewer.", 400);

    const email = String(body.email ?? "").trim().toLowerCase();
    if (email.length > 254 || (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))) {
      return jsonError("Enter a valid email address or leave the email field blank.", 400);
    }

    const normalizedTags = normalizeTags(body.tags);
    if ("error" in normalizedTags) return jsonError(normalizedTags.error, 400);

    const consentConfirmed = body.consentConfirmed === true;
    const now = new Date().toISOString();
    const { data, error } = await auth.db.from("contacts").insert({
      name: name || "Unknown contact",
      phone,
      email: email || null,
      tags: normalizedTags.tags || [],
      opted_in: consentConfirmed,
      opt_in_source: consentConfirmed ? "manual_entry" : null,
      opted_in_at: consentConfirmed ? now : null,
      unsubscribed_at: null,
      custom_fields: {},
      updated_at: now,
    }).select("id,name,phone,email,tags,opted_in,opted_in_at,unsubscribed_at,custom_fields,created_at").single();

    if (error?.code === "23505") {
      return jsonError("A contact with this phone number already exists. Search your contact list or update the existing record instead.", 409);
    }
    if (error) throw error;

    return NextResponse.json({ contact: data, message: "Contact added successfully." }, { status: 201 });
  } catch (error) {
    return jsonError(errorMessage(error), 500);
  }
}
