"use client";

import { useEffect, useState } from "react";
import { RefreshCw, Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import { GlassCard } from "@/components/ui/GlassCard";
import type { SearchReport } from "@/lib/superadmin/searchReport";

type Row = { key: string; clicks: number; impressions: number; position: number };

const fmt = (n: number) => n.toLocaleString(undefined, { maximumFractionDigits: 0 });

function Change({ now, before, lowerIsBetter }: { now: number | null; before: number | null; lowerIsBetter?: boolean | undefined }) {
  if (now === null) return <span className="text-[11px] text-muted-foreground">No data this month</span>;
  if (before === null) return <span className="text-[11px] text-muted-foreground">No data the month before</span>;
  if (before === 0) {
    return now === 0
      ? <span className="text-[11px] text-muted-foreground">Same as the month before</span>
      : <span className="text-[11px] text-success">Up from none the month before</span>;
  }
  const pct = ((now - before) / before) * 100;
  if (Math.abs(pct) < 0.5) return <span className="text-[11px] text-muted-foreground">Same as the month before</span>;
  const better = lowerIsBetter ? pct < 0 : pct > 0;
  return (
    <span className={`text-[11px] ${better ? "text-success" : "text-destructive"}`}>
      {pct > 0 ? "Up" : "Down"} {Math.abs(pct).toFixed(0)}% on the month before
    </span>
  );
}

function Tile({ label, value, now, before, lowerIsBetter }: { label: string; value: string; now: number | null; before: number | null; lowerIsBetter?: boolean | undefined }) {
  return (
    <GlassCard className="p-4">
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className="mt-1 text-2xl font-bold text-foreground">{value}</p>
      <Change now={now} before={before} lowerIsBetter={lowerIsBetter} />
    </GlassCard>
  );
}

function RowTable({ title, rows, label }: { title: string; rows: Row[]; label: string }) {
  return (
    <GlassCard className="overflow-hidden p-0">
      <p className="border-b border-border px-4 py-2 text-xs font-semibold text-foreground">{title}</p>
      {rows.length === 0 ? (
        <p className="px-4 py-3 text-xs text-muted-foreground">No rows for this month.</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-muted text-muted-foreground">
              <tr>
                <th className="px-4 py-2 font-medium">{label}</th>
                <th className="px-4 py-2 text-right font-medium">Clicks</th>
                <th className="px-4 py-2 text-right font-medium">Impressions</th>
                <th className="px-4 py-2 text-right font-medium">Avg position</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.key} className="border-t border-border">
                  <td className="max-w-xs truncate px-4 py-2 text-foreground" title={row.key}>{row.key}</td>
                  <td className="px-4 py-2 text-right">{fmt(row.clicks)}</td>
                  <td className="px-4 py-2 text-right">{fmt(row.impressions)}</td>
                  <td className="px-4 py-2 text-right">{row.position.toFixed(1)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </GlassCard>
  );
}

// Monthly search report: Google Search Console and GA4 for the last full month, against the month before.
export default function SearchReportTab({ onLoggedOut }: { onLoggedOut: () => void }) {
  const [report, setReport] = useState<SearchReport | null>(null);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);

  const load = async (refresh = false) => {
    setLoading(true);
    setFailed(false);
    try {
      const response = await fetch(`/api/superadmin/search-report${refresh ? "?refresh=1" : ""}`, { cache: "no-store" });
      if (response.status === 401) return onLoggedOut();
      if (!response.ok) throw new Error(String(response.status));
      setReport(await response.json());
    } catch {
      setFailed(true);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, []);

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <Search className="h-4 w-4 text-primary" />
          <h2 className="text-sm font-semibold text-foreground">
            Monthly search report{report?.connected ? ` · ${report.month.label}` : ""}
          </h2>
        </div>
        <Button variant="outline" size="sm" onClick={() => void load(true)} disabled={loading}>
          <RefreshCw className={`mr-1 h-3 w-3 ${loading ? "animate-spin" : ""}`} /> Refresh
        </Button>
      </div>

      {failed && <GlassCard className="p-4 text-xs text-destructive">The report could not be loaded. Try Refresh.</GlassCard>}
      {!failed && loading && !report && <GlassCard className="p-4 text-xs text-muted-foreground">Loading…</GlassCard>}

      {report && !report.connected && (
        <GlassCard className="space-y-1 p-4 text-xs text-muted-foreground">
          <p className="font-medium text-foreground">Not connected</p>
          <p>{report.reason}</p>
          <p>
            Add a Google service account as a user on the Search Console property and as a Viewer on the GA4 property, then set
            SEARCH_REPORT_GOOGLE_SA_JSON and SEARCH_REPORT_GA4_PROPERTY on the web service.
          </p>
        </GlassCard>
      )}

      {report?.connected && (
        <>
          <p className="text-xs text-muted-foreground">
            {report.month.start} to {report.month.end}, compared with {report.previous.label}. Search Console data can lag by two to three days.
          </p>

          {"error" in report.search ? (
            <GlassCard className="p-4 text-xs text-destructive">Search Console: {report.search.error}</GlassCard>
          ) : (
            <>
              <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
                <Tile label="Clicks from Google" value={fmt(report.search.current.clicks)} now={report.search.current.clicks} before={report.search.previous.clicks} />
                <Tile label="Impressions" value={fmt(report.search.current.impressions)} now={report.search.current.impressions} before={report.search.previous.impressions} />
                <Tile label="Click-through rate" value={`${(report.search.current.ctr * 100).toFixed(1)}%`} now={report.search.current.ctr} before={report.search.previous.ctr} />
                <Tile label="Average position" value={report.search.current.position === null ? "No data" : report.search.current.position.toFixed(1)} now={report.search.current.position} before={report.search.previous.position} lowerIsBetter />
              </div>
              <div className="grid gap-3 lg:grid-cols-2">
                <RowTable title="Top search queries" rows={report.search.topQueries} label="Query" />
                <RowTable title="Top pages" rows={report.search.topPages} label="Page" />
              </div>
            </>
          )}

          {report.analytics === null ? (
            <GlassCard className="p-4 text-xs text-muted-foreground">GA4 is not part of this report until SEARCH_REPORT_GA4_PROPERTY is set.</GlassCard>
          ) : "error" in report.analytics ? (
            <GlassCard className="p-4 text-xs text-destructive">GA4: {report.analytics.error}</GlassCard>
          ) : (
            <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
              <Tile label="Sessions (GA4)" value={fmt(report.analytics.current.sessions)} now={report.analytics.current.sessions} before={report.analytics.previous.sessions} />
              <Tile label="Users (GA4)" value={fmt(report.analytics.current.users)} now={report.analytics.current.users} before={report.analytics.previous.users} />
              <Tile label="Verified sign-ups" value={fmt(report.analytics.current.signUps)} now={report.analytics.current.signUps} before={report.analytics.previous.signUps} />
              <Tile label="Enquiries and invite requests" value={fmt(report.analytics.current.leads)} now={report.analytics.current.leads} before={report.analytics.previous.leads} />
            </div>
          )}
        </>
      )}
    </div>
  );
}
