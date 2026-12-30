"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { Activity, ArrowUpRight, Contact, MessageCircle, Send, Users, CheckCheck, Gauge, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Bar, BarChart, CartesianGrid, Cell, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { DataTable, EmptyState, PageHeading, PageError, StatCard, StatGrid, StatusBadge, TableSkeleton, formatDate, formatNumber } from "@/components/ui";
import { Skeleton } from "@/components/ui/skeleton";

type DashboardData = {
  stats: { contacts: number; optedIn: number; campaigns: number; attempted: number; sent: number; pending: number; delivered: number; read: number; failed: number; unknown: number; deliveryRate: number };
  chart: Array<{ day: string; sent: number }>;
  recentCampaigns: Array<{ id: string; name: string; status: string; total_recipients: number; sent_count: number; delivered_count: number; read_count: number; failed_count: number; created_at: string }>;
};

function DotGauge({ percent }: { percent: number }) {
  const total = 29;
  const filled = Math.round((Math.max(0, Math.min(100, percent)) / 100) * total);
  const dots = Array.from({ length: total }, (_, index) => {
    const angle = Math.PI - (index / (total - 1)) * Math.PI;
    const ring = index % 2 === 0 ? 0 : 1;
    const radius = 108 - ring * 16;
    return { x: 130 + Math.cos(angle) * radius, y: 128 - Math.sin(angle) * radius, on: index < filled, ring };
  });
  return (
    <div className="bd-gauge" role="img" aria-label={`Delivery rate ${percent}%`}>
      <svg viewBox="0 0 260 140">
        {dots.map((dot, index) => (
          <circle key={index} cx={dot.x} cy={dot.y} r={dot.ring ? 5 : 7} fill={dot.on ? (dot.ring ? "#8cc9aa" : "var(--bd-accent)") : "var(--bd-surface-sunken)"} />
        ))}
      </svg>
      <div className="bd-gauge-center"><div className="bd-gauge-label">Delivery rate</div><div className="bd-gauge-value">{percent}%</div></div>
    </div>
  );
}

function ActivityTip({ active, payload, label }: { active?: boolean; payload?: Array<{ value?: number }>; label?: string }) {
  if (!active || !payload?.length) return null;
  return <div className="bd-chart-tip"><small>{label}</small>{formatNumber(payload[0].value)} sent</div>;
}

export function DashboardScreen() {
  const [data, setData] = useState<DashboardData | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);

  const refresh = useCallback(async () => {
    setLoading(true);
    try {
      const response = await fetch("/api/dashboard", { cache: "no-store" });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error || "Could not load dashboard.");
      setData(payload);
      setError("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Dashboard data unavailable.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void refresh(); }, [refresh]);

  const stats = data?.stats;
  const peakIndex = useMemo(() => {
    const values = data?.chart?.map((point) => point.sent) || [];
    const max = Math.max(0, ...values);
    return max > 0 ? values.indexOf(max) : -1;
  }, [data]);
  const attempted = stats?.attempted || 0;
  const share = (value?: number) => (attempted ? Math.round(((value || 0) / attempted) * 100) : 0);

  return (
    <>
      <PageHeading
        title="Overview"
        subtitle="Track WhatsApp marketing activity, delivery and audience growth."
        action={<Button variant="secondary" onClick={() => void refresh()} disabled={loading}><RefreshCw size={15} /> Refresh</Button>}
      />

      {error && <PageError message={error} onRetry={() => void refresh()} />}

      <StatGrid label="Workspace summary">
        <StatCard loading={loading} icon={<Users />} href="/contacts" label="Contacts" value={formatNumber(stats?.contacts)} foot={`${formatNumber(stats?.optedIn)} opted in for marketing`} />
        <StatCard loading={loading} icon={<Send />} href="/campaigns" label="Campaigns" value={formatNumber(stats?.campaigns)} foot="All-time campaigns" />
        <StatCard loading={loading} icon={<MessageCircle />} href="/reports" label="Messages sent" value={formatNumber(stats?.sent)} foot={`${formatNumber(stats?.sent)} accepted by WhatsApp`} />
        <StatCard loading={loading} icon={<Gauge />} href="/reports" label="Delivery rate" value={`${stats?.deliveryRate || 0}%`} foot={`${formatNumber(stats?.failed)} failed messages`} />
      </StatGrid>

      <div className="bd-dash-grid">
        <section className="bd-card">
          <div className="bd-card-header">
            <div>
              <div className="bd-card-title">Message activity</div>
              <div className="bd-card-desc">Outbound messages over the last 7 days</div>
            </div>
            <Link href="/reports" className="bd-round-arrow" aria-label="Open reports"><ArrowUpRight /></Link>
          </div>
          <div className="bd-chart-wrap">
            {loading ? <Skeleton className="bd-chart-skeleton" /> : data?.chart?.length ? (
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={data.chart} margin={{ top: 10, right: 8, left: -18, bottom: 0 }} barCategoryGap="22%">
                  <CartesianGrid stroke="var(--bd-border)" strokeDasharray="3 5" vertical={false} />
                  <XAxis dataKey="day" axisLine={false} tickLine={false} tick={{ fill: "var(--bd-muted)", fontSize: 12 }} dy={8} />
                  <YAxis axisLine={false} tickLine={false} tick={{ fill: "var(--bd-muted)", fontSize: 12 }} allowDecimals={false} />
                  <Tooltip cursor={false} content={<ActivityTip />} />
                  <Bar dataKey="sent" radius={[10, 10, 6, 6]} maxBarSize={44} background={{ fill: "var(--bd-surface-muted)", radius: 10 }}>
                    {data.chart.map((point, index) => <Cell key={point.day + index} fill={index === peakIndex ? "var(--bd-accent)" : "#d9d9e0"} />)}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            ) : (
              <div className="bd-chart-empty"><Activity /><span>No outbound messages yet</span></div>
            )}
          </div>
        </section>

        <section className="bd-card">
          <div className="bd-card-header">
            <div>
              <div className="bd-card-title">Delivery breakdown</div>
              <div className="bd-card-desc">Share of all outbound messages</div>
            </div>
            <CheckCheck size={18} color="var(--bd-muted)" aria-hidden="true" />
          </div>
          <div className="bd-card-body">
            {loading ? <Skeleton className="bd-chart-skeleton" /> : <>
              <DotGauge percent={stats?.deliveryRate || 0} />
              <div className="bd-legend">
                {[
                  { name: "Awaiting status", value: stats?.pending, color: "var(--bd-muted)" },
                  { name: "Delivered", value: stats?.delivered, color: "var(--bd-accent)" },
                  { name: "Read", value: stats?.read, color: "var(--bd-blue)" },
                  { name: "Failed", value: stats?.failed, color: "var(--bd-danger)" },
                  { name: "Outcome unknown", value: stats?.unknown, color: "var(--bd-warning)" },
                ].map((row) => (
                  <div className="bd-legend-row" key={row.name}>
                    <div className="bd-legend-top"><span className="bd-legend-name"><i className="bd-legend-dot" style={{ background: row.color }} />{row.name}</span><strong>{formatNumber(row.value)} · {share(row.value)}%</strong></div>
                    <div className="bd-progress"><span style={{ width: `${share(row.value)}%`, background: row.color }} /></div>
                  </div>
                ))}
              </div>
            </>}
          </div>
        </section>
      </div>

      <div className="bd-dash-grid">
        <section className="bd-card">
          <div className="bd-card-header">
            <div>
              <div className="bd-card-title">Recent campaigns</div>
              <div className="bd-card-desc">Latest campaign activity</div>
            </div>
            <Link href="/campaigns" className="bd-btn bd-btn-secondary bd-btn-small">View all <ArrowUpRight size={14} /></Link>
          </div>
          {loading ? <TableSkeleton columns={6} rows={4} /> : data?.recentCampaigns?.length ? (
            <DataTable ariaLabel="Recent campaigns table" rows={data.recentCampaigns} getRowId={(campaign) => campaign.id} columns={[
              { id: "campaign", header: "Campaign", cell: (campaign) => <div className="bd-primary-cell">{campaign.name}</div> },
              { id: "status", header: "Status", cell: (campaign) => <StatusBadge status={campaign.status} /> },
              { id: "recipients", header: "Recipients", cell: (campaign) => formatNumber(campaign.total_recipients) },
              { id: "delivered", header: "Delivered", cell: (campaign) => formatNumber(campaign.delivered_count) },
              { id: "read", header: "Read", cell: (campaign) => formatNumber(campaign.read_count) },
              { id: "created", header: "Created", cell: (campaign) => formatDate(campaign.created_at) },
            ]} />
          ) : (
            <EmptyState
              title="No campaigns yet"
              description="Create a campaign to see delivery and read results here."
              action={<Link href="/campaigns" className="bd-btn bd-btn-primary bd-btn-small">Create campaign</Link>}
              icon={<Send />}
            />
          )}
        </section>

        <section className="bd-card">
          <div className="bd-card-header">
            <div>
              <div className="bd-card-title">Quick actions</div>
              <div className="bd-card-desc">Common tasks</div>
            </div>
          </div>
          <div className="bd-quick-list">
            <Link href="/contacts" className="bd-quick-tile">
              <span className="bd-quick-icon tone-blue"><Contact aria-hidden="true" /></span>
              <span className="bd-quick-text"><strong>View all contacts</strong><small>Browse, search, add and import saved contacts</small></span>
              <span className="bd-round-arrow"><ArrowUpRight aria-hidden="true" /></span>
            </Link>
            <Link href="/campaigns" className="bd-quick-tile">
              <span className="bd-quick-icon"><Send aria-hidden="true" /></span>
              <span className="bd-quick-text"><strong>Create campaign</strong><small>Send an approved template</small></span>
              <span className="bd-round-arrow"><ArrowUpRight aria-hidden="true" /></span>
            </Link>
            <Link href="/inbox" className="bd-quick-tile">
              <span className="bd-quick-icon tone-green"><MessageCircle aria-hidden="true" /></span>
              <span className="bd-quick-text"><strong>Open WhatsApp inbox</strong><small>Reply to customer messages</small></span>
              <span className="bd-round-arrow"><ArrowUpRight aria-hidden="true" /></span>
            </Link>
          </div>
        </section>
      </div>
      <p className="bd-reporting-note">Delivery and read counts update when WhatsApp sends message status events.</p>
    </>
  );
}
