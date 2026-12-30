import { NextResponse } from "next/server";
import { getAuthedAdmin } from "@/lib/supabase/server";
import { errorMessage, jsonError } from "@/lib/http";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const auth = await getAuthedAdmin();
    if (!auth) return jsonError("Unauthorized", 401);

    const { data: report, error } = await auth.db.rpc("get_campaign_report");
    if (error) {
      const code = (error as { code?: string }).code;
      if (code === "42883" || code === "PGRST202") {
        return jsonError("Reporting database integration is not installed. Apply Supabase migrations 001 through 010 in order, then refresh.", 503);
      }
      throw error;
    }
    if (!report || typeof report !== "object") return jsonError("The reporting query returned an invalid response.", 502);
    return NextResponse.json(report);
  } catch (error) {
    return jsonError(errorMessage(error), 500);
  }
}
