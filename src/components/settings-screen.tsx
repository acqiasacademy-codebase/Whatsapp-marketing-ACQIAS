"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  CheckCircle2,
  CircleAlert,
  Clock3,
  Copy,
  ExternalLink,
  MessageCircle,
  RefreshCw,
  Send,
  XCircle,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { PageHeading, PageError, StatusBadge, Toast } from "@/components/ui";
import { Input } from "@/components/ui/input";
import { Select, SelectItem } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";

type Health = {
  configured: boolean;
  connected: boolean;
  phone?: string | null;
  verifiedName?: string | null;
  quality?: string | null;
  verification?: string | null;
  message?: string;
};

type TestContact = { id: string; name: string; phone: string };
type TemplateComponent = { type?: string; format?: string; text?: string };
type TestTemplate = {
  id: string;
  name: string;
  language: string;
  category: string;
  status: string;
  components: TemplateComponent[];
};
type TestOptions = { contacts: TestContact[]; templates: TestTemplate[] };
type TestMessageResult = {
  wamid?: string | null;
  status: string;
  sent_at?: string | null;
  delivered_at?: string | null;
  read_at?: string | null;
  error_message?: string | null;
  warning?: string;
  trackingTimedOut?: boolean;
  recipient?: { name: string; phone: string };
  template?: { name: string; language: string };
};

function bodyVariableCount(template?: TestTemplate) {
  const body = template?.components?.find((component) => component.type === "BODY")?.text || "";
  const indexes = Array.from(body.matchAll(/\{\{\s*(\d+)\s*\}\}/g), (match) => Number(match[1]));
  return indexes.length ? Math.max(...indexes) : 0;
}

function bodyPreview(template: TestTemplate, parameters: string[]) {
  const body = template.components?.find((component) => component.type === "BODY")?.text || template.name;
  return body.replace(/\{\{\s*(\d+)\s*\}\}/g, (_match, index: string) => parameters[Number(index) - 1] || `{{${index}}}`);
}

export function SettingsScreen() {
  const [health, setHealth] = useState<Health | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [toast, setToast] = useState("");

  const [testOptions, setTestOptions] = useState<TestOptions>({ contacts: [], templates: [] });
  const [testOptionsLoading, setTestOptionsLoading] = useState(false);
  const [testOptionsError, setTestOptionsError] = useState("");
  const [selectedContactId, setSelectedContactId] = useState("");
  const [selectedTemplateId, setSelectedTemplateId] = useState("");
  const [parameterValues, setParameterValues] = useState<Record<string, string[]>>({});
  const [consentConfirmed, setConsentConfirmed] = useState(false);
  const [sendingTest, setSendingTest] = useState(false);
  const [testError, setTestError] = useState("");
  const [testResult, setTestResult] = useState<TestMessageResult | null>(null);
  const [checkingTestStatus, setCheckingTestStatus] = useState(false);
  const webhookPath = "/api/webhooks/whatsapp";

  const selectedTemplate = useMemo(
    () => testOptions.templates.find((template) => template.id === selectedTemplateId),
    [selectedTemplateId, testOptions.templates],
  );
  const variableCount = bodyVariableCount(selectedTemplate);
  const parameters = selectedTemplateId
    ? parameterValues[selectedTemplateId] ?? Array.from({ length: variableCount }, () => "")
    : [];

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const response = await fetch("/api/settings/health", { cache: "no-store" });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error || "Could not check the connection.");
      setHealth(payload);
      setError("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Connection check failed.");
    } finally {
      setLoading(false);
    }
  }, []);

  const loadTestOptions = useCallback(async () => {
    setTestOptionsLoading(true);
    try {
      const response = await fetch("/api/settings/test-message", { cache: "no-store" });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error || "Could not load test recipients and templates.");
      const nextOptions: TestOptions = {
        contacts: Array.isArray(payload.contacts) ? payload.contacts : [],
        templates: Array.isArray(payload.templates) ? payload.templates : [],
      };
      setTestOptions(nextOptions);
      setSelectedContactId((current) => nextOptions.contacts.some((contact) => contact.id === current)
        ? current
        : nextOptions.contacts[0]?.id || "");
      setSelectedTemplateId((current) => nextOptions.templates.some((template) => template.id === current)
        ? current
        : nextOptions.templates[0]?.id || "");
      setTestOptionsError("");
    } catch (err) {
      setTestOptionsError(err instanceof Error ? err.message : "Could not load test options.");
    } finally {
      setTestOptionsLoading(false);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);
  useEffect(() => {
    if (health?.connected) void loadTestOptions();
  }, [health?.connected, loadTestOptions]);
  useEffect(() => {
    const wamid = testResult?.wamid;
    if (!wamid || testResult?.status !== "sent" || testResult.warning || testResult.trackingTimedOut) return;

    let cancelled = false;
    let timer: number | undefined;
    let attempts = 0;

    const poll = async () => {
      attempts += 1;
      try {
        const response = await fetch(`/api/settings/test-message?wamid=${encodeURIComponent(wamid)}`, { cache: "no-store" });
        const payload = await response.json();
        if (response.ok && payload.message && !cancelled) {
          const latest = payload.message as TestMessageResult;
          setTestResult((current) => current?.wamid === wamid ? { ...current, ...latest } : current);
          if (["delivered", "read", "failed"].includes(latest.status)) return;
        }
      } catch {
        // The operator can still refresh the delivery status manually.
      }

      if (cancelled) return;
      if (attempts < 10) {
        timer = window.setTimeout(() => void poll(), 3000);
      } else {
        setTestResult((current) => current?.wamid === wamid ? { ...current, trackingTimedOut: true } : current);
      }
    };

    timer = window.setTimeout(() => void poll(), 2500);
    return () => {
      cancelled = true;
      if (timer !== undefined) window.clearTimeout(timer);
    };
  }, [testResult?.wamid, testResult?.status, testResult?.warning, testResult?.trackingTimedOut]);

  async function copy(value: string) {
    try {
      await navigator.clipboard.writeText(value);
      setToast("Copied to clipboard");
    } catch {
      setToast("Could not access clipboard. Copy the text manually.");
    }
  }

  function changeTemplate(templateId: string | null) {
    setSelectedTemplateId(templateId || "");
    setTestResult(null);
    setTestError("");
  }

  async function sendTestMessage() {
    if (!selectedContactId || !selectedTemplateId || !consentConfirmed) return;
    setSendingTest(true);
    setTestError("");
    setTestResult(null);

    try {
      const response = await fetch("/api/settings/test-message", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ contactId: selectedContactId, templateId: selectedTemplateId, parameters, consentConfirmed: true }),
      });
      const payload = await response.json();
      if (!response.ok && !payload.accepted && !payload.status) throw new Error(payload.error || "The test message could not be sent.");
      setTestResult(payload as TestMessageResult);
      setConsentConfirmed(false);
    } catch (err) {
      setTestError(err instanceof Error ? err.message : "The test message could not be sent.");
    } finally {
      setSendingTest(false);
    }
  }

  async function refreshTestStatus() {
    if (!testResult?.wamid) return;
    setCheckingTestStatus(true);
    try {
      const response = await fetch(`/api/settings/test-message?wamid=${encodeURIComponent(testResult.wamid)}`, { cache: "no-store" });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error || "Could not refresh message status.");
      setTestResult((current) => current?.wamid === testResult.wamid ? { ...current, ...payload.message, trackingTimedOut: false } : current);
      setTestError("");
    } catch (err) {
      setTestError(err instanceof Error ? err.message : "Could not refresh message status.");
    } finally {
      setCheckingTestStatus(false);
    }
  }

  const testStatusText = testResult?.status === "read"
    ? "The recipient has read the test message."
    : testResult?.status === "delivered"
      ? "WhatsApp confirmed that the test message was delivered."
      : testResult?.status === "failed"
        ? `WhatsApp reported a delivery failure${testResult.error_message ? `: ${testResult.error_message}` : "."}`
        : testResult?.status === "unknown"
      ? testResult.error_message || testResult.warning || "The send outcome is unknown. Check WhatsApp Manager before retrying."
      : testResult?.trackingTimedOut
        ? "Meta accepted the message, but no delivery update arrived. Check that the WhatsApp webhook is subscribed to the messages field."
        : testResult?.warning || "Meta accepted the message. Waiting for a delivery update from the WhatsApp webhook.";

  return (
    <>
      <PageHeading
        title="Settings"
        subtitle="Manage the WhatsApp API connection, webhook and application services."
        action={<Button variant="secondary" onClick={() => void load()}><RefreshCw size={15} /> Check connection</Button>}
      />
      {error && <PageError message={error} onRetry={() => void load()} />}

      <section className="bd-card bd-setting-card" style={{ marginBottom: 14 }}>
        <div className="bd-setting-head">
          <div>
            <div className="bd-card-title">WhatsApp Cloud API</div>
            <div className="bd-card-desc">Connect and manage one WhatsApp Business number through Meta.</div>
          </div>
          <span className={`bd-badge bd-status-chip ${health?.connected ? "bd-badge-success" : "bd-badge-warning"}`}>
            {loading ? "Checking" : health?.connected ? "Connected" : "Not connected"}
          </span>
        </div>
        {loading ? (
          <div className="bd-settings-health-skeleton"><Skeleton /><Skeleton /><Skeleton /></div>
        ) : health?.connected ? (
          <div className="bd-setting-tiles">
            <div className="bd-setting-tile"><h3>Business name</h3><p>{health.verifiedName || "Not available"}</p></div>
            <div className="bd-setting-tile"><h3>Phone number</h3><p>{health.phone || "Not available"}</p></div>
            <div className="bd-setting-tile"><h3>Quality rating</h3><p>{health.quality || "Not available"}</p></div>
          </div>
        ) : (
          <div className="bd-notice" style={{ marginTop: 18, display: "flex", gap: 10, alignItems: "flex-start" }}>
            <CircleAlert size={16} style={{ flex: "0 0 auto", marginTop: 3 }} />
            {health?.message || "Add the Meta API values to .env.local and restart the app, then check the connection."}
          </div>
        )}
      </section>

      <section className="bd-card bd-setting-card bd-test-message-card">
        <div className="bd-setting-head">
          <div>
            <div className="bd-card-title"><MessageCircle size={17} style={{ verticalAlign: "-3px", marginRight: 7 }} />Send a test message</div>
            <div className="bd-card-desc">Send one approved template to a single opted-in contact and check its delivery status.</div>
          </div>
          <Button variant="secondary" size="sm" onClick={() => void loadTestOptions()} disabled={!health?.connected || testOptionsLoading}>
            <RefreshCw size={13} /> Refresh options
          </Button>
        </div>

        {loading ? (
          <div className="bd-settings-health-skeleton" style={{ marginTop: 18 }}><Skeleton /><Skeleton /></div>
        ) : !health?.connected ? (
          <div className="bd-notice" style={{ marginTop: 16 }}>Connect the WhatsApp Cloud API before sending a test message.</div>
        ) : testOptionsLoading ? (
          <div className="bd-settings-health-skeleton" style={{ marginTop: 18 }}><Skeleton /><Skeleton /></div>
        ) : (
          <>
            {testOptionsError && <div className="bd-form-error" style={{ marginTop: 14 }} role="alert">{testOptionsError}</div>}
            <div className="bd-test-message-grid">
              <label className="bd-field">
                <span className="bd-field-label">Test recipient</span>
                <Select
                  aria-label="Test recipient"
                  selectedKey={selectedContactId || null}
                  onSelectionChange={(key) => { setSelectedContactId(key || ""); setTestResult(null); setTestError(""); }}
                  placeholder="Choose an opted-in contact"
                  className="bd-w-full"
                  triggerClassName="bd-w-full"
                  disabled={!testOptions.contacts.length || sendingTest}
                >
                  {testOptions.contacts.map((contact) => (
                    <SelectItem id={contact.id} key={contact.id} textValue={`${contact.name} ${contact.phone}`}>
                      {contact.name} · {contact.phone}
                    </SelectItem>
                  ))}
                </Select>
                <span className="bd-field-hint">Only contacts marked opted-in and not unsubscribed are available.</span>
              </label>

              <label className="bd-field">
                <span className="bd-field-label">Approved WhatsApp template</span>
                <Select
                  aria-label="Approved WhatsApp template"
                  selectedKey={selectedTemplateId || null}
                  onSelectionChange={changeTemplate}
                  placeholder="Choose an approved template"
                  className="bd-w-full"
                  triggerClassName="bd-w-full"
                  disabled={!testOptions.templates.length || sendingTest}
                >
                  {testOptions.templates.map((template) => (
                    <SelectItem id={template.id} key={template.id} textValue={`${template.name} ${template.language}`}>
                      {template.name} · {template.language}
                    </SelectItem>
                  ))}
                </Select>
                <span className="bd-field-hint">Templates must be approved by Meta and synced in the Templates section.</span>
              </label>
            </div>

            {selectedTemplate && (
              <div className="bd-test-template-preview">
                <div className="bd-field-label">Message preview</div>
                <div className="bd-template-bubble">{bodyPreview(selectedTemplate, parameters)}</div>
                {variableCount > 0 && (
                  <div className="bd-test-variable-grid">
                    {parameters.map((value, index) => (
                      <label className="bd-field" key={`${selectedTemplate.id}-${index}`}>
                        <span className="bd-field-label">Variable {`{{${index + 1}}}`}</span>
                        <Input
                          className="bd-w-full"
                          value={value}
                          maxLength={1024}
                          onChange={(nextValue) => setParameterValues((current) => {
                            const currentParameters = current[selectedTemplateId] ?? Array.from({ length: variableCount }, () => "");
                            return {
                              ...current,
                              [selectedTemplateId]: currentParameters.map((item, itemIndex) => itemIndex === index ? nextValue : item),
                            };
                          })}
                          placeholder={`Enter value for {{${index + 1}}}`}
                          disabled={sendingTest}
                        />
                      </label>
                    ))}
                  </div>
                )}
                <div className="bd-field-hint">{variableCount ? `Enter all ${variableCount} template variable(s).` : "This template does not require body variables."} Only the template body is parameterized in this version.</div>
              </div>
            )}

            {(!testOptions.contacts.length || !testOptions.templates.length) && !testOptionsError && (
              <div className="bd-notice" style={{ marginTop: 14 }}>
                {!testOptions.contacts.length
                  ? "No eligible contacts found. Add a contact with a recorded WhatsApp opt-in before testing."
                  : "No approved templates found. Open Templates and sync your approved templates from Meta."}
              </div>
            )}

            <label className="bd-test-consent">
              <input type="checkbox" checked={consentConfirmed} onChange={(event) => setConsentConfirmed(event.currentTarget.checked)} disabled={sendingTest} />
              <span>I confirm that the selected recipient has agreed to receive WhatsApp messages from this business.</span>
            </label>

            {testError && <div className="bd-form-error" role="alert">{testError}</div>}
            <div className="bd-test-actions">
              <Button
                onClick={() => void sendTestMessage()}
                disabled={sendingTest || !health?.connected || !selectedContactId || !selectedTemplateId || !consentConfirmed || parameters.length !== variableCount || parameters.some((value) => !value.trim())}
              >
                <Send size={14} /> {sendingTest ? "Sending test…" : "Send test message"}
              </Button>
              <span className="bd-field-hint">This sends a real WhatsApp message. It is not a sandbox or preview.</span>
            </div>

            {testResult && (
              <div className="bd-test-result" role="status" aria-live="polite">
                <div className="bd-test-result-icon">
                  {testResult.status === "failed" ? <XCircle size={18} /> : ["delivered", "read"].includes(testResult.status) ? <CheckCircle2 size={18} /> : <Clock3 size={18} />}
                </div>
                <div className="bd-test-result-content">
                  <div className="bd-test-result-heading">
                    <strong>{testResult.status === "read" ? "Message read" : testResult.status === "delivered" ? "Message delivered" : testResult.status === "failed" ? "Delivery failed" : testResult.status === "unknown" ? "Send outcome unknown" : "Message accepted by Meta"}</strong>
                    <StatusBadge status={testResult.status} />
                  </div>
                  <p>{testStatusText}</p>
                  {testResult.wamid && <div className="bd-test-result-meta">Message ID: <code>{testResult.wamid}</code></div>}
                  {testResult.warning && <div className="bd-field-hint">{testResult.warning}</div>}
                  {testResult.wamid && <div className="bd-test-result-actions">
                    <Button variant="secondary" size="sm" onClick={() => void copy(testResult.wamid || "")}><Copy size={12} /> Copy message ID</Button>
                    <Button variant="secondary" size="sm" onClick={() => void refreshTestStatus()} disabled={checkingTestStatus}><RefreshCw size={12} /> {checkingTestStatus ? "Checking…" : "Refresh status"}</Button>
                  </div>}
                </div>
              </div>
            )}
          </>
        )}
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
