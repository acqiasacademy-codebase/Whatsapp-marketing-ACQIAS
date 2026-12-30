import { NextResponse } from "next/server";
import { getAuthedAdmin } from "@/lib/supabase/server";
import { errorMessage, jsonError } from "@/lib/http";

export const dynamic = "force-dynamic";

function csvCell(value: unknown) {
  const raw = String(value ?? "");
  const safe = /^[\s]*[=+\-@]/.test(raw) ? `'${raw}` : raw;
  return `"${safe.replace(/"/g, '""')}"`;
}

export async function GET(_request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const auth = await getAuthedAdmin();
    if (!auth) return jsonError("Unauthorized", 401);
    const { id } = await context.params;
    const { data: campaign, error: campaignError } = await auth.db.from("campaigns").select("id,name").eq("id", id).maybeSingle();
    if (campaignError) throw campaignError;
    if (!campaign) return jsonError("Campaign not found.", 404);

    const rows: Array<Record<string, unknown>> = [];
    const pageSize = 1000;
    let offset = 0;
    while (true) {
      const { data, count, error } = await auth.db.from("campaign_recipients")
        .select("contact_id,contact_name,phone,status,attempt_count,error_message,queued_at,sent_at,delivered_at,read_at,wamid", { count: offset === 0 ? "exact" : undefined })
        .eq("campaign_id", id).order("queued_at", { ascending: true }).order("id", { ascending: true }).range(offset, offset + pageSize - 1);
      if (error) throw error;
      if (offset === 0 && (count || 0) > 50000) return jsonError("This campaign has more than 50,000 recipients. Use the in-app status filters to review smaller batches.", 413);
      rows.push(...(data || []));
      if (!data || data.length < pageSize) break;
      offset += pageSize;
    }

    const ids = [...new Set(rows.map((row) => String(row.contact_id || "")).filter(Boolean))];
    const names = new Map<string, string>();
    for (let index = 0; index < ids.length; index += 500) {
      const { data, error } = await auth.db.from("contacts").select("id,name").in("id", ids.slice(index, index + 500));
      if (error) throw error;
      for (const contact of data || []) names.set(contact.id, contact.name);
    }

    const headers = ["campaign", "name", "phone", "status", "attempt_count", "error_message", "queued_at", "sent_at", "delivered_at", "read_at", "whatsapp_message_id"];
    const lines = [headers.join(","), ...rows.map((row) => [campaign.name, String(row.contact_name || names.get(String(row.contact_id || "")) || "Unknown contact"), row.phone, row.status, row.attempt_count, row.error_message, row.queued_at, row.sent_at, row.delivered_at, row.read_at, row.wamid].map(csvCell).join(","))];
    const safeFilenameId = id.replace(/[^a-zA-Z0-9-]/g, "").slice(0, 40) || "export";
    return new NextResponse(lines.join("\r\n"), {
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="campaign-${safeFilenameId}-recipients.csv"`,
        "Cache-Control": "no-store",
      },
    });
  } catch (error) {
    return jsonError(errorMessage(error), 500);
  }
}
