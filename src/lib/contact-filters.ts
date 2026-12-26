export type ContactFilterStatus = "all" | "opted_in" | "not_opted_in";

export function readContactFilters(url: URL) {
  const rawSearch = (url.searchParams.get("q") || "").trim();
  // Keep PostgREST's .or() expression syntax safe while preserving common phone/email search characters.
  const search = rawSearch.replace(/[^\p{L}\p{N}\s+@._-]/gu, "").slice(0, 80).trim();
  const rawStatus = url.searchParams.get("status") || "all";
  const status: ContactFilterStatus = rawStatus === "opted_in" || rawStatus === "not_opted_in" ? rawStatus : "all";
  const tag = (url.searchParams.get("tag") || "").trim().slice(0, 40);
  return { search, status, tag };
}
