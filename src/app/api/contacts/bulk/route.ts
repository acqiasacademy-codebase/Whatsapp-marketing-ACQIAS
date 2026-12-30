import { NextResponse } from "next/server";
import { getAuthedAdmin } from "@/lib/supabase/server";
import { errorMessage, jsonError } from "@/lib/http";

export const dynamic = "force-dynamic";

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const MAX_BULK_CONTACTS = 100;

type BulkAction = "opt_in" | "opt_out" | "delete";

export async function POST(request: Request) {
  try {
    const auth = await getAuthedAdmin();
    if (!auth) return jsonError("Unauthorized", 401);

    const body = await request.json().catch(() => null) as { ids?: unknown; action?: unknown; consentConfirmed?: unknown } | null;
    if (!body || typeof body !== "object" || Array.isArray(body)) return jsonError("The bulk contact request is invalid.", 400);

    const action = body.action as BulkAction;
    if (!["opt_in", "opt_out", "delete"].includes(action)) return jsonError("Choose a valid bulk contact action.", 400);
    if (!Array.isArray(body.ids)) return jsonError("Select at least one contact.", 400);

    const ids = Array.from(new Set(body.ids.filter((value): value is string => typeof value === "string")));
    if (!ids.length || ids.length !== body.ids.length || ids.some((id) => !UUID_PATTERN.test(id))) {
      return jsonError("The selected contact IDs are invalid.", 400);
    }
    if (ids.length > MAX_BULK_CONTACTS) return jsonError(`Select no more than ${MAX_BULK_CONTACTS} contacts per bulk action.`, 400);
    if (action === "opt_in" && body.consentConfirmed !== true) {
      return jsonError("Confirm that every selected person has explicitly agreed to receive WhatsApp marketing messages.", 400);
    }

    const now = new Date().toISOString();
    if (action === "opt_in" || action === "opt_out") {
      const updates = action === "opt_in"
        ? { opted_in: true, opt_in_source: "manual_bulk", opted_in_at: now, unsubscribed_at: null, updated_at: now }
        : { opted_in: false, unsubscribed_at: now, updated_at: now };
      const { data, error } = await auth.db.from("contacts").update(updates).in("id", ids).select("id");
      if (error) throw error;
      const updated = data?.length || 0;
      return NextResponse.json({ action, updated, message: `${updated} contact(s) ${action === "opt_in" ? "opted in" : "opted out"}.` });
    }

    let deleted = 0;
    const failedIds: string[] = [];
    for (const id of ids) {
      const { data, error } = await auth.db.rpc("delete_contact_and_anonymize", { p_contact_id: id });
      if (error) {
        if (["42883", "PGRST202"].includes((error as { code?: string }).code || "")) {
          return jsonError("Contact deletion is not enabled in the database yet. Apply supabase/migrations/005_contact_deletion_and_history.sql and try again.", 409);
        }
        failedIds.push(id);
        continue;
      }
      if (data) deleted += 1;
      else failedIds.push(id);
    }

    return NextResponse.json({
      action,
      deleted,
      failed: failedIds.length,
      failedIds,
      message: failedIds.length
        ? `${deleted} contact(s) deleted. ${failedIds.length} could not be deleted; refresh and retry those records.`
        : `${deleted} contact(s) permanently deleted.`,
    });
  } catch (error) {
    return jsonError(errorMessage(error), 500);
  }
}
