import { NextResponse } from "next/server";
import { getAuthedAdmin } from "@/lib/supabase/server";
import { readContactFilters } from "@/lib/contact-filters";
import { errorMessage, jsonError } from "@/lib/http";

export const dynamic = "force-dynamic";

function csvCell(value: unknown) {
  const raw = String(value ?? "");
  const safe = /^[\s]*[=+\-@]/.test(raw) ? `'${raw}` : raw;
  return `"${safe.replace(/"/g, '""')}"`;
}

export async function GET(request: Request) {
  try {
    const auth = await getAuthedAdmin();
    if (!auth) return jsonError("Unauthorized", 401);
    const filters = readContactFilters(new URL(request.url));
    const rows: Array<{ name: string; phone: string; email: string | null; opted_in: boolean; unsubscribed_at: string | null; tags: string[] }> = [];
    const pageSize = 1000;
    let offset = 0;
    while (true) {
      let query = auth.db.from("contacts").select("name,phone,email,opted_in,unsubscribed_at,tags", { count: offset === 0 ? "exact" : undefined });
      if (filters.search) {
        const pattern = `%${filters.search}%`;
        query = query.or(`name.ilike.${pattern},phone.ilike.${pattern},email.ilike.${pattern}`);
      }
      if (filters.status === "opted_in") query = query.eq("opted_in", true).is("unsubscribed_at", null);
      else if (filters.status === "not_opted_in") query = query.or("opted_in.eq.false,unsubscribed_at.not.is.null");
      if (filters.tag) query = query.contains("tags", [filters.tag]);
      const { data, error, count } = await query.order("created_at", { ascending: false }).order("id", { ascending: false }).range(offset, offset + pageSize - 1);
      if (error) throw error;
      if (offset === 0 && (count || 0) > 50000) return jsonError("This export contains more than 50,000 contacts. Narrow your filters and export smaller batches.", 413);
      rows.push(...(data || []));
      if (!data || data.length < pageSize) break;
      offset += pageSize;
    }
    const headers = ["name", "phone", "email", "opted_in", "tags"];
    const lines = [headers.join(","), ...rows.map((contact) => [contact.name, contact.phone, contact.email, contact.opted_in && !contact.unsubscribed_at ? "yes" : "no", (contact.tags || []).join(";")].map(csvCell).join(","))];
    return new NextResponse(lines.join("\r\n"), {
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": 'attachment; filename="contacts-export.csv"',
        "Cache-Control": "no-store",
      },
    });
  } catch (error) {
    return jsonError(errorMessage(error), 500);
  }
}
