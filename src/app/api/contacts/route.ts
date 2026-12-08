import { NextResponse } from "next/server";
import { getAuthedAdmin } from "@/lib/supabase/server";
import { jsonError, errorMessage } from "@/lib/http";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const auth = await getAuthedAdmin();
    if (!auth) return jsonError("Unauthorized", 401);
    const { data, error, count } = await auth.db
      .from("contacts")
      .select("id,name,phone,email,tags,opted_in,opted_in_at,unsubscribed_at,custom_fields,created_at", { count: "exact" })
      .order("created_at", { ascending: false })
      .limit(2000);
    if (error) throw error;
    return NextResponse.json({ contacts: data || [], total: count || 0 });
  } catch (error) {
    return jsonError(errorMessage(error), 500);
  }
}
