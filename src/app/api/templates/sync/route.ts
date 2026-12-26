import { NextResponse } from "next/server";
import { getAuthedAdmin } from "@/lib/supabase/server";
import {
  graphRequest,
  isWhatsAppConfigured,
  WhatsAppApiError,
  type MetaTemplate,
} from "@/lib/whatsapp/client";
import { errorMessage, jsonError } from "@/lib/http";

export const maxDuration = 30;

const PAGE_SIZE = 100;
const MAX_PAGES = 50;

type TemplatesResponse = {
  data?: MetaTemplate[];
  paging?: {
    next?: string;
    cursors?: { after?: string };
  };
};

function getNextCursor(response: TemplatesResponse): string | null {
  if (!response.paging?.next) return null;
  if (response.paging.cursors?.after) return response.paging.cursors.after;

  let nextUrl: URL;
  try {
    nextUrl = new URL(response.paging.next);
  } catch {
    throw new Error("Meta returned an invalid template pagination URL.");
  }

  const cursor = nextUrl.searchParams.get("after");
  if (!cursor) throw new Error("Meta supplied a next page without a pagination cursor.");
  return cursor;
}

function getMetaNextStep(code?: number): string {
  switch (code) {
    case 200:
      return "Confirm the access token has whatsapp_business_management permission and that its System User has access to this WhatsApp Business Account.";
    case 190:
      return "The WhatsApp access token is invalid or expired. Check the server-side System User token.";
    case 100:
      return "Confirm WHATSAPP_BUSINESS_ACCOUNT_ID is the WABA ID, not the phone number ID or Business Portfolio ID.";
    default:
      return "Check the WhatsApp Business Account, access token permissions and Meta Graph API status.";
  }
}

export async function POST() {
  try {
    const auth = await getAuthedAdmin();
    if (!auth) return jsonError("Unauthorized", 401);

    if (!isWhatsAppConfigured()) {
      return jsonError(
        "WhatsApp Cloud API credentials are incomplete. Check WHATSAPP_ACCESS_TOKEN, WHATSAPP_PHONE_NUMBER_ID and WHATSAPP_BUSINESS_ACCOUNT_ID in your server environment.",
        400,
      );
    }

    const businessAccountId = process.env.WHATSAPP_BUSINESS_ACCOUNT_ID!.trim();
    const phoneNumberId = process.env.WHATSAPP_PHONE_NUMBER_ID!.trim();

    if (businessAccountId === phoneNumberId) {
      return jsonError(
        "WHATSAPP_BUSINESS_ACCOUNT_ID and WHATSAPP_PHONE_NUMBER_ID must be different Meta IDs. Set WHATSAPP_BUSINESS_ACCOUNT_ID to the WhatsApp Business Account (WABA) ID.",
        400,
      );
    }

    const fields = "id,name,language,status,category,components";
    const allTemplates: MetaTemplate[] = [];
    let after: string | null = null;
    let pageCount = 0;

    do {
      const query = new URLSearchParams({ fields, limit: String(PAGE_SIZE) });
      if (after) query.set("after", after);

      const page = await graphRequest<TemplatesResponse>(
        `${businessAccountId}/message_templates?${query.toString()}`,
      );
      pageCount += 1;

      if (!Array.isArray(page.data)) {
        throw new Error("Meta returned an unexpected template response. Please try again or check the WhatsApp Business Account permissions.");
      }

      allTemplates.push(...page.data);

      const nextAfter = getNextCursor(page);
      if (nextAfter && nextAfter === after) {
        throw new Error("Meta returned an invalid pagination cursor. Template sync stopped to avoid importing duplicate pages.");
      }
      after = nextAfter;

      if (after && pageCount >= MAX_PAGES) {
        throw new Error(`Template sync reached the safety limit of ${MAX_PAGES * PAGE_SIZE} templates. Contact support before increasing this limit.`);
      }
    } while (after);

    const templates = Array.from(
      new Map<string, MetaTemplate>(
        allTemplates.map((template): [string, MetaTemplate] => [template.id, template]),
      ).values(),
    );

    if (templates.length === 0) {
      return NextResponse.json({
        synced: 0,
        fetched: 0,
        empty: true,
        message: "Meta returned no message templates for the configured WhatsApp Business Account. Confirm that your templates are listed under the same WABA in WhatsApp Manager.",
      });
    }

    const syncedAt = new Date().toISOString();
    const rows = templates.map((template) => ({
      meta_id: template.id,
      name: template.name,
      language: template.language,
      category: template.category || "UTILITY",
      status: template.status || "UNKNOWN",
      components: template.components || [],
      synced_at: syncedAt,
    }));

    const { error } = await auth.db
      .from("templates")
      .upsert(rows, { onConflict: "meta_id" });

    if (error) {
      const message = errorMessage(error);
      if ((error as { code?: string }).code === "42501") {
        throw new Error(
          `Supabase denied permission to save WhatsApp templates. Run supabase/migrations/003_service_role_table_privileges.sql in the Supabase SQL Editor. Original error: ${message}`,
        );
      }
      throw new Error(`Meta returned ${templates.length} template(s), but Supabase could not save them: ${message}`);
    }

    const approved = templates.filter((template) => template.status === "APPROVED").length;
    return NextResponse.json({
      synced: templates.length,
      fetched: templates.length,
      approved,
      pageCount,
      message: `${templates.length} template(s) synced from Meta. ${approved} approved and available for campaigns.`,
    });
  } catch (error) {
    if (error instanceof WhatsAppApiError) {
      return jsonError(
        `Meta Graph API error${error.code ? ` (${error.code})` : ""}: ${error.message}`,
        502,
        { provider: "meta", code: error.code, nextStep: getMetaNextStep(error.code) },
      );
    }

    return jsonError(errorMessage(error), 500);
  }
}
