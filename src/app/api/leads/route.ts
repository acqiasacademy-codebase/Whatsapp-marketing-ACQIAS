import { NextResponse } from "next/server";
import { getAuthedAdmin } from "@/lib/supabase/server";
import { errorMessage, jsonError } from "@/lib/http";

export const dynamic = "force-dynamic";
const stages = ["new", "contacted", "follow_up", "proposal", "won", "lost"];

export async function GET(request: Request) {
  try {
    const auth = await getAuthedAdmin();
    if (!auth) return jsonError("Unauthorized", 401);
    const url = new URL(request.url);
    const q = (url.searchParams.get("q") || "").trim().slice(0, 80);
    const stage = (url.searchParams.get("stage") || "all").trim();
    const page = Math.max(1, Number.parseInt(url.searchParams.get("page") || "1", 10) || 1);
    const pageSize = Math.max(10, Math.min(100, Number.parseInt(url.searchParams.get("pageSize") || "50", 10) || 50));
    let query = auth.db.from("leads").select("id,contact_id,conversation_id,stage,source,assigned_to,follow_up_at,last_contacted_at,last_campaign_id,last_campaign_reply_at,converted_at,created_at,updated_at,contact:contacts!leads_contact_id_fkey(id,name,phone,email,tags,opted_in,unsubscribed_at)", { count: "exact" });
    if (stages.includes(stage)) query = query.eq("stage", stage);
    if (q) {
      const pattern = `%${q.replace(/[(),]/g, " ")}%`;
      const { data: matchingContacts, error: matchingError } = await auth.db.from("contacts").select("id").or(`name.ilike.${pattern},phone.ilike.${pattern},email.ilike.${pattern}`).limit(2000);
      if (matchingError) throw matchingError;
      const ids = (matchingContacts || []).map((contact) => contact.id);
      if (!ids.length) return NextResponse.json({ leads: [], total: 0, page, pageSize, totalPages: 1 });
      query = query.in("contact_id", ids);
    }
    const offset = (page - 1) * pageSize;
    const { data, count, error } = await query.order("updated_at", { ascending: false }).range(offset, offset + pageSize - 1);
    if (error) throw error;
    const leads = data || [];
    const leadIds = leads.map((lead) => lead.id);
    const replyCounts = new Map<string, number>();
    if (leadIds.length) {
      const { data: replies, error: replyError } = await auth.db.from("campaign_replies").select("lead_id").in("lead_id", leadIds);
      if (replyError) throw replyError;
      for (const reply of replies || []) if (reply.lead_id) replyCounts.set(reply.lead_id, (replyCounts.get(reply.lead_id) || 0) + 1);
    }
    return NextResponse.json({
      leads: leads.map((lead) => ({ ...lead, campaign_reply_count: replyCounts.get(lead.id) || 0 })),
      total: count || 0,
      page,
      pageSize,
      totalPages: Math.max(1, Math.ceil((count || 0) / pageSize)),
    });
  } catch (error) {
    return jsonError(errorMessage(error), 500);
  }
}

export async function POST(request: Request) {
  try {
    const auth = await getAuthedAdmin();
    if (!auth) return jsonError("Unauthorized", 401);
    const body = await request.json().catch(() => null) as { contactId?: unknown } | null;
    const contactId = String(body?.contactId || "");
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(contactId)) return jsonError("Choose a valid contact to add as a lead.", 400);
    const { data: contact, error: contactError } = await auth.db.from("contacts").select("id").eq("id", contactId).maybeSingle();
    if (contactError) throw contactError;
    if (!contact) return jsonError("The selected contact does not exist.", 404);
    const { data, error } = await auth.db.from("leads").insert({ contact_id: contactId, stage: "new", source: "manual" }).select("id").single();
    if (error?.code === "23505") return jsonError("This contact is already in your leads pipeline.", 409);
    if (error) throw error;
    return NextResponse.json({ id: data.id, message: "Lead added to the pipeline." }, { status: 201 });
  } catch (error) {
    return jsonError(errorMessage(error), 500);
  }
}
