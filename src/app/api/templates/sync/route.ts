import { NextResponse } from "next/server";
import { getAuthedAdmin } from "@/lib/supabase/server";
import { graphRequest, isWhatsAppConfigured, type MetaTemplate } from "@/lib/whatsapp/client";
import { jsonError, errorMessage } from "@/lib/http";

export const maxDuration = 30;

type TemplatesResponse = { data?: MetaTemplate[]; paging?: { next?: string } };

export async function POST() {
  try {
    const auth = await getAuthedAdmin();
    if (!auth) return jsonError("Unauthorized", 401);
    if (!isWhatsAppConfigured()) return jsonError("WhatsApp Cloud API credentials are incomplete. Add the WhatsApp values to .env.local.", 400);
    const businessAccountId = process.env.WHATSAPP_BUSINESS_ACCOUNT_ID!;
    const fields = "id,name,language,status,category,components";
    const result = await graphRequest<TemplatesResponse>(`${businessAccountId}/message_templates?fields=${fields}&limit=100`);
    const templates = result.data || [];
    if (templates.length) {
      const rows = templates.map((template) => ({
        meta_id: template.id,
        name: template.name,
        language: template.language,
        category: template.category || "UTILITY",
        status: template.status || "UNKNOWN",
        components: template.components || [],
        synced_at: new Date().toISOString(),
      }));
      const { error } = await auth.db.from("templates").upsert(rows, { onConflict: "meta_id" });
      if (error) throw error;
    }
    return NextResponse.json({ synced: templates.length, message: `${templates.length} template(s) synced from Meta.` });
  } catch (error) {
    return jsonError(errorMessage(error), 500);
  }
}
