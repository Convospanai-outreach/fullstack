import { GlassCard } from "@/components/ui/GlassCard";
import { Badge } from "@/components/ui/badge";
import { currentWebsiteSignals, SIGNAL_LABELS, type SignalKey } from "@/lib/icpScoring";

/** What the NetJana import stores on Lead.enrichedData.netjanaData. Only filled values are kept. */
interface NetjanaData {
    group?: string | null;
    industry?: string | null;
    department?: string | null;
    seniority?: string | null;
    location?: string | null;
    emailStatus?: string;
    score?: number;
    tags?: string[];
    details?: Record<string, string>;
    updatedAt?: string;
}

interface IntelLead {
    jobTitle?: string | null;
    location?: string | null;
    company?: string | null;
    domain?: string | null;
    email?: string | null;
    /** CraftMyFunnel's own check of the address; UNKNOWN until it has made one. */
    emailStatus?: string | null;
    phone?: string | null;
    linkedIn?: string | null;
    enrichedData?: unknown;
}

const day = (iso: string) => new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

/** A column heading from the user's own file, readable: "annual_turnover" -> "Annual turnover". */
const heading = (key: string) => key.replace(/_/g, " ").replace(/^./, (c) => c.toUpperCase());

/** What the company's website showed, or why there is nothing to show. */
export function websiteSigns(lead: { domain?: string | null; enrichedData?: unknown }) {
    const stored = currentWebsiteSignals(lead);
    const found = Object.entries(stored?.values ?? {})
        .filter(([, v]) => v?.present)
        .map(([key, v]) => ({
            label: SIGNAL_LABELS[key as SignalKey],
            url: /^https?:\/\//i.test(v?.evidenceUrl ?? "") ? v!.evidenceUrl! : null,
        }));
    const note = !stored ? "Not checked" : stored.unreadable ? "Site could not be read"
        : stored.failedAt ? "Latest check could not read the site" : found.length ? null : "Nothing found";
    return { found, note, checkedAt: stored?.checkedAt };
}

function Tile({ title, lines }: { title: string; lines: (string | null | undefined | false)[] }) {
    const shown = lines.filter(Boolean) as string[];
    return (
        <div className="rounded-lg bg-muted p-3">
            <p className="font-semibold text-foreground">{title}</p>
            {shown.length ? (
                shown.map((line, i) => <p key={i} className="text-foreground/70 break-words">{line}</p>)
            ) : (
                <p className="text-muted-foreground">Nothing yet</p>
            )}
        </div>
    );
}

export function NetjanaIntelCard({ lead }: { lead: IntelLead }) {
    const imported = (lead.enrichedData as { netjanaData?: NetjanaData } | null)?.netjanaData;
    if (!imported && !currentWebsiteSignals(lead)) return null;
    const data: NetjanaData = imported ?? {};
    const signs = websiteSigns(lead);
    const reachable = [lead.email && "email", lead.phone && "phone", lead.linkedIn && "LinkedIn"].filter(Boolean).join(", ");
    const rows: [string, string][] = [
        ...(data.group ? [["Group", data.group] as [string, string]] : []),
        ...(data.tags?.length ? [["Tags", data.tags.join(", ")] as [string, string]] : []),
        ...Object.entries(data.details ?? {}).map(([k, v]) => [heading(k), v] as [string, string]),
        ...(typeof data.score === "number" ? [["Record completeness", `${Math.round(data.score * 100)}%`] as [string, string]] : []),
    ];

    return (
        <GlassCard className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-lg font-semibold">NetJana intelligence</h3>
                <div className="flex flex-wrap items-center gap-2">
                    {data.emailStatus === "unverified" && (lead.emailStatus ?? "UNKNOWN") === "UNKNOWN" ? <Badge variant="warning">Email not verified</Badge> : null}
                    {data.updatedAt ? <span className="text-xs text-muted-foreground">Updated {day(data.updatedAt)}</span> : null}
                </div>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-sm">
                <Tile
                    title="Person"
                    lines={[lead.jobTitle, [data.seniority, data.department].filter(Boolean).join(", "), lead.location || data.location, reachable && `Reach by ${reachable}`]}
                />
                <Tile title="Company" lines={[lead.company, lead.domain, data.industry]} />
                <div className="rounded-lg bg-muted p-3">
                    <p className="font-semibold text-foreground">From their website</p>
                    {signs.found.map((s) => (
                        <p key={s.label}>
                            {s.url ? (
                                <a href={s.url} target="_blank" rel="noopener noreferrer" className="text-primary underline">{s.label}</a>
                            ) : (
                                <span className="text-foreground/70">{s.label}</span>
                            )}
                        </p>
                    ))}
                    {signs.note ? <p className="text-muted-foreground">{signs.note}</p> : null}
                    {signs.checkedAt ? <p className="text-xs text-muted-foreground">Checked {day(signs.checkedAt)}</p> : null}
                </div>
            </div>
            {rows.length ? (
                <div className="text-sm">
                    <p className="mb-1 text-muted-foreground">Everything else NetJana sent</p>
                    <table className="w-full table-fixed">
                        <tbody>
                            {rows.map(([label, value]) => (
                                <tr key={label} className="border-t border-border align-top">
                                    <th scope="row" className="w-2/5 py-1 pr-3 text-left font-normal text-muted-foreground break-words">{label}</th>
                                    <td className="py-1 break-words">{value}</td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </div>
            ) : null}
        </GlassCard>
    );
}
