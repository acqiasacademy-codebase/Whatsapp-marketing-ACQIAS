import { NextResponse } from "next/server";
import { getAuthedAdmin } from "@/lib/supabase/server";
import { jsonError, errorMessage } from "@/lib/http";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const auth = await getAuthedAdmin();
    if (!auth) return jsonError("Unauthorized", 401);
    const { data, error } = await auth.db.from("templates")
      .select("id,meta_id,name,language,category,status,components,synced_at")
      .order("name", { ascending: true }).limit(500);
    if (error) throw error;
    return NextResponse.json({ templates: data || [] });
  } catch (error) {
    return jsonError(errorMessage(error), 500);
  }
}
