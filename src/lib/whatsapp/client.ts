const graphVersion = process.env.WHATSAPP_GRAPH_API_VERSION || "v27.0";

export class WhatsAppApiError extends Error {
  code?: number;
  errorData?: unknown;

  constructor(message: string, code?: number, errorData?: unknown) {
    super(message);
    this.name = "WhatsAppApiError";
    this.code = code;
    this.errorData = errorData;
  }
}

export function isWhatsAppConfigured() {
  return Boolean(
    process.env.WHATSAPP_ACCESS_TOKEN &&
    process.env.WHATSAPP_PHONE_NUMBER_ID &&
    process.env.WHATSAPP_BUSINESS_ACCOUNT_ID,
  );
}

export async function graphRequest<T>(path: string, init: RequestInit = {}): Promise<T> {
  const token = process.env.WHATSAPP_ACCESS_TOKEN;
  if (!token) throw new Error("WHATSAPP_ACCESS_TOKEN is not configured.");

  const response = await fetch(`https://graph.facebook.com/${graphVersion}/${path.replace(/^\//, "")}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
      ...(init.headers || {}),
    },
    cache: "no-store",
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = payload?.error;
    throw new WhatsAppApiError(
      error?.error_user_msg || error?.message || `WhatsApp API request failed (${response.status}).`,
      error?.code,
      payload,
    );
  }
  return payload as T;
}

export type TemplateComponent = {
  type?: string;
  format?: string;
  text?: string;
  [key: string]: unknown;
};

export type MetaTemplate = {
  id: string;
  name: string;
  language: string;
  status: string;
  category: string;
  components: TemplateComponent[];
};

export function getBodyVariableCount(components: TemplateComponent[] = []) {
  const body = components.find((component) => component.type === "BODY");
  const matches = body?.text?.match(/\{\{\s*\d+\s*\}\}/g) || [];
  const indexes = matches.map((match) => Number(match.replace(/[{}\s]/g, "")));
  return indexes.length ? Math.max(...indexes) : 0;
}

export function readContactValue(contact: Record<string, unknown>, key: string) {
  if (key === "name" || key === "phone" || key === "email") return String(contact[key] ?? "");
  if (key.startsWith("custom_fields.")) {
    const field = key.slice("custom_fields.".length);
    const customFields = (contact.custom_fields || {}) as Record<string, unknown>;
    return String(customFields[field] ?? "");
  }
  return String(contact[key] ?? "");
}

export async function sendTemplateMessage(input: {
  to: string;
  templateName: string;
  language: string;
  parameters?: string[];
}) {
  const phoneNumberId = process.env.WHATSAPP_PHONE_NUMBER_ID;
  if (!phoneNumberId) throw new Error("WHATSAPP_PHONE_NUMBER_ID is not configured.");
  const components = input.parameters?.length
    ? [{
        type: "body",
        parameters: input.parameters.map((text) => ({ type: "text", text: text || "-" })),
      }]
    : undefined;

  return graphRequest<{ messages?: Array<{ id: string }> }>(`${phoneNumberId}/messages`, {
    method: "POST",
    body: JSON.stringify({
      messaging_product: "whatsapp",
      recipient_type: "individual",
      to: input.to.replace(/^\+/, ""),
      type: "template",
      template: {
        name: input.templateName,
        language: { code: input.language },
        ...(components ? { components } : {}),
      },
    }),
  });
}

export async function sendTextMessage(to: string, body: string) {
  const phoneNumberId = process.env.WHATSAPP_PHONE_NUMBER_ID;
  if (!phoneNumberId) throw new Error("WHATSAPP_PHONE_NUMBER_ID is not configured.");
  return graphRequest<{ messages?: Array<{ id: string }> }>(`${phoneNumberId}/messages`, {
    method: "POST",
    body: JSON.stringify({
      messaging_product: "whatsapp",
      recipient_type: "individual",
      to: to.replace(/^\+/, ""),
      type: "text",
      text: { preview_url: false, body },
    }),
  });
}
