import { NextResponse } from "next/server";
import { getAuthedAdmin } from "@/lib/supabase/server";
import { errorMessage, jsonError } from "@/lib/http";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const auth = await getAuthedAdmin();
    if (!auth) return jsonError("Unauthorized", 401);
    const tags = new Map<string, string>();
    const pageSize = 1000;
    let offset = 0;
    while (true) {
      const { data, error } = await auth.db.from("contacts").select("tags")
        .order("created_at", { ascending: false }).order("id", { ascending: false }).range(offset, offset + pageSize - 1);
      if (error) throw error;
      for (const row of data || []) {
        for (const value of Array.isArray(row.tags) ? row.tags : []) {
          const tag = String(value || "").trim();
          if (tag) tags.set(tag.toLowerCase(), tag);
        }
      }
      if (!data || data.length < pageSize) break;
      offset += pageSize;
      if (offset >= 100000) break;
    }
    return NextResponse.json({ tags: Array.from(tags.values()).sort((a, b) => a.localeCompare(b)) });
  } catch (error) {
    return jsonError(errorMessage(error), 500);
  }
}
