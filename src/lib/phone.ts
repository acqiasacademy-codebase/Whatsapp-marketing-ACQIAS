/**
 * Phone normalisation for an India-first WhatsApp workspace.
 * Bare 10-digit Indian mobile numbers are assumed to be +91.
 * Explicit international numbers keep the supplied country code.
 */
export function normalizeWhatsAppPhone(value: unknown): string | null {
  const raw = String(value ?? "").trim();
  if (!raw) return null;

  const hasExplicitInternationalPrefix = raw.startsWith("+") || raw.startsWith("00");
  let digits = raw.replace(/\D/g, "");
  if (!digits) return null;

  if (digits.startsWith("00")) digits = digits.slice(2);

  // Common Indian domestic formats: 9876543210, 09876543210, or 919876543210.
  if (!hasExplicitInternationalPrefix) {
    if (digits.length === 10 && /^[6-9]\d{9}$/.test(digits)) return `+91${digits}`;
    if (digits.length === 11 && digits.startsWith("0") && /^[6-9]\d{9}$/.test(digits.slice(1))) return `+91${digits.slice(1)}`;
    if (digits.length === 12 && digits.startsWith("91") && /^[6-9]\d{9}$/.test(digits.slice(2))) return `+${digits}`;
    return null;
  }

  if (digits.startsWith("91") && digits.length === 12 && /^[6-9]\d{9}$/.test(digits.slice(2))) return `+${digits}`;
  if (digits.length < 8 || digits.length > 15 || digits.startsWith("0")) return null;
  return `+${digits}`;
}

export function phoneLookupAliases(value: unknown): string[] {
  const normalized = normalizeWhatsAppPhone(value);
  if (!normalized) return [];
  const aliases = new Set([normalized]);
  if (normalized.startsWith("+91") && normalized.length === 13) {
    const local = normalized.slice(3);
    aliases.add(`+${local}`); // legacy imports stored bare Indian numbers with only a leading +.
    aliases.add(local);
  }
  return Array.from(aliases);
}
