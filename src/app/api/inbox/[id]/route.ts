import { NextResponse } from "next/server";
import { getAuthedAdmin } from "@/lib/supabase/server";
import { jsonError, errorMessage } from "@/lib/http";

export const dynamic = "force-dynamic";

export async function GET(_request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const auth = await getAuthedAdmin();
    if (!auth) return jsonError("Unauthorized", 401);
    const { id } = await context.params;
    const { data: conversation, error } = await auth.db.from("conversations").select("*").eq("id", id).single();
    if (error || !conversation) return jsonError("Conversation not found.", 404);
    const [
      { data: contact, error: contactError },
      { data: messages, error: messageError },
      { data: latestInbound, error: latestInboundError },
    ] = await Promise.all([
      auth.db.from("contacts").select("id,name,phone,email,opted_in,unsubscribed_at").eq("id", conversation.contact_id).single(),
      auth.db.from("messages").select("id,direction,message_type,body,status,created_at,wamid,error_message").eq("conversation_id", id).order("created_at", { ascending: false }).limit(300),
      auth.db.from("messages").select("created_at").eq("conversation_id", id).eq("direction", "inbound").order("created_at", { ascending: false }).limit(1).maybeSingle(),
    ]);
    if (contactError) throw contactError;
    if (messageError) throw messageError;
    if (latestInboundError) throw latestInboundError;
    const { error: unreadError } = await auth.db.from("conversations").update({ unread_count: 0 }).eq("id", id);
    if (unreadError) throw unreadError;
    return NextResponse.json({
      conversation: { ...conversation, contact, lastInboundAt: latestInbound?.created_at || null },
      messages: (messages || []).reverse(),
      // Let the browser calculate the reply window against the server clock,
      // not a potentially misconfigured device clock.
      serverNow: new Date().toISOString(),
    });
  } catch (error) {
    return jsonError(errorMessage(error), 500);
  }
}
