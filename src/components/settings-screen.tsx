"use client";

import { useCallback, useEffect, useState } from "react";
import { CircleAlert, Copy, ExternalLink, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { PageHeading, PageError, Toast } from "@/components/ui";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";

type Health = { configured: boolean; connected: boolean; phone?: string | null; verifiedName?: string | null; quality?: string | null; verification?: string | null; message?: string };

export function SettingsScreen() {
  const [health, setHealth] = useState<Health | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [toast, setToast] = useState("");
  const webhookPath = "/api/webhooks/whatsapp";
  const load = useCallback(async () => {
    setLoading(true);
    try {
      const response = await fetch("/api/settings/health", { cache: "no-store" });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error || "Could not check the connection.");
      setHealth(payload); setError("");
    } catch (err) { setError(err instanceof Error ? err.message : "Connection check failed."); }
    finally { setLoading(false); }
  }, []);
  useEffect(() => { void load(); }, [load]);

  async function copy(value: string) {
    try { await navigator.clipboard.writeText(value); setToast("Copied to clipboard"); }
    catch { setToast("Could not access clipboard. Copy the text manually."); }
  }

  return (
    <>
      <PageHeading title="Settings" subtitle="Manage the WhatsApp API connection, webhook and application services." action={<Button variant="secondary" onClick={() => void load()}><RefreshCw size={15} /> Check connection</Button>} />
      {error && <PageError message={error} onRetry={() => void load()} />}
      <section className="bd-card bd-setting-card" style={{ marginBottom: 14 }}>
        <div className="bd-setting-head">
          <div><div className="bd-card-title">WhatsApp Cloud API</div><div className="bd-card-desc">Connect and manage one WhatsApp Business number through Meta.</div></div>
          <span className={`bd-badge bd-status-chip ${health?.connected ? "bd-badge-success" : "bd-badge-warning"}`}>{loading ? "Checking" : health?.connected ? "Connected" : "Not connected"}</span>
        </div>
        {loading ? <div className="bd-settings-health-skeleton"><Skeleton /><Skeleton /><Skeleton /></div> : health?.connected ? (
          <div className="bd-setting-tiles">
            <div className="bd-setting-tile"><h3>Business name</h3><p>{health.verifiedName || "Not available"}</p></div>
            <div className="bd-setting-tile"><h3>Phone number</h3><p>{health.phone || "Not available"}</p></div>
            <div className="bd-setting-tile"><h3>Quality rating</h3><p>{health.quality || "Not available"}</p></div>
          </div>
        ) : <div className="bd-notice" style={{ marginTop: 18, display: "flex", gap: 10, alignItems: "flex-start" }}><CircleAlert size={16} style={{ flex: "0 0 auto", marginTop: 3 }} />{health?.message || "Add the Meta API values to .env.local and restart the app, then check the connection."}</div>}
      </section>
      <div className="bd-settings-grid">
        <section className="bd-card bd-setting-card">
          <div className="bd-card-title">Supabase configuration</div><div className="bd-card-desc">Authentication and database</div>
          <p className="bd-setting-text">Create one administrator in Supabase Authentication. New user sign-up is intentionally not exposed in this app.</p>
          <ul className="bd-setting-list"><li><code>NEXT_PUBLIC_SUPABASE_URL</code></li><li><code>NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY</code></li><li><span><code>SUPABASE_SERVICE_ROLE_KEY</code> (server only)</span></li></ul>
          <div className="bd-setting-actions"><a href="https://supabase.com/dashboard" target="_blank" rel="noreferrer" className="bd-btn bd-btn-secondary bd-btn-small" style={{ color: "var(--bd-text)" }}>Open Supabase <ExternalLink size={13} /></a></div>
        </section>
        <section className="bd-card bd-setting-card">
          <div className="bd-card-title">Meta webhook</div><div className="bd-card-desc">Incoming messages and delivery updates</div>
          <p className="bd-setting-text">Add the full HTTPS URL for this path to your Meta Developer App webhook configuration. The copy button includes this deployment’s domain. Subscribe to the <code>messages</code> field for your WhatsApp Business Account.</p>
          <div className="bd-setting-row"><Input className="bd-w-full" value={webhookPath} isReadOnly aria-label="WhatsApp webhook path" /><button type="button" className="bd-icon-button" style={{ width: 46, height: 46, border: "1px solid var(--bd-border-strong)" }} onClick={() => void copy(new URL(webhookPath, window.location.origin).toString())} aria-label="Copy full webhook URL"><Copy /></button></div>
          <div className="bd-field-hint" style={{ marginTop: 10 }}>Verify token: the exact value of <code>WHATSAPP_WEBHOOK_VERIFY_TOKEN</code>.</div>
          <div className="bd-setting-actions"><a href="https://developers.facebook.com/apps/" target="_blank" rel="noreferrer" className="bd-btn bd-btn-secondary bd-btn-small" style={{ color: "var(--bd-text)" }}>Open Meta Developer <ExternalLink size={13} /></a></div>
        </section>
        <section className="bd-card bd-setting-card">
          <div className="bd-card-title">Background worker</div><div className="bd-card-desc">Processes bulk campaign recipients</div>
          <p className="bd-setting-text">The web app queues campaign recipients in Supabase. Run the worker separately on your computer or a persistent Node host.</p>
          <code className="bd-setup-code">npm run worker</code>
          <div className="bd-field-hint">The worker needs the same <code>.env.local</code> file and a continuously running Node process.</div>
        </section>
        <section className="bd-card bd-setting-card">
          <div className="bd-card-title">Security checklist</div><div className="bd-card-desc">Before putting this into production</div>
          <ul className="bd-setting-list"><li>Keep the service role key and Meta app secret server-side.</li><li>Use HTTPS for the Meta webhook URL.</li><li>Verify webhook signatures using the Meta App Secret.</li><li>Use a permanent system-user token with only required permissions.</li><li>Restrict Supabase admin access and enable MFA.</li></ul>
        </section>
      </div>
      <div className="bd-notice" style={{ marginTop: 14 }}><strong>Credentials:</strong> Access tokens and secrets are not displayed here. Set them in your deployment environment and do not commit them to Git.</div>
      {toast && <Toast message={toast} onClose={() => setToast("")} />}
    </>
  );
}
