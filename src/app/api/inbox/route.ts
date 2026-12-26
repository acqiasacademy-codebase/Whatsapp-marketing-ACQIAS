import { NextResponse } from "next/server";
import { getAuthedAdmin } from "@/lib/supabase/server";
import { jsonError, errorMessage } from "@/lib/http";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const auth = await getAuthedAdmin();
    if (!auth) return jsonError("Unauthorized", 401);
    const { db } = auth;
    const { data: conversations, error } = await db.from("conversations")
      .select("id,contact_id,unread_count,last_message_at,last_message_preview,updated_at")
      .order("last_message_at", { ascending: false, nullsFirst: false }).limit(200);
    if (error) throw error;
    if (!conversations?.length) return NextResponse.json({ conversations: [] });
    const contactIds = [...new Set(conversations.map((conversation) => conversation.contact_id))];
    const { data: contacts, error: contactError } = await db.from("contacts")
      .select("id,name,phone,email,opted_in,unsubscribed_at").in("id", contactIds);
    if (contactError) throw contactError;
    const contactMap = new Map((contacts || []).map((contact) => [contact.id, contact]));
    return NextResponse.json({ conversations: conversations.map((conversation) => ({ ...conversation, contact: contactMap.get(conversation.contact_id) || null })) });
  } catch (error) {
    return jsonError(errorMessage(error), 500);
  }
}
