import { NextResponse } from "next/server";
import { getAuthedAdmin } from "@/lib/supabase/server";
import { jsonError, errorMessage } from "@/lib/http";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const auth = await getAuthedAdmin();
    if (!auth) return jsonError("Unauthorized", 401);

    const { data, error } = await auth.db.rpc("get_dashboard_overview_v2");
    if (error) {
      const code = (error as { code?: string }).code;
      if (code === "42883" || code === "PGRST202") {
        return jsonError("Dashboard data integration is not installed. Apply supabase/migrations/010_admin_access_and_data_integrity.sql, then refresh.", 503);
      }
      throw error;
    }
    if (!data || typeof data !== "object") return jsonError("The dashboard data query returned an invalid response.", 502);
    return NextResponse.json(data);
  } catch (error) {
    return jsonError(errorMessage(error), 500);
  }
}
