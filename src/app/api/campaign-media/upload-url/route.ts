import { NextResponse } from "next/server";
import { getAuthedAdmin } from "@/lib/supabase/server";
import { errorMessage, jsonError } from "@/lib/http";

export const dynamic = "force-dynamic";

const BUCKET = "campaign-media";
const MEDIA_RULES = {
  IMAGE: { mimeTypes: ["image/jpeg", "image/png"], maxBytes: 5 * 1024 * 1024 },
  VIDEO: { mimeTypes: ["video/mp4"], maxBytes: 16 * 1024 * 1024 },
  DOCUMENT: { mimeTypes: ["application/pdf"], maxBytes: 100 * 1024 * 1024 },
} as const;

type MediaFormat = keyof typeof MEDIA_RULES;

export async function POST(request: Request) {
  try {
    const auth = await getAuthedAdmin();
    if (!auth) return jsonError("Unauthorized", 401);

    const body = await request.json().catch(() => null) as { format?: unknown; mimeType?: unknown; size?: unknown } | null;
    if (!body) return jsonError("The media upload request is invalid.", 400);

    const format = String(body.format || "").toUpperCase() as MediaFormat;
    const mimeType = String(body.mimeType || "").toLowerCase();
    const size = Number(body.size);
    const rule = MEDIA_RULES[format];
    if (!rule) return jsonError("This template header format is not supported for uploads.", 400);
    if (!(rule.mimeTypes as readonly string[]).includes(mimeType)) {
      return jsonError(`Choose a supported ${format.toLowerCase()} file (${rule.mimeTypes.join(" or ")}).`, 400);
    }
    if (!Number.isSafeInteger(size) || size <= 0 || size > rule.maxBytes) {
      return jsonError(`This ${format.toLowerCase()} file exceeds the ${Math.round(rule.maxBytes / (1024 * 1024))} MB upload limit.`, 400);
    }

    const extension = format === "IMAGE" ? (mimeType === "image/png" ? "png" : "jpg")
      : format === "VIDEO" ? "mp4" : "pdf";
    const path = `${auth.user.id}/${crypto.randomUUID()}.${extension}`;
    const { data, error } = await auth.db.storage.from(BUCKET).createSignedUploadUrl(path);
    if (error || !data) throw error || new Error("Could not create a secure Supabase upload URL.");

    return NextResponse.json({ path, token: data.token, bucket: BUCKET });
  } catch (error) {
    return jsonError(errorMessage(error), 500);
  }
}
