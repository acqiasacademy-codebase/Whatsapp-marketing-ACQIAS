import { NextResponse } from "next/server";
import { getAuthedAdmin } from "@/lib/supabase/server";
import { jsonError, errorMessage } from "@/lib/http";
import { readContactFilters } from "@/lib/contact-filters";

export const dynamic = "force-dynamic";

type ContactInput = {
  name?: unknown;
  phone?: unknown;
  email?: unknown;
  tags?: unknown;
  consentConfirmed?: unknown;
};

function normalizePhone(value: unknown) {
  const raw = String(value ?? "").trim();
  if (!raw.startsWith("+")) return null;
  const digits = raw.replace(/\D/g, "");
  if (digits.length < 8 || digits.length > 15 || digits.startsWith("0")) return null;
  return `+${digits}`;
}

function normalizeTags(value: unknown): { tags: string[] } | { error: string } {
  const source = Array.isArray(value) ? value : String(value ?? "").split(/[;,]/);
  const unique = new Map<string, string>();
  for (const item of source) {
    const tag = String(item ?? "").trim().replace(/\s+/g, " ");
    if (!tag) continue;
    if (tag.length > 40) return { error: "Each tag must be 40 characters or fewer." };
    unique.set(tag.toLowerCase(), tag);
  }
  if (unique.size > 20) return { error: "Use 20 tags or fewer for a contact." };
  return { tags: Array.from(unique.values()) };
}

export async function GET(request: Request) {
  try {
    const auth = await getAuthedAdmin();
    if (!auth) return jsonError("Unauthorized", 401);

    const url = new URL(request.url);
    const page = Math.max(1, Math.min(100000, Number.parseInt(url.searchParams.get("page") || "1", 10) || 1));
    const pageSize = Math.max(10, Math.min(100, Number.parseInt(url.searchParams.get("pageSize") || "50", 10) || 50));
    const filters = readContactFilters(url);
    const from = (page - 1) * pageSize;

    let listQuery = auth.db.from("contacts").select("id,name,phone,email,tags,opted_in,opted_in_at,unsubscribed_at,custom_fields,created_at", { count: "exact" });
    if (filters.search) {
      const pattern = `%${filters.search}%`;
      listQuery = listQuery.or(`name.ilike.${pattern},phone.ilike.${pattern},email.ilike.${pattern}`);
    }
    if (filters.status === "opted_in") listQuery = listQuery.eq("opted_in", true).is("unsubscribed_at", null);
    else if (filters.status === "not_opted_in") listQuery = listQuery.or("opted_in.eq.false,unsubscribed_at.not.is.null");
    if (filters.tag) listQuery = listQuery.contains("tags", [filters.tag]);

    const [listResult, totalResult, eligibleResult] = await Promise.all([
      listQuery.order("created_at", { ascending: false }).order("id", { ascending: false }).range(from, from + pageSize - 1),
      auth.db.from("contacts").select("id", { count: "exact", head: true }),
      auth.db.from("contacts").select("id", { count: "exact", head: true }).eq("opted_in", true).is("unsubscribed_at", null),
    ]);
    if (listResult.error) throw listResult.error;
    if (totalResult.error) throw totalResult.error;
    if (eligibleResult.error) throw eligibleResult.error;

    const total = totalResult.count || 0;
    const optedInTotal = eligibleResult.count || 0;
    const matchedTotal = listResult.count || 0;
    return NextResponse.json({
      contacts: listResult.data || [],
      total,
      optedInTotal,
      notEligibleTotal: Math.max(0, total - optedInTotal),
      matchedTotal,
      page,
      pageSize,
      totalPages: Math.max(1, Math.ceil(matchedTotal / pageSize)),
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
    if (!body || typeof body !== "object" || Array.isArray(body)) return jsonError("The contact details are invalid.", 400);

    const phone = normalizePhone(body.phone);
    if (!phone) return jsonError("Enter a valid phone number with its country code, for example +91 98765 43210.", 400);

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
      tags: normalizedTags.tags,
      opted_in: consentConfirmed,
      opt_in_source: consentConfirmed ? "manual_entry" : null,
      opted_in_at: consentConfirmed ? now : null,
      unsubscribed_at: null,
      custom_fields: {},
      updated_at: now,
    }).select("id,name,phone,email,tags,opted_in,opted_in_at,unsubscribed_at,custom_fields,created_at").single();

    if (error?.code === "23505") return jsonError("A contact with this phone number already exists. Search your contact list or update the existing record instead.", 409);
    if (error) throw error;
    return NextResponse.json({ contact: data, message: "Contact added successfully." }, { status: 201 });
  } catch (error) {
    return jsonError(errorMessage(error), 500);
  }
}

export async function PATCH(request: Request) {
  try {
    const auth = await getAuthedAdmin();
    if (!auth) return jsonError("Unauthorized", 401);
    const body = await request.json().catch(() => null) as Record<string, unknown> | null;
    if (!body || typeof body !== "object" || Array.isArray(body)) return jsonError("The contact update is invalid.", 400);
    const id = typeof body.id === "string" ? body.id : "";
    if (!id) return jsonError("A contact ID is required.", 400);

    if (body.action === "opt_out") {
      const now = new Date().toISOString();
      const { data, error } = await auth.db.from("contacts")
        .update({ opted_in: false, unsubscribed_at: now, updated_at: now })
        .eq("id", id)
        .select("id,name,phone,opted_in,unsubscribed_at")
        .single();
      if (error) throw error;
      return NextResponse.json({ contact: data, message: "Contact opted out and removed from future campaign audiences." });
    }

    const updates: Record<string, unknown> = { updated_at: new Date().toISOString() };
    if (Object.hasOwn(body, "name")) {
      const name = String(body.name ?? "").trim();
      if (!name || name.length > 120) return jsonError("Enter a name between 1 and 120 characters.", 400);
      updates.name = name;
    }
    if (Object.hasOwn(body, "email")) {
      const email = String(body.email ?? "").trim().toLowerCase();
      if (email.length > 254 || (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))) return jsonError("Enter a valid email address or leave the email field blank.", 400);
      updates.email = email || null;
    }
    if (Object.hasOwn(body, "tags")) {
      const normalized = normalizeTags(body.tags);
      if ("error" in normalized) return jsonError(normalized.error, 400);
      updates.tags = normalized.tags;
    }
    if (Object.keys(updates).length === 1) return jsonError("No contact changes were provided.", 400);

    const { data, error } = await auth.db.from("contacts").update(updates).eq("id", id)
      .select("id,name,phone,email,tags,opted_in,opted_in_at,unsubscribed_at,custom_fields,created_at").single();
    if (error) throw error;
    return NextResponse.json({ contact: data, message: "Contact updated successfully." });
  } catch (error) {
    return jsonError(errorMessage(error), 500);
  }
}


export async function DELETE(request: Request) {
  try {
    const auth = await getAuthedAdmin();
    if (!auth) return jsonError("Unauthorized", 401);

    const id = new URL(request.url).searchParams.get("id") || "";
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id)) {
      return jsonError("A valid contact ID is required.", 400);
    }

    const { data: deleted, error } = await auth.db.rpc("delete_contact_and_anonymize", { p_contact_id: id });
    if (error) {
      if (["42883", "PGRST202"].includes((error as { code?: string }).code || "")) {
        return jsonError("Contact deletion is not enabled in the database yet. Apply supabase/migrations/005_contact_deletion_and_history.sql and try again.", 409);
      }
      throw error;
    }
    if (!deleted) return jsonError("This contact no longer exists. Refresh the contact list.", 404);

    return NextResponse.json({
      deleted: true,
      message: "Contact deleted. Queued sends were cancelled, inbox history was removed and past campaign records were anonymized.",
    });
  } catch (error) {
    return jsonError(errorMessage(error), 500);
  }
}
