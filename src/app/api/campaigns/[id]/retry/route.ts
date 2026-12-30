import { NextResponse } from "next/server";
import { getAuthedAdmin } from "@/lib/supabase/server";
import { errorMessage, jsonError } from "@/lib/http";

export const dynamic = "force-dynamic";

export async function POST(_request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const auth = await getAuthedAdmin();
    if (!auth) return jsonError("Unauthorized", 401);
    const { id } = await context.params;
    const { data: campaign, error: campaignError } = await auth.db.from("campaigns").select("id,status,failed_count").eq("id", id).maybeSingle();
    if (campaignError) throw campaignError;
    if (!campaign) return jsonError("Campaign not found.", 404);
    if (!["completed", "failed", "running", "queued"].includes(campaign.status)) return jsonError("This campaign cannot be retried in its current state.", 409);

    const now = new Date().toISOString();
    const { data: retried, error: retryError } = await auth.db.from("campaign_recipients")
      .update({ status: "queued", attempt_count: 0, error_message: null, failed_at: null, retry_after: null, processing_started_at: null, queued_at: now })
      .eq("campaign_id", id).eq("status", "failed").is("wamid", null).not("contact_id", "is", null)
      .select("id");
    if (retryError) throw retryError;
    const count = retried?.length || 0;
    if (!count) return jsonError("There are no safely retryable failed recipients. Messages already accepted by WhatsApp are not resent.", 409);

    const { error: statusError } = await auth.db.from("campaigns").update({ status: "queued", completed_at: null }).eq("id", id);
    if (statusError) throw statusError;
    const { error: statsError } = await auth.db.rpc("refresh_campaign_stats", { p_campaign_id: id });
    if (statsError) throw statsError;
    return NextResponse.json({ queued: count, message: `${count} failed recipient(s) returned to the queue.` });
  } catch (error) {
    return jsonError(errorMessage(error), 500);
  }
}
