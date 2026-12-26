"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { BookOpen, CheckCircle2, ExternalLink, RefreshCw, TriangleAlert } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  EmptyState,
  PageError,
  PageHeading,
  StatCard,
  StatGrid,
  StatusBadge,
  Toast,
  formatDate,
} from "@/components/ui";
import { Skeleton } from "@/components/ui/skeleton";

type Template = {
  id: string;
  meta_id: string;
  name: string;
  language: string;
  category: string;
  status: string;
  components: Array<{ type?: string; text?: string; format?: string }>;
  synced_at: string;
};

type ApiPayload = {
  error?: string;
  details?: { nextStep?: string };
  templates?: Template[];
  message?: string;
};

function getBody(template: Template): string {
  return template.components?.find((component) => component.type === "BODY")?.text
    || "No text body available.";
}

async function readPayload(response: Response): Promise<ApiPayload> {
  return response.json().catch(() => ({} as ApiPayload));
}

export function TemplatesScreen() {
  const [templates, setTemplates] = useState<Template[]>([]);
  const [loading, setLoading] = useState(true);
  const [syncing, setSyncing] = useState(false);
  const [toast, setToast] = useState("");
  const [loadError, setLoadError] = useState("");
  const [syncError, setSyncError] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const response = await fetch("/api/templates", { cache: "no-store" });
      const payload = await readPayload(response);
      if (!response.ok) throw new Error(payload.error || "Could not load templates.");
      setTemplates(payload.templates || []);
      setLoadError("");
    } catch (error) {
      setLoadError(error instanceof Error ? error.message : "Templates unavailable.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function sync() {
    setSyncing(true);
    setSyncError("");

    try {
      const response = await fetch("/api/templates/sync", { method: "POST" });
      const payload = await readPayload(response);

      if (!response.ok) {
        const nextStep = typeof payload.details?.nextStep === "string"
          ? payload.details.nextStep
          : "";
        throw new Error([payload.error || "Template sync failed.", nextStep].filter(Boolean).join(" "));
      }

      setToast(payload.message || "Template sync completed.");
      await load();
    } catch (error) {
      setSyncError(error instanceof Error ? error.message : "Template sync failed.");
    } finally {
      setSyncing(false);
    }
  }

  const approved = templates.filter((template) => template.status === "APPROVED").length;

  return (
    <>
      <PageHeading
        title="Templates"
        subtitle="Templates are managed and approved in Meta. Sync them here before creating campaigns."
        action={(
          <Button onClick={() => void sync()} disabled={syncing}>
            <RefreshCw size={14} /> {syncing ? "Syncing…" : "Sync from Meta"}
          </Button>
        )}
      />

      {loadError && <PageError message={loadError} onRetry={() => void load()} />}
      {syncError && (
        <div className="bd-form-error" role="alert">
          <strong>Template sync failed.</strong> {syncError}
        </div>
      )}

      <StatGrid columns={3}>
        <StatCard loading={loading} icon={<BookOpen />} label="Total templates" value={templates.length} foot="Synced from the WhatsApp Business Account" />
        <StatCard loading={loading} icon={<CheckCircle2 />} label="Approved" value={approved} foot="Available for campaigns" />
        <StatCard loading={loading} icon={<TriangleAlert />} label="Needs attention" value={templates.length - approved} foot="Pending, rejected or paused" />
      </StatGrid>

      {loading ? (
        <div className="bd-template-grid">
          {Array.from({ length: 6 }, (_, index) => (
            <div className="bd-card bd-template-skeleton" key={index}>
              <Skeleton className="bd-template-skeleton-title" />
              <Skeleton className="bd-template-skeleton-meta" />
              <Skeleton className="bd-template-skeleton-body" />
              <Skeleton className="bd-template-skeleton-meta" />
            </div>
          ))}
        </div>
      ) : templates.length > 0 ? (
        <div className="bd-template-grid">
          {templates.map((template) => (
            <article className="bd-card bd-template-card" key={template.id}>
              <div className="bd-template-top">
                <div>
                  <div className="bd-primary-cell">{template.name}</div>
                  <div className="bd-secondary-cell">{template.language} · {template.category}</div>
                </div>
                <StatusBadge status={template.status} />
              </div>
              <div className="bd-template-bubble">{getBody(template)}</div>
              <div className="bd-template-foot">
                <span>Synced {formatDate(template.synced_at)}</span>
                <span>{template.components?.length || 0} components</span>
              </div>
            </article>
          ))}
        </div>
      ) : (
        <section className="bd-card">
          <EmptyState
            title="No templates synced"
            description="Use the sync action to import your WhatsApp message templates from Meta. Templates must be approved before they can be used in campaigns."
            action={(
              <Button size="sm" onClick={() => void sync()} disabled={syncing}>
                <RefreshCw size={13} /> Sync templates
              </Button>
            )}
          />
        </section>
      )}

      <div className="bd-notice" style={{ marginTop: 15 }}>
        <strong>Template editing:</strong> Create, edit and submit templates for approval in{" "}
        <Link
          href="https://business.facebook.com/"
          target="_blank"
          rel="noreferrer"
          style={{ color: "var(--bd-blue)", fontWeight: 650 }}
        >
          Meta Business Manager <ExternalLink size={10} style={{ verticalAlign: "-1px" }} />
        </Link>.
        This dashboard only reads and uses templates; it does not create or edit them.
      </div>

      {toast && <Toast message={toast} onClose={() => setToast("")} />}
    </>
  );
}
