import Link from "next/link";
import { getCurrentContext } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { ChevronDown, Search, UserPlus, Users } from "lucide-react";
import { SectionHeader } from "@/components/ui/SectionHeader";
import LeadsSelectionGrid from "@/components/leads/LeadsSelectionGrid";
import { leadPropertyFilterWhere } from "@/lib/leadProperties/filter";
import { FindEmailsButton } from "@/components/leads/FindEmailsButton";
import { NetjanaLeadsLink } from "@/components/netjana/NetjanaLeadsLink";
import { priorityScore, storedIcpFit } from "@/lib/icpScoring";

const PIPELINE_STAGES = ["COLD", "WARM", "HOT", "COORDINATING", "MEETING_CONFIRMED", "COMPLETED", "CLOSED_WON", "CLOSED_LOST"];

export const dynamic = "force-dynamic";

type PageSearchParams = Record<string, string | string[] | undefined>;

function firstParam(value: string | string[] | undefined) {
    return Array.isArray(value) ? value[0] || "" : value || "";
}

const PAGE_SIZE = 100;

function pageNumber(value: string | string[] | undefined) {
    const page = Math.floor(Number(firstParam(value)));
    return page >= 1 ? Math.min(page, 100_000) : 1;
}

async function loadLeads(searchParams: PageSearchParams) {
    const { userId, teamId } = await getCurrentContext();
    if (!userId || !teamId) return { leads: [], total: 0, pages: 1, unauthorized: true };

    const search = firstParam(searchParams["search"]).trim();
    const status = firstParam(searchParams["status"]).trim();
    const channelFilter = firstParam(searchParams["channelFilter"]).trim();
    const company = firstParam(searchParams["company"]).trim();
    const jobTitle = firstParam(searchParams["jobTitle"]).trim();
    const pipelineState = firstParam(searchParams["pipelineState"]).trim();
    const clusterLabel = firstParam(searchParams["clusterLabel"]).trim();
    const minIcpFitScore = firstParam(searchParams["minIcpFitScore"]).trim();
    const byPriority = firstParam(searchParams["sort"]) === "priority";
    const page = pageNumber(searchParams["page"]);
    const start = (page - 1) * PAGE_SIZE;
    const end = start + PAGE_SIZE;
    const where: any = { teamId };

    if (search) {
        where.OR = [
            { fullName: { contains: search, mode: "insensitive" } },
            { email: { contains: search, mode: "insensitive" } },
            { company: { contains: search, mode: "insensitive" } },
        ];
    }
    if (status) where.status = status;
    if (channelFilter === "linkedin_captured_not_contacted") {
        where.channelStatuses = { some: { channel: "LINKEDIN", status: { in: ["CAPTURED", "DRAFTED"] } } };
    }
    if (company) where.company = { contains: company, mode: "insensitive" };
    if (jobTitle) where.jobTitle = { contains: jobTitle, mode: "insensitive" };
    if (pipelineState) where.pipelineState = pipelineState;
    if (clusterLabel) where.clusterLabel = clusterLabel;
    if (minIcpFitScore && !Number.isNaN(Number(minIcpFitScore))) {
        where.icpFitScore = { gte: Number(minIcpFitScore) };
    }

    // Custom property filter: ?property=<key>&op=equals|contains&value=<text>. An invalid filter is ignored.
    const propertyKey = firstParam(searchParams["property"]).trim();
    if (propertyKey) {
        const definition = await prisma.leadProperty.findFirst({ where: { teamId, key: propertyKey, archivedAt: null } });
        if (definition) {
            const filter = leadPropertyFilterWhere({ key: definition.key, type: definition.type, options: Array.isArray(definition.options) ? definition.options.filter((o): o is string => typeof o === "string") : null }, firstParam(searchParams["op"]) || "equals", firstParam(searchParams["value"]));
            if (filter.ok) Object.assign(where, filter.where);
        }
    }

    if (!byPriority) {
        const [leads, total] = await Promise.all([
            // Imported leads share one time; without the id, pages could repeat or skip them.
            prisma.lead.findMany({ where, skip: start, take: PAGE_SIZE, orderBy: [{ updatedAt: "desc" }, { id: "desc" }], include: { channelStatuses: true, campaign: { select: { icpId: true } } } }),
            prisma.lead.count({ where }),
        ]);
        return { leads: leads.map(withPriority), total, pages: Math.max(1, Math.ceil(total / PAGE_SIZE)), unauthorized: false };
    }

    // Priority is fit weighed by how much of the ICP could be checked, raised by intent. The database
    // can only order by fit, so leads are read best fit first until no unread lead can make this page:
    // a lead with fit f has priority at most max(f, 50).
    const ranked: { id: string; priority: number | null }[] = [];
    for (let skip = 0; skip < MAX_PRIORITY_SCAN; skip += PRIORITY_PAGE) {
        const batch = await prisma.lead.findMany({
            where,
            orderBy: [{ icpFitScore: { sort: "desc", nulls: "last" } }, { intentScore: { sort: "desc", nulls: "last" } }, { updatedAt: "desc" }, { id: "desc" }],
            skip,
            take: PRIORITY_PAGE,
            select: { id: true, icpFitScore: true, intentScore: true, enrichedData: true, campaign: { select: { icpId: true } } },
        });
        ranked.push(...batch.map((lead) => ({ id: lead.id, priority: withPriority(lead).priority })));
        const last = batch[batch.length - 1]?.icpFitScore;
        if (batch.length < PRIORITY_PAGE) break;
        // Only unscored leads are left and they keep their read order, so read until the page is full.
        if (last === null || last === undefined) {
            if (ranked.length >= end) break;
            continue;
        }
        const top = ranked.map((r) => r.priority ?? -1).sort((x, y) => y - x);
        if (top.length >= end && top[end - 1]! >= Math.max(last, 50)) break;
    }
    ranked.sort((a, b) => (b.priority ?? -1) - (a.priority ?? -1));
    const ids = ranked.slice(start, end).map((r) => r.id);
    const [rows, total] = await Promise.all([
        prisma.lead.findMany({ where: { id: { in: ids } }, include: { channelStatuses: true, campaign: { select: { icpId: true } } } }),
        prisma.lead.count({ where }),
    ]);
    const byId = new Map(rows.map((r) => [r.id, withPriority(r)]));
    // Priority order only ranks the first MAX_PRIORITY_SCAN leads, so its pages stop there.
    const pages = Math.max(1, Math.ceil(Math.min(total, MAX_PRIORITY_SCAN) / PAGE_SIZE));
    return { leads: ids.map((id) => byId.get(id)).filter((r): r is NonNullable<typeof r> => !!r), total, pages, unauthorized: false };
}

const PRIORITY_PAGE = 500;
const MAX_PRIORITY_SCAN = 5000;

/**
 * Adds priority and coverage. A fit stored for another ICP than the lead's campaign uses gives no
 * priority; a score saved before coverage was kept counts as nothing checked.
 */
function withPriority<T extends { icpFitScore: number | null; intentScore: number | null; enrichedData: unknown; campaign?: { icpId: string | null } | null }>(lead: T) {
    const fit = storedIcpFit(lead.enrichedData);
    const stale = !!fit && fit.icpId !== lead.campaign?.icpId;
    return {
        ...lead,
        priority: stale ? null : priorityScore(lead.icpFitScore, lead.intentScore, fit ?? { known: 0, specified: 1 }),
        fitKnown: stale ? null : fit?.known ?? null,
        fitSpecified: stale ? null : fit?.specified ?? null,
    };
}

export default async function LeadsPage({
    searchParams,
}: {
    searchParams?: Promise<PageSearchParams> | PageSearchParams;
}) {
    const params = (await searchParams) || {};
    const search = firstParam(params["search"]);
    const status = firstParam(params["status"]);
    const channelFilter = firstParam(params["channelFilter"]);
    const company = firstParam(params["company"]);
    const jobTitle = firstParam(params["jobTitle"]);
    const pipelineState = firstParam(params["pipelineState"]);
    const clusterLabel = firstParam(params["clusterLabel"]);
    const minIcpFitScore = firstParam(params["minIcpFitScore"]);
    const sort = firstParam(params["sort"]);
    const propertyKey = firstParam(params["property"]);
    // Any filter on the page means "no results" is about the filter, not an empty workspace. Sort is not a filter.
    // The property operator and value only count when a property is chosen (the form always sends op=equals).
    const filtered = Object.entries(params).some(([key, value]) => key !== "sort" && key !== "page" && (propertyKey || (key !== "op" && key !== "value")) && firstParam(value).trim() !== "");
    const propertyOp = firstParam(params["op"]) || "equals";
    const propertyValue = firstParam(params["value"]);
    const { leads, total, pages, unauthorized } = await loadLeads(params);
    const page = pageNumber(params["page"]);
    const pageHref = (target: number) => {
        const query = new URLSearchParams();
        for (const [key, value] of Object.entries(params)) {
            if (key !== "page" && firstParam(value)) query.set(key, firstParam(value));
        }
        if (target > 1) query.set("page", String(target));
        return query.size ? `/leads?${query}` : "/leads";
    };
    const pageLink = "inline-flex h-8 items-center border border-border rounded-md px-4 text-xs font-medium text-foreground hover:bg-accent transition-colors";
    const { teamId } = await getCurrentContext();
    // Superadmin platform switch "osm_discovery" (lib/flags/config.ts), default off.
    const osmDiscovery = await prisma.featureFlag.findUnique({ where: { key: "osm_discovery" }, select: { isEnabled: true } });
    const propertyDefs = teamId
        ? await prisma.leadProperty.findMany({ where: { teamId, archivedAt: null }, select: { key: true, label: true }, orderBy: { createdAt: "asc" } })
        : [];

    return (
        <div className="space-y-6 max-w-5xl mx-auto pb-12">
            <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-4">
                <SectionHeader
                    title="Leads"
                    subtitle="Track customer signal captures, queue metadata enrichment states, and review automated outreach transitions."
                />

                <div className="flex flex-wrap items-center gap-3">
                    <Link
                        href="/leads/import"
                        id="import-csv-btn"
                        data-write
                        className="h-9 border border-input rounded-md px-4 text-xs font-medium text-foreground hover:bg-accent hover:text-accent-foreground transition-colors flex items-center gap-2"
                    >
                        Import CSV
                    </Link>

                    {osmDiscovery?.isEnabled === true && (
                        <Link
                            href="/leads/discover"
                            id="discover-leads-btn"
                            className="h-9 border border-input rounded-md px-4 text-xs font-medium text-foreground hover:bg-accent hover:text-accent-foreground transition-colors flex items-center gap-2"
                        >
                            Discover
                        </Link>
                    )}

                    <NetjanaLeadsLink />

                    <FindEmailsButton />

                    <Link href="/leads/new" id="add-lead-btn" data-write>
                        <button className="h-9 bg-primary text-primary-foreground hover:bg-primary/90 px-4 text-xs font-medium rounded-md shadow-sm transition-all flex items-center gap-2">
                            <UserPlus className="w-4 h-4" />
                            Add Lead
                        </button>
                    </Link>
                </div>
            </div>

            <form className="rounded-lg border bg-card text-card-foreground shadow-sm p-4 space-y-3">
                <div className="flex flex-col md:flex-row gap-3">
                    <div className="flex-1 relative">
                        <Search className="absolute left-3.5 top-2.5 h-4 w-4 text-muted-foreground" />
                        <input
                            type="text"
                            name="search"
                            placeholder="Search by name, email, or domain..."
                            className="w-full bg-card border border-input rounded-md pl-10 pr-4 py-1.5 text-xs font-medium placeholder:text-muted-foreground text-foreground outline-none focus:ring-1 focus:ring-ring transition-colors"
                            defaultValue={search}
                            id="lead-search-input"
                        />
                    </div>

                    <div className="relative md:w-48">
                        <select
                            name="status"
                            defaultValue={status}
                            className="w-full bg-card border border-input rounded-md px-3 py-1.5 text-xs font-medium text-foreground outline-none appearance-none focus:ring-1 focus:ring-ring transition-colors cursor-pointer"
                            id="lead-status-select"
                            aria-label="Filter by status"
                        >
                            <option value="">All Statuses</option>
                            <option value="NEW">New</option>
                            <option value="CONTACTED">Contacted</option>
                            <option value="CONNECTED">Engaged</option>
                            <option value="REPLIED">Replied</option>
                        </select>
                        <ChevronDown className="absolute right-3 top-2.5 h-4 w-4 text-muted-foreground pointer-events-none" />
                    </div>
                    <button className="h-9 border border-input rounded-md px-5 text-xs font-medium text-foreground hover:bg-accent hover:text-accent-foreground transition-colors">
                        Search
                    </button>
                </div>

                <div className="flex flex-col md:flex-row gap-3">
                    <input
                        type="text"
                        name="company"
                        placeholder="Filter by company..."
                        defaultValue={company}
                        className="flex-1 bg-card border border-input rounded-md px-3 py-1.5 text-xs font-medium placeholder:text-muted-foreground text-foreground outline-none focus:ring-1 focus:ring-ring transition-colors"
                        id="lead-company-input"
                    />
                    <input
                        type="text"
                        name="jobTitle"
                        placeholder="Filter by job title..."
                        defaultValue={jobTitle}
                        className="flex-1 bg-card border border-input rounded-md px-3 py-1.5 text-xs font-medium placeholder:text-muted-foreground text-foreground outline-none focus:ring-1 focus:ring-ring transition-colors"
                        id="lead-jobtitle-input"
                    />
                    <div className="relative md:w-56">
                        <select
                            name="pipelineState"
                            defaultValue={pipelineState}
                            className="w-full bg-card border border-input rounded-md px-3 py-1.5 text-xs font-medium text-foreground outline-none appearance-none focus:ring-1 focus:ring-ring transition-colors cursor-pointer"
                            id="lead-pipeline-select"
                            aria-label="Filter by funnel stage"
                        >
                            <option value="">All funnel stages</option>
                            {PIPELINE_STAGES.map((s) => (
                                <option key={s} value={s}>{s.replace(/_/g, " ")}</option>
                            ))}
                        </select>
                        <ChevronDown className="absolute right-3 top-2.5 h-4 w-4 text-muted-foreground pointer-events-none" />
                    </div>
                    <div className="relative md:w-48">
                        <select
                            name="clusterLabel"
                            defaultValue={clusterLabel}
                            className="w-full bg-card border border-input rounded-md px-3 py-1.5 text-xs font-medium text-foreground outline-none appearance-none focus:ring-1 focus:ring-ring transition-colors cursor-pointer"
                            id="lead-cluster-select"
                            aria-label="Filter by cohort"
                        >
                            <option value="">All cohorts</option>
                            <option value="HIGH_VALUE">High value</option>
                            <option value="AT_RISK">At risk</option>
                            <option value="DORMANT">Dormant</option>
                            <option value="NEW">New</option>
                        </select>
                        <ChevronDown className="absolute right-3 top-2.5 h-4 w-4 text-muted-foreground pointer-events-none" />
                    </div>
                    <input
                        type="number"
                        name="minIcpFitScore"
                        min={0}
                        max={100}
                        placeholder="Min. ICP fit %"
                        defaultValue={minIcpFitScore}
                        className="md:w-36 bg-card border border-input rounded-md px-3 py-1.5 text-xs font-medium placeholder:text-muted-foreground text-foreground outline-none focus:ring-1 focus:ring-ring transition-colors"
                        id="lead-icp-fit-input"
                    />
                    <div className="relative">
                        <select
                            name="sort"
                            defaultValue={sort}
                            aria-label="Order leads"
                            className="appearance-none bg-card border border-input rounded-md pl-3 pr-8 py-1.5 text-xs font-medium text-foreground outline-none focus:ring-1 focus:ring-ring"
                        >
                            <option value="">Recently updated</option>
                            <option value="priority">Priority (fit × intent)</option>
                        </select>
                        <ChevronDown className="absolute right-3 top-2.5 h-4 w-4 text-muted-foreground pointer-events-none" />
                    </div>
                </div>

                <div className="flex flex-wrap items-center gap-3 pt-3 border-t border-border/50">
                    <span className="text-[10px] uppercase tracking-wider text-muted-foreground font-semibold">Channel Mode</span>
                    <div className="relative">
                        <select
                            name="channelFilter"
                            defaultValue={channelFilter}
                            className="bg-transparent text-xs text-foreground outline-none appearance-none pr-6 cursor-pointer hover:text-foreground/80 transition-colors"
                            id="lead-channel-select"
                            aria-label="Filter by channel"
                        >
                            <option value="">All outreach channels</option>
                            <option value="linkedin_captured_not_contacted">LI captured | Uncontacted</option>
                        </select>
                        <ChevronDown className="absolute right-0 top-1 h-3.5 w-3.5 text-muted-foreground pointer-events-none" />
                    </div>
                    <span className="ml-auto text-[10px] uppercase tracking-wider text-muted-foreground font-semibold">{total} records</span>
                </div>
                {propertyDefs.length > 0 && (
                    <div className="flex flex-col md:flex-row gap-3">
                        <div className="relative md:w-56">
                            <select
                                name="property"
                                defaultValue={propertyKey}
                                className="w-full bg-card border border-input rounded-md px-3 py-1.5 text-xs font-medium text-foreground outline-none appearance-none focus:ring-1 focus:ring-ring transition-colors cursor-pointer"
                                id="lead-property-select"
                            >
                                <option value="">Any custom property</option>
                                {propertyDefs.map((def) => (
                                    <option key={def.key} value={def.key}>{def.label}</option>
                                ))}
                            </select>
                            <ChevronDown className="absolute right-3 top-2.5 h-4 w-4 text-muted-foreground pointer-events-none" />
                        </div>
                        <div className="relative md:w-40">
                            <select
                                name="op"
                                defaultValue={propertyOp}
                                className="w-full bg-card border border-input rounded-md px-3 py-1.5 text-xs font-medium text-foreground outline-none appearance-none focus:ring-1 focus:ring-ring transition-colors cursor-pointer"
                                id="lead-property-op-select"
                            >
                                <option value="equals">equals</option>
                                <option value="contains">contains (text)</option>
                            </select>
                            <ChevronDown className="absolute right-3 top-2.5 h-4 w-4 text-muted-foreground pointer-events-none" />
                        </div>
                        <input
                            type="text"
                            name="value"
                            placeholder="Value: yes/no as true or false, dates as YYYY-MM-DD"
                            defaultValue={propertyValue}
                            className="flex-1 bg-card border border-input rounded-md px-3 py-1.5 text-xs font-medium placeholder:text-muted-foreground text-foreground outline-none focus:ring-1 focus:ring-ring transition-colors"
                            id="lead-property-value-input"
                        />
                    </div>
                )}
            </form>

            {unauthorized ? (
                <div className="rounded-[4px] border border-dashed border-border bg-[var(--glass-fill)] text-center py-16 ">
                    <h2 className="text-sm font-semibold text-foreground uppercase tracking-wider">Sign In Required</h2>
                </div>
            ) : leads.length === 0 ? (
                <div className="rounded-[4px] border border-dashed border-border bg-[var(--glass-fill)] text-center py-16  flex flex-col items-center justify-center">
                    <Users className="w-10 h-10 text-muted-foreground mb-4 stroke-[1.5]" />
                    <h2 className="text-sm font-semibold text-foreground tracking-wide">No Leads Found</h2>
                    <p className="text-xs text-muted-foreground mt-1 max-w-sm font-sans leading-relaxed">
                        No active records match the current filter set. Import new targets via CSV or add a lead to get started.
                    </p>
                    {!filtered && (
                        <div className="flex gap-3">
                            <Link href="/leads/import" data-write className="mt-6 inline-flex h-8 items-center border border-border px-4 text-[11px] font-medium text-foreground hover:bg-accent transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/60">Import CSV</Link>
                            <Link href="/leads/new" data-write className="mt-6 inline-flex h-8 items-center border border-border px-4 text-[11px] font-medium text-foreground hover:bg-accent transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/60">Add a lead</Link>
                        </div>
                    )}
                </div>
            ) : (
                // A new page starts with nothing selected.
                <LeadsSelectionGrid key={page} leads={leads} />
            )}

            {!unauthorized && (pages > 1 || page > 1) && (
                <nav aria-label="Lead pages" className="flex items-center justify-between gap-3">
                    <span>{page > 1 && <Link href={pageHref(Math.min(page - 1, pages))} className={pageLink}>Previous</Link>}</span>
                    <span className="text-xs text-muted-foreground">Page {Math.min(page, pages)} of {pages}</span>
                    <span>{page < pages && <Link href={pageHref(page + 1)} className={pageLink}>Next</Link>}</span>
                </nav>
            )}
        </div>
    );
}
