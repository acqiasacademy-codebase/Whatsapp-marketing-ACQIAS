"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { CheckCheck, Download, Eye, RefreshCw, Send, Users } from "lucide-react";
import { Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { Button } from "@/components/ui/button";
import { DataTable, EmptyState, PageHeading, PageError, StatCard, StatGrid, StatusBadge, TableSkeleton, formatDate, formatNumber } from "@/components/ui";

type Campaign = { id: string; name: string; template_name: string; status: string; total_recipients: number; sent_count: number; delivered_count: number; read_count: number; failed_count: number; created_at: string; completed_at?: string | null };

export function ReportsScreen() {
  const [campaigns, setCampaigns] = useState<Campaign[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const load = useCallback(async () => {
    setLoading(true);
    try {
      const response = await fetch("/api/campaigns", { cache: "no-store" });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error || "Could not load reports.");
      setCampaigns(payload.campaigns || []);
      setError("");
    } catch (err) { setError(err instanceof Error ? err.message : "Reports unavailable."); }
    finally { setLoading(false); }
  }, []);
  useEffect(() => { void load(); }, [load]);

  const totals = useMemo(() => campaigns.reduce((acc, campaign) => ({ recipients: acc.recipients + campaign.total_recipients, sent: acc.sent + campaign.sent_count, delivered: acc.delivered + campaign.delivered_count, read: acc.read + campaign.read_count, failed: acc.failed + campaign.failed_count }), { recipients: 0, sent: 0, delivered: 0, read: 0, failed: 0 }), [campaigns]);

  const chartData = useMemo(() => campaigns.slice(0, 8).reverse().map((campaign) => ({ name: campaign.name.length > 14 ? `${campaign.name.slice(0, 13)}…` : campaign.name, Delivered: campaign.delivered_count, Read: campaign.read_count })), [campaigns]);

  function exportCsv() {
    const columns = ["campaign", "template", "status", "recipients", "sent", "delivered", "read", "failed", "created_at"];
    const records = campaigns.map((campaign) => [campaign.name, campaign.template_name, campaign.status, campaign.total_recipients, campaign.sent_count, campaign.delivered_count, campaign.read_count, campaign.failed_count, campaign.created_at]);
    const safeCell = (value: unknown) => {
      const raw = String(value ?? "");
      const spreadsheetSafe = /^[\s]*[=+\-@]/.test(raw) ? `'${raw}` : raw;
      return `"${spreadsheetSafe.replace(/"/g, '""')}"`;
    };
    const csv = [columns, ...records].map((row) => row.map(safeCell).join(",")).join("\n");
    const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
    const link = document.createElement("a"); link.href = url; link.download = "whatsapp-campaign-report.csv"; link.click(); window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  return (
    <>
      <PageHeading title="Reports" subtitle="Review campaign delivery and export recipient-level totals by campaign." action={<Button variant="secondary" onClick={() => void load()}><RefreshCw size={14} /> Refresh</Button>} />
      {error && <PageError message={error} onRetry={() => void load()} />}
      <StatGrid>
        <StatCard loading={loading} icon={<Users />} label="Recipients targeted" value={formatNumber(totals.recipients)} foot="Across all campaigns" />
        <StatCard loading={loading} icon={<Send />} label="Sent" value={formatNumber(totals.sent)} foot="Accepted by WhatsApp API" />
        <StatCard loading={loading} icon={<CheckCheck />} label="Delivered" value={formatNumber(totals.delivered)} foot="Delivered status received" />
        <StatCard loading={loading} icon={<Eye />} label="Read" value={formatNumber(totals.read)} foot="Read receipts received" />
      </StatGrid>
      {!loading && campaigns.length > 0 && (
        <section className="bd-card" style={{ marginBottom: 14 }}>
          <div className="bd-card-header"><div><div className="bd-card-title">Delivery by campaign</div><div className="bd-card-desc">Delivered and read messages for your latest campaigns</div></div></div>
          <div className="bd-chart-wrap">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={chartData} margin={{ top: 10, right: 8, left: -18, bottom: 0 }} barCategoryGap="28%">
                <CartesianGrid stroke="var(--bd-border)" strokeDasharray="3 5" vertical={false} />
                <XAxis dataKey="name" axisLine={false} tickLine={false} tick={{ fill: "var(--bd-muted)", fontSize: 12 }} dy={8} />
                <YAxis axisLine={false} tickLine={false} tick={{ fill: "var(--bd-muted)", fontSize: 12 }} allowDecimals={false} />
                <Tooltip cursor={{ fill: "var(--bd-surface-muted)", radius: 10 }} contentStyle={{ border: "0", borderRadius: 12, background: "var(--bd-ink)", color: "#fff", fontSize: 12 }} labelStyle={{ color: "#b9b9c4" }} itemStyle={{ color: "#fff" }} />
                <Legend iconType="circle" iconSize={8} wrapperStyle={{ fontSize: 12, color: "var(--bd-muted)" }} />
                <Bar dataKey="Delivered" fill="var(--bd-accent)" radius={[8, 8, 4, 4]} maxBarSize={30} />
                <Bar dataKey="Read" fill="var(--bd-blue)" radius={[8, 8, 4, 4]} maxBarSize={30} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </section>
      )}
      <section className="bd-card">
        <div className="bd-card-header"><div><div className="bd-card-title">Campaign performance</div><div className="bd-card-desc">Totals are updated from individual message status webhooks.</div></div><Button variant="secondary" size="sm" onClick={exportCsv} disabled={!campaigns.length}><Download size={13} /> Export CSV</Button></div>
        {loading ? <TableSkeleton columns={9} rows={5} /> : campaigns.length ? <DataTable ariaLabel="Campaign performance table" rows={campaigns} getRowId={(campaign) => campaign.id} columns={[
          { id: "campaign", header: "Campaign", cell: (campaign) => <><div className="bd-primary-cell">{campaign.name}</div><div className="bd-secondary-cell">{campaign.template_name}</div></> },
          { id: "status", header: "Status", cell: (campaign) => <StatusBadge status={campaign.status} /> },
          { id: "recipients", header: "Recipients", cell: (campaign) => formatNumber(campaign.total_recipients) },
          { id: "sent", header: "Sent", cell: (campaign) => formatNumber(campaign.sent_count) },
          { id: "delivered", header: "Delivered", cell: (campaign) => formatNumber(campaign.delivered_count) },
          { id: "read", header: "Read", cell: (campaign) => formatNumber(campaign.read_count) },
          { id: "failed", header: "Failed", cell: (campaign) => formatNumber(campaign.failed_count) },
          { id: "delivery", header: "Delivery", cell: (campaign) => { const rate = campaign.total_recipients ? Math.round(campaign.delivered_count / campaign.total_recipients * 100) : 0; return <div style={{ minWidth: 130 }}><div style={{ fontSize: 12, fontWeight: 650, color: "var(--bd-text)", marginBottom: 6 }}>{rate}%</div><div className="bd-progress"><span style={{ width: `${rate}%` }} /></div></div>; } },
          { id: "created", header: "Created", cell: (campaign) => formatDate(campaign.created_at) },
        ]} /> : <EmptyState title="No report data yet" description="Campaign reports will appear here after your first campaign has been queued." />}
      </section>
      <div className="bd-notice" style={{ marginTop: 14 }}><strong>Message status:</strong> WhatsApp provides sent, delivered, read and failed updates. Read receipts may not be available for every recipient.</div>
    </>
  );
}
