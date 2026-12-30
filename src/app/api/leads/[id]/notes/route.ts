import { NextResponse } from "next/server";
import { getAuthedAdmin } from "@/lib/supabase/server";
import { errorMessage, jsonError } from "@/lib/http";

export const dynamic = "force-dynamic";

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const auth = await getAuthedAdmin();
    if (!auth) return jsonError("Unauthorized", 401);
    const { id } = await context.params;
    const body = await request.json().catch(() => null) as { note?: unknown; conversationId?: unknown } | null;
    const note = String(body?.note || "").trim();
    if (!note || note.length > 5000) return jsonError("Notes must contain between 1 and 5,000 characters.", 400);
    const { data: lead, error: leadError } = await auth.db.from("leads").select("id,contact_id,conversation_id").eq("id", id).maybeSingle();
    if (leadError) throw leadError;
    if (!lead) return jsonError("Lead not found.", 404);
    const requestedConversationId = body?.conversationId ? String(body.conversationId) : lead.conversation_id;
    if (requestedConversationId) {
      const { data: conversation, error: conversationError } = await auth.db.from("conversations").select("id").eq("id", requestedConversationId).eq("contact_id", lead.contact_id).maybeSingle();
      if (conversationError) throw conversationError;
      if (!conversation) return jsonError("The selected conversation does not belong to this lead.", 400);
    }
    const { data, error } = await auth.db.from("lead_notes").insert({
      lead_id: id,
      conversation_id: requestedConversationId || null,
      author_id: auth.user.id,
      note,
    }).select("id,lead_id,conversation_id,author_id,note,created_at").single();
    if (error) throw error;
    return NextResponse.json({ note: data, message: "Internal note saved." }, { status: 201 });
  } catch (error) {
    return jsonError(errorMessage(error), 500);
  }
}
