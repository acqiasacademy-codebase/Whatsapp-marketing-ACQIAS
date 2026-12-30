import { NextResponse } from "next/server";
import { getAuthedAdmin } from "@/lib/supabase/server";
import { errorMessage, jsonError } from "@/lib/http";

export const dynamic = "force-dynamic";
const stages = ["new", "contacted", "follow_up", "proposal", "won", "lost"];

export async function GET(_request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const auth = await getAuthedAdmin();
    if (!auth) return jsonError("Unauthorized", 401);
    const { id } = await context.params;
    const [{ data: lead, error }, { data: notes, error: notesError }] = await Promise.all([
      auth.db.from("leads").select("id,contact_id,conversation_id,stage,source,assigned_to,follow_up_at,last_contacted_at,last_campaign_id,last_campaign_reply_at,converted_at,created_at,updated_at,contact:contacts!leads_contact_id_fkey(id,name,phone,email,tags,opted_in,unsubscribed_at)").eq("id", id).maybeSingle(),
      auth.db.from("lead_notes").select("id,lead_id,conversation_id,author_id,note,created_at").eq("lead_id", id).order("created_at", { ascending: false }).limit(100),
    ]);
    if (error) throw error;
    if (notesError) throw notesError;
    if (!lead) return jsonError("Lead not found.", 404);
    const { data: replies, error: repliesError } = await auth.db.from("campaign_replies").select("id,campaign_id,replied_at,campaign:campaigns(name)").eq("lead_id", id).order("replied_at", { ascending: false }).limit(100);
    if (repliesError) throw repliesError;
    return NextResponse.json({ lead, notes: notes || [], campaignReplies: replies || [] });
  } catch (error) {
    return jsonError(errorMessage(error), 500);
  }
}

export async function PATCH(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const auth = await getAuthedAdmin();
    if (!auth) return jsonError("Unauthorized", 401);
    const { id } = await context.params;
    const body = await request.json().catch(() => null) as Record<string, unknown> | null;
    if (!body || typeof body !== "object") return jsonError("Lead update is invalid.", 400);
    const updates: Record<string, unknown> = { updated_at: new Date().toISOString() };
    if (Object.hasOwn(body, "stage")) {
      const stage = String(body.stage || "");
      if (!stages.includes(stage)) return jsonError("Choose a valid lead stage.", 400);
      updates.stage = stage;
      if (stage === "won") updates.converted_at = new Date().toISOString();
      else updates.converted_at = null;
    }
    if (Object.hasOwn(body, "followUpAt")) {
      const value = body.followUpAt === null || body.followUpAt === "" ? null : String(body.followUpAt);
      if (value && (!Number.isFinite(Date.parse(value)) || Date.parse(value) < Date.now() - 86400000 * 365)) return jsonError("Enter a valid follow-up date.", 400);
      updates.follow_up_at = value;
    }
    if (Object.hasOwn(body, "assignedTo")) {
      const value = body.assignedTo ? String(body.assignedTo) : null;
      if (value && value !== auth.user.id) return jsonError("Only the current administrator can be assigned in this single-admin workspace.", 403);
      updates.assigned_to = value;
    }
    if (Object.keys(updates).length === 1) return jsonError("No lead changes were provided.", 400);
    const { data, error } = await auth.db.from("leads").update(updates).eq("id", id).select("id,stage,follow_up_at,assigned_to,converted_at,updated_at").maybeSingle();
    if (error) throw error;
    if (!data) return jsonError("Lead not found.", 404);
    return NextResponse.json({ lead: data, message: "Lead updated." });
  } catch (error) {
    return jsonError(errorMessage(error), 500);
  }
}
