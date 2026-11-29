import type { SearchReport } from "./searchReport";

type ConnectedReport = Extract<SearchReport, { connected: true }>;

const fmt = (n: number) => Math.round(n).toLocaleString("en-US");
const escapeHtml = (value: string) =>
    value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

function change(now: number | null, before: number | null, lowerIsBetter = false): string {
    if (now === null) return "no data this month";
    if (before === null) return "no data the month before";
    if (before === 0) return now === 0 ? "same as the month before" : "up from none the month before";
    const pct = ((now - before) / before) * 100;
    if (Math.abs(pct) < 0.5) return "same as the month before";
    const direction = pct > 0 ? "up" : "down";
    const verdict = (lowerIsBetter ? pct < 0 : pct > 0) ? "better" : "worse";
    return `${direction} ${Math.abs(pct).toFixed(0)}% (${verdict})`;
}

/** Subject, HTML and text for the monthly search report email. Search queries and URLs are escaped. */
export function renderSearchReportEmail(report: ConnectedReport, panelUrl: string) {
    const lines: [string, string, string][] = [];
    if (!("error" in report.search)) {
        const { current: c, previous: p } = report.search;
        lines.push(
            ["Clicks from Google", fmt(c.clicks), change(c.clicks, p.clicks)],
            ["Impressions", fmt(c.impressions), change(c.impressions, p.impressions)],
            ["Click-through rate", `${(c.ctr * 100).toFixed(1)}%`, change(c.ctr, p.ctr)],
            ["Average position", c.position === null ? "no data" : c.position.toFixed(1), change(c.position, p.position, true)],
        );
    }
    if (report.analytics && !("error" in report.analytics)) {
        const { current: c, previous: p } = report.analytics;
        lines.push(
            ["Sessions (GA4)", fmt(c.sessions), change(c.sessions, p.sessions)],
            ["Users (GA4)", fmt(c.users), change(c.users, p.users)],
            ["Verified sign-ups", fmt(c.signUps), change(c.signUps, p.signUps)],
            ["Enquiries and invite requests", fmt(c.leads), change(c.leads, p.leads)],
        );
    }
    const problems = [
        "error" in report.search ? `Search Console: ${report.search.error}` : null,
        report.analytics && "error" in report.analytics ? `GA4: ${report.analytics.error}` : null,
    ].filter((p): p is string => p !== null);
    const topQueries = "error" in report.search ? [] : report.search.topQueries.slice(0, 5);
    const topPages = "error" in report.search ? [] : report.search.topPages.slice(0, 5);

    const subject = `Search report for ${report.month.label}` +
        ("error" in report.search ? "" : `: ${fmt(report.search.current.clicks)} clicks from Google`);

    const text = [
        `Search report for ${report.month.label} (${report.month.start} to ${report.month.end}), compared with ${report.previous.label}.`,
        "",
        ...lines.map(([label, value, delta]) => `${label}: ${value}, ${delta}`),
        ...(topQueries.length ? ["", "Top search queries:", ...topQueries.map((r) => `- ${r.key}: ${fmt(r.clicks)} clicks`)] : []),
        ...(topPages.length ? ["", "Top pages:", ...topPages.map((r) => `- ${r.key}: ${fmt(r.clicks)} clicks`)] : []),
        ...(problems.length ? ["", ...problems] : []),
        "",
        `Full report: ${panelUrl}`,
    ].join("\n");

    const cell = "padding:6px 10px;border-bottom:1px solid #eee;";
    const list = (title: string, rows: { key: string; clicks: number }[]) => rows.length
        ? `<h3 style="font-size:14px;margin:20px 0 6px">${title}</h3><ul style="padding-left:18px;margin:0">${rows
              .map((r) => `<li>${escapeHtml(r.key)}: ${fmt(r.clicks)} clicks</li>`).join("")}</ul>`
        : "";
    const html = `<div style="font-family:Arial,sans-serif;font-size:14px;color:#222;max-width:600px">
<h2 style="font-size:18px;margin:0 0 4px">Search report for ${escapeHtml(report.month.label)}</h2>
<p style="color:#666;margin:0 0 16px">${report.month.start} to ${report.month.end}, compared with ${escapeHtml(report.previous.label)}.</p>
${lines.length ? `<table style="border-collapse:collapse;width:100%">${lines
        .map(([label, value, delta]) => `<tr><td style="${cell}">${label}</td><td style="${cell}font-weight:bold;text-align:right">${value}</td><td style="${cell}color:#666">${delta}</td></tr>`)
        .join("")}</table>` : ""}
${list("Top search queries", topQueries)}
${list("Top pages", topPages)}
${problems.map((p) => `<p style="color:#b91c1c">${escapeHtml(p)}</p>`).join("")}
<p style="margin-top:20px"><a href="${escapeHtml(panelUrl)}">Open the full report in the superadmin panel</a></p>
</div>`;

    return { subject, html, text };
}
