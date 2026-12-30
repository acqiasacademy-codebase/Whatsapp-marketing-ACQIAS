import { NextResponse } from "next/server";
import { getAuthedAdmin } from "@/lib/supabase/server";
import { errorMessage, jsonError } from "@/lib/http";

export const dynamic = "force-dynamic";

export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const auth = await getAuthedAdmin();
    if (!auth) return jsonError("Unauthorized", 401);
    const { id } = await context.params;
    const url = new URL(request.url);
    const page = Math.max(1, Math.min(100000, Number.parseInt(url.searchParams.get("page") || "1", 10) || 1));
    const pageSize = Math.max(10, Math.min(100, Number.parseInt(url.searchParams.get("pageSize") || "50", 10) || 50));
    const status = (url.searchParams.get("status") || "all").toLowerCase();
    const { data: campaign, error: campaignError } = await auth.db.from("campaigns").select("*").eq("id", id).maybeSingle();
    if (campaignError) throw campaignError;
    if (!campaign) return jsonError("Campaign not found.", 404);

    let recipientsQuery = auth.db.from("campaign_recipients")
      .select("id,contact_id,contact_name,phone,status,attempt_count,error_message,queued_at,sent_at,delivered_at,read_at,wamid", { count: "exact" })
      .eq("campaign_id", id);
    if (["queued", "processing", "sent", "delivered", "read", "failed", "unknown", "cancelled"].includes(status)) recipientsQuery = recipientsQuery.eq("status", status);
    const offset = (page - 1) * pageSize;
    const [{ data: recipients, count, error: recipientsError }, queuedResult, processingResult, cancelledResult] = await Promise.all([
      recipientsQuery.order("queued_at", { ascending: true }).order("id", { ascending: true }).range(offset, offset + pageSize - 1),
      auth.db.from("campaign_recipients").select("id", { count: "exact", head: true }).eq("campaign_id", id).eq("status", "queued"),
      auth.db.from("campaign_recipients").select("id", { count: "exact", head: true }).eq("campaign_id", id).eq("status", "processing"),
      auth.db.from("campaign_recipients").select("id", { count: "exact", head: true }).eq("campaign_id", id).eq("status", "cancelled"),
    ]);
    if (recipientsError) throw recipientsError;
    if (queuedResult.error) throw queuedResult.error;
    if (processingResult.error) throw processingResult.error;
    if (cancelledResult.error) throw cancelledResult.error;

    const contactIds = [...new Set((recipients || []).map((recipient) => recipient.contact_id).filter((id): id is string => Boolean(id)))];
    const { data: contacts, error: contactsError } = contactIds.length
      ? await auth.db.from("contacts").select("id,name").in("id", contactIds)
      : { data: [], error: null };
    if (contactsError) throw contactsError;
    const names = new Map((contacts || []).map((contact) => [contact.id, contact.name]));
    const total = count || 0;
    return NextResponse.json({
      campaign,
      recipients: (recipients || []).map((recipient) => ({ ...recipient, name: (recipient as typeof recipient & { contact_name?: string | null }).contact_name || names.get(recipient.contact_id || "") || "Unknown contact" })),
      total,
      queue: { queued: queuedResult.count || 0, processing: processingResult.count || 0, cancelled: cancelledResult.count || 0 },
      page,
      pageSize,
      totalPages: Math.max(1, Math.ceil(total / pageSize)),
    });
  } catch (error) {
    return jsonError(errorMessage(error), 500);
  }
}

export async function PATCH(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const auth = await getAuthedAdmin();
    if (!auth) return jsonError("Unauthorized", 401);
    const { id } = await context.params;
    const body = await request.json().catch(() => null) as { action?: unknown } | null;
    if (body?.action !== "cancel") return jsonError("Unsupported campaign action.", 400);
    const { data: campaign, error: lookupError } = await auth.db.from("campaigns").select("id,status").eq("id", id).maybeSingle();
    if (lookupError) throw lookupError;
    if (!campaign) return jsonError("Campaign not found.", 404);
    if (!["draft", "queued", "running"].includes(campaign.status)) return jsonError("This campaign can no longer be cancelled.", 409);
    const { data: cancelledCampaign, error: campaignError } = await auth.db.from("campaigns")
      .update({ status: "cancelled", completed_at: new Date().toISOString() })
      .eq("id", id).in("status", ["draft", "queued", "running"]).select("id").maybeSingle();
    if (campaignError) throw campaignError;
    if (!cancelledCampaign) return jsonError("The campaign changed state and can no longer be cancelled.", 409);
    const { error: recipientsError } = await auth.db.from("campaign_recipients").update({ status: "cancelled", error_message: "Cancelled by an administrator." }).eq("campaign_id", id).eq("status", "queued");
    if (recipientsError) throw recipientsError;
    return NextResponse.json({ message: "Campaign cancelled. A message already being submitted to WhatsApp may still complete." });
  } catch (error) {
    return jsonError(errorMessage(error), 500);
  }
}

export async function DELETE(_request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const auth = await getAuthedAdmin();
    if (!auth) return jsonError("Unauthorized", 401);
    const { id } = await context.params;
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id)) {
      return jsonError("A valid campaign ID is required.", 400);
    }

    const { data: campaign, error: campaignError } = await auth.db.from("campaigns")
      .select("id,status,header_media_path")
      .eq("id", id)
      .maybeSingle();
    if (campaignError) throw campaignError;
    if (!campaign) return jsonError("Campaign not found.", 404);
    if (["queued", "running"].includes(campaign.status)) {
      return jsonError("Cancel the campaign and wait for all processing recipients to finish before deleting it.", 409);
    }

    const [{ count: queuedCount, error: queuedError }, { count: processingCount, error: processingError }] = await Promise.all([
      auth.db.from("campaign_recipients").select("id", { count: "exact", head: true }).eq("campaign_id", id).eq("status", "queued"),
      auth.db.from("campaign_recipients").select("id", { count: "exact", head: true }).eq("campaign_id", id).eq("status", "processing"),
    ]);
    if (queuedError) throw queuedError;
    if (processingError) throw processingError;
    if ((queuedCount || 0) > 0 || (processingCount || 0) > 0) {
      return jsonError("This campaign still has queued or processing recipients. Cancel it and refresh the details before deleting.", 409);
    }

    // Campaign deletion cascades to recipient rows; raw message history remains
    // with its nullable campaign/recipient links set to null. The campaign-level
    // reporting row is intentionally removed with the campaign.
    const { data: deleted, error: deleteError } = await auth.db.from("campaigns")
      .delete()
      .eq("id", id)
      .not("status", "in", "(queued,running)")
      .select("id")
      .maybeSingle();
    if (deleteError) throw deleteError;
    if (!deleted) return jsonError("The campaign changed state before it could be deleted. Refresh and try again.", 409);

    let warning: string | undefined;
    const mediaPath = typeof campaign.header_media_path === "string" ? campaign.header_media_path : "";
    // Storage paths are scoped to the signed-in user's UUID. Never use a path
    // from an unrelated row to remove another user's upload.
    if (mediaPath && mediaPath.startsWith(`${auth.user.id}/`) && !mediaPath.includes("..") && mediaPath.split("/").length === 2) {
      const { error: storageError } = await auth.db.storage.from("campaign-media").remove([mediaPath]);
      if (storageError) {
        console.error(`Campaign ${id} was deleted, but media cleanup failed:`, storageError);
        warning = "The campaign media file could not be removed from storage and may need manual cleanup.";
      }
    }

    return NextResponse.json({ deleted: true, warning });
  } catch (error) {
    return jsonError(errorMessage(error), 500);
  }
}
