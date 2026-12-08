import { NextResponse } from "next/server";
import { getAuthedAdmin } from "@/lib/supabase/server";
import { graphRequest, isWhatsAppConfigured } from "@/lib/whatsapp/client";
import { jsonError, errorMessage } from "@/lib/http";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const auth = await getAuthedAdmin();
    if (!auth) return jsonError("Unauthorized", 401);
    const configured = isWhatsAppConfigured();
    if (!configured) {
      return NextResponse.json({ configured: false, connected: false, phone: null, verifiedName: null, message: "Add WhatsApp API credentials to .env.local." });
    }
    const phoneId = process.env.WHATSAPP_PHONE_NUMBER_ID!;
    try {
      const result = await graphRequest<{ display_phone_number?: string; verified_name?: string; quality_rating?: string; code_verification_status?: string }>(
        `${phoneId}?fields=display_phone_number,verified_name,quality_rating,code_verification_status`,
      );
      return NextResponse.json({ configured: true, connected: true, phone: result.display_phone_number, verifiedName: result.verified_name, quality: result.quality_rating, verification: result.code_verification_status });
    } catch (error) {
      return NextResponse.json({ configured: true, connected: false, message: errorMessage(error) });
    }
  } catch (error) {
    return jsonError(errorMessage(error), 500);
  }
}
