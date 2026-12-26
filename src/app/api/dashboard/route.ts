import { NextResponse } from "next/server";
import { addDays, subDays, format } from "date-fns";
import { getAuthedAdmin } from "@/lib/supabase/server";
import { jsonError, errorMessage } from "@/lib/http";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const auth = await getAuthedAdmin();
    if (!auth) return jsonError("Unauthorized", 401);
    const { db } = auth;
    const [contacts, eligible, campaigns, outbound, delivered, read, failed, recentCampaigns] = await Promise.all([
      db.from("contacts").select("id", { count: "exact", head: true }),
      db.from("contacts").select("id", { count: "exact", head: true }).eq("opted_in", true).is("unsubscribed_at", null),
      db.from("campaigns").select("id", { count: "exact", head: true }),
      db.from("messages").select("id", { count: "exact", head: true }).eq("direction", "outbound"),
      db.from("messages").select("id", { count: "exact", head: true }).eq("direction", "outbound").in("status", ["delivered", "read"]),
      db.from("messages").select("id", { count: "exact", head: true }).eq("direction", "outbound").eq("status", "read"),
      db.from("messages").select("id", { count: "exact", head: true }).eq("direction", "outbound").eq("status", "failed"),
      db.from("campaigns").select("id,name,status,total_recipients,sent_count,delivered_count,read_count,failed_count,created_at").order("created_at", { ascending: false }).limit(5),
    ]);

    const errors = [contacts, eligible, campaigns, outbound, delivered, read, failed, recentCampaigns].filter((result) => result.error);
    if (errors.length) throw errors[0].error;

    const chart = await Promise.all(Array.from({ length: 7 }, async (_, index) => {
      const date = subDays(new Date(), 6 - index);
      const start = new Date(date.getFullYear(), date.getMonth(), date.getDate()).toISOString();
      const end = addDays(new Date(date.getFullYear(), date.getMonth(), date.getDate()), 1).toISOString();
      const { count, error } = await db.from("messages").select("id", { count: "exact", head: true })
        .eq("direction", "outbound").gte("created_at", start).lt("created_at", end);
      if (error) throw error;
      return { day: format(date, "EEE"), sent: count || 0 };
    }));

    const totalOutbound = outbound.count || 0;
    const deliveredCount = delivered.count || 0;
    const readCount = read.count || 0;
    const failedCount = failed.count || 0;
    return NextResponse.json({
      stats: {
        contacts: contacts.count || 0,
        optedIn: eligible.count || 0,
        campaigns: campaigns.count || 0,
        sent: totalOutbound,
        delivered: deliveredCount,
        read: readCount,
        failed: failedCount,
        deliveryRate: totalOutbound ? Math.round((deliveredCount / totalOutbound) * 100) : 0,
      },
      chart,
      recentCampaigns: recentCampaigns.data || [],
    });
  } catch (error) {
    return jsonError(errorMessage(error), 500);
  }
}
