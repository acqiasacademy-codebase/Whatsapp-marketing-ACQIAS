import { NextResponse } from "next/server";
import { getAuthedAdmin } from "@/lib/supabase/server";
import { errorMessage, jsonError } from "@/lib/http";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    const auth = await getAuthedAdmin();
    if (!auth) return jsonError("Unauthorized", 401);
    const tag = (new URL(request.url).searchParams.get("tag") || "").trim().slice(0, 40);
    let countQuery = auth.db.from("contacts").select("id", { count: "exact", head: true }).eq("opted_in", true).is("unsubscribed_at", null);
    let sampleQuery = auth.db.from("contacts").select("id,name,phone,email,tags,custom_fields").eq("opted_in", true).is("unsubscribed_at", null);
    if (tag) {
      countQuery = countQuery.contains("tags", [tag]);
      sampleQuery = sampleQuery.contains("tags", [tag]);
    }
    const [{ count, error: countError }, { data: sample, error: sampleError }] = await Promise.all([
      countQuery,
      sampleQuery.order("created_at", { ascending: true }).limit(3),
    ]);
    if (countError) throw countError;
    if (sampleError) throw sampleError;
    return NextResponse.json({ tag: tag || null, count: count || 0, sample: sample || [] });
  } catch (error) {
    return jsonError(errorMessage(error), 500);
  }
}
