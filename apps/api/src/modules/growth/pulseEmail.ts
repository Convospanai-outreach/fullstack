// The Monday email: one team's Growth Pulse for the last full week. Pure. The numbers and sentences are the page's own
// (pulseRules.ts, lib/growth/pulseCopy.ts); who gets it and when is in weeklyPulseService.ts.
import { appUrl } from "@/lib/appUrl";
import { emailLogoHtml } from "@/lib/brandEmail";
import { NO_ACTIONS, NUMBERS_COVER, PULSE_NUMBERS, changeText, periodText, sizeText } from "@/lib/growth/pulseCopy";
import type { getGrowthPulse } from "./growthPulse";

type FilledPulse = Extract<Awaited<ReturnType<typeof getGrowthPulse>>, { isNewTeam: false }>;

export type PulseEmailData = {
    recipientName: string | null;
    /** Set only for a person with more than one team. */
    teamName: string | null;
    pulse: Pick<FilledPulse, "period" | "previousPeriod" | "headline" | "numbers" | "funnel" | "actions">;
};

const ABOUT_NOW = ["replies_waiting", "stalled_deals", "meeting_goal_behind"];
const RIGHT_NOW = "\"Right now\" is when this email was sent, not the week above.";

function escapeHtml(value: string) {
    return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}

/** Null unless the page marks a step as the one that loses the most leads. */
function mostLost(funnel: FilledPulse["funnel"]) {
    const index = funnel.findIndex((step) => step.losesMost);
    const [before, step] = [funnel[index - 1], funnel[index]];
    if (!before || !step) return null;
    const shown = (value: number) => value.toLocaleString("en-US");
    return `Of the week's new leads, most are lost between ${before.label} and ${step.label}: `
        + `${shown(step.count)} of ${shown(before.count)} went on${step.percent === null ? "" : ` (${step.percent}%)`}.`;
}

export function renderPulseEmail({ recipientName, teamName, pulse }: PulseEmailData) {
    const { numbers, actions } = pulse;
    // Every headline is "what changed: the numbers". The subject has no room for the numbers.
    const subject = `Growth Pulse: ${pulse.headline.split(":")[0]!.replace(/\.$/, "")}`;
    const greeting = recipientName ? `Hello, ${recipientName}.` : "Hello.";
    const team = teamName && `Team: ${teamName}`;
    const weeks = `${periodText(pulse.period)}, compared with ${periodText(pulse.previousPeriod)}. India time.`;
    const lost = mostLost(pulse.funnel);
    const rows = PULSE_NUMBERS.map(({ key, label }) =>
        ({ label, count: numbers.current[key].toLocaleString("en-US"), change: changeText(numbers.current[key], numbers.previous[key]) }));
    const rightNow = actions.some(({ key }) => ABOUT_NOW.includes(key)) ? RIGHT_NOW : null;
    // The app opens the team its own menu has selected. No link can choose one.
    const whichTeam = teamName && `Links open the team you used last. If that is not ${teamName}, switch to it in the workspace menu.`;
    const why = "You get this because the weekly growth summary is on.";
    const [pageUrl, settingsUrl] = [appUrl("/analytics/pulse"), appUrl("/settings/notifications")];

    const line = (value: string, style = "margin:0 0 4px;font-size:14px;line-height:1.45;color:#334155") => `<p style="${style}">${escapeHtml(value)}</p>`;
    const muted = "margin:0 0 4px;font-size:13px;line-height:1.45;color:#64748b";
    const block = (title: string, body: string) => `<tr><td style="padding:20px 0 0">
<p style="margin:0 0 8px;font-size:15px;font-weight:600;color:#0f172a">${title}</p>
${body}
</td></tr>`;
    const cell = "padding:8px 0;border-top:1px solid #e2e8f0;font-size:14px";
    const numbersHtml = rows.map(({ label, count, change }) => `<tr>
<td style="${cell};color:#334155">${label}</td>
<td align="right" style="${cell};font-size:18px;font-weight:600;color:#0f172a">${count}</td>
<td align="right" width="120" style="${cell};color:#64748b">${change}</td>
</tr>`).join("\n");
    const actionsHtml = actions.map(({ what, why: reason, worth, href }) => `<div style="margin:0 0 14px">
<p style="margin:0 0 4px;font-size:14px;line-height:1.45"><a href="${escapeHtml(appUrl(href))}" style="color:#4f46e5;text-decoration:none;font-weight:600">${escapeHtml(what)}</a></p>
${line(reason)}
${line(sizeText(worth), muted)}
</div>`).join("\n");

    const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(subject)}</title></head>
<body style="margin:0;padding:0;background:#f1f5f9;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f1f5f9"><tr><td align="center" style="padding:24px 12px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#ffffff;border-radius:12px;padding:24px;word-break:break-word">
<tr><td>
${emailLogoHtml()}
${line(greeting, "margin:0 0 4px;font-size:18px;font-weight:600;color:#0f172a")}
${team ? line(team) : ""}
${line(weeks, muted)}
${line(pulse.headline, "margin:12px 0 16px;font-size:16px;line-height:1.45;color:#0f172a")}
${line(NUMBERS_COVER, muted)}
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-bottom:1px solid #e2e8f0">
${numbersHtml}
</table>
</td></tr>
${lost ? block("Where leads are lost", line(lost)) : ""}
${actions.length ? block("Do this next", `${actionsHtml}${rightNow ? line(rightNow, muted) : ""}`) : `<tr><td style="padding:20px 0 0">${line(NO_ACTIONS)}</td></tr>`}
<tr><td style="padding:20px 0 8px">
<a href="${pageUrl}" style="display:inline-block;background:#4f46e5;color:#ffffff;text-decoration:none;font-size:15px;font-weight:600;padding:12px 20px;border-radius:8px">Open Growth Pulse</a>
${whichTeam ? line(whichTeam, "margin:12px 0 0;font-size:13px;line-height:1.45;color:#64748b") : ""}
</td></tr>
</table>
<p style="max-width:560px;margin:12px auto 0;font-size:12px;color:#475569">${why} <a href="${settingsUrl}" style="color:#475569">Turn it off in notification settings</a>.</p>
</td></tr></table>
</body></html>`;

    const text = [
        greeting,
        ...(team ? [team] : []),
        weeks,
        "",
        pulse.headline,
        "",
        `${NUMBERS_COVER}:`,
        ...rows.map(({ label, count, change }) => `${label}: ${count}, ${change}`),
        "",
        ...(lost ? [lost, ""] : []),
        ...(actions.length ? ["Do this next", ""] : [NO_ACTIONS, ""]),
        ...actions.flatMap(({ what, why: reason, worth, href }) => [`- ${what}`, `  ${reason}`, `  ${sizeText(worth)}`, `  ${appUrl(href)}`, ""]),
        ...(rightNow ? [rightNow, ""] : []),
        `Open Growth Pulse: ${pageUrl}`,
        ...(whichTeam ? [whichTeam] : []),
        "",
        `${why} Turn it off in notification settings: ${settingsUrl}`,
    ].join("\n");

    return { subject, html, text };
}
