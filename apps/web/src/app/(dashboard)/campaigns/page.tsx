import Link from "next/link";
import { getCurrentContext } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { PROCESSED_LEAD_STATUSES } from "@/lib/campaignLeadStatus";
import { ChevronDown, Megaphone, Plus, Search } from "lucide-react";
import ExportButton from "@/modules/data-export/ui/ExportButton";
import { cn } from "@/lib/utils";
import { SectionHeader } from "@/components/ui/SectionHeader";

export const dynamic = "force-dynamic";

type PageSearchParams = Record<string, string | string[] | undefined>;

function firstParam(value: string | string[] | undefined) {
    return Array.isArray(value) ? value[0] || "" : value || "";
}

async function loadCampaigns(searchParams: PageSearchParams) {
    const { userId, teamId } = await getCurrentContext();
    if (!userId || !teamId) return { campaigns: [], unauthorized: true };

    const search = firstParam(searchParams["search"]).trim();
    const status = firstParam(searchParams["status"]).trim();
    const where: any = { teamId };

    if (status) where.status = status;
    if (search) {
        where.OR = [
            { name: { contains: search, mode: "insensitive" } },
            { description: { contains: search, mode: "insensitive" } },
        ];
    }

    const campaigns = await prisma.campaign.findMany({
        where,
        orderBy: { createdAt: "desc" },
        include: { _count: { select: { leadList: true } } },
    });

    // Finished leads are counted in the database; loading their rows grows with the lead list.
    const finished = campaigns.length
        ? await prisma.lead.groupBy({
            by: ["campaignId"],
            where: { teamId, campaignId: { in: campaigns.map((c) => c.id) }, status: { in: PROCESSED_LEAD_STATUSES } },
            _count: { _all: true },
        })
        : [];
    const processed = new Map(finished.map((row) => [row.campaignId, row._count._all]));

    return { campaigns: campaigns.map((c) => ({ ...c, processedCount: processed.get(c.id) ?? 0 })), unauthorized: false };
}

export default async function CampaignsPage({
    searchParams,
}: {
    searchParams?: Promise<PageSearchParams> | PageSearchParams;
}) {
    const params = (await searchParams) || {};
    const search = firstParam(params["search"]);
    const status = firstParam(params["status"]);
    const { campaigns, unauthorized } = await loadCampaigns(params);

    return (
        <div className="space-y-6 max-w-6xl mx-auto pb-12">
            <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-4">
                <SectionHeader title="Campaigns" />

                <div className="flex items-center gap-3">
                    <ExportButton type="campaigns" />

                    <Link href="/campaigns/new" id="create-campaign-btn" data-write>
                        <button className="h-9 bg-primary text-primary-foreground hover:bg-primary/90 px-4 text-[13px] font-medium shadow-sm transition-all flex items-center gap-2">
                            <Plus className="w-4 h-4" />
                            Create Campaign
                        </button>
                    </Link>
                </div>
            </div>

            <form className="rounded-lg border bg-card text-card-foreground shadow-sm p-4 flex flex-col md:flex-row gap-3">
                <div className="flex-1 relative">
                    <Search className="absolute left-3.5 top-2.5 h-4 w-4 text-muted-foreground" />
                    <input
                        type="text"
                        name="search"
                        placeholder="Search by campaign name or description..."
                        className="w-full bg-card border border-input rounded-md pl-10 pr-4 py-1.5 text-xs font-medium placeholder:text-muted-foreground text-foreground outline-none focus:ring-1 focus:ring-ring transition-colors"
                        defaultValue={search}
                        id="campaign-search-input"
                    />
                </div>

                <div className="relative md:w-52">
                    <select
                        name="status"
                        defaultValue={status}
                        className="w-full bg-card border border-input rounded-md px-3 py-1.5 text-xs font-medium text-foreground outline-none appearance-none focus:ring-1 focus:ring-ring transition-colors cursor-pointer"
                        id="campaign-status-select"
                        aria-label="Filter campaigns by status"
                    >
                        <option value="">All Campaigns</option>
                        <option value="active">Active Only</option>
                        <option value="paused">Paused Only</option>
                        <option value="draft">Drafts Only</option>
                    </select>
                    <ChevronDown className="absolute right-3 top-2.5 h-4 w-4 text-muted-foreground pointer-events-none" />
                </div>
                <button className="h-9 border border-input rounded-md px-5 text-xs font-medium text-foreground hover:bg-accent hover:text-accent-foreground transition-colors">
                    Search
                </button>
            </form>

            {unauthorized ? (
                <div className="rounded-[4px] border border-dashed border-border bg-[var(--glass-fill)] text-center py-16 ">
                    <h2 className="text-sm font-semibold text-foreground uppercase tracking-wider">Sign In Required</h2>
                </div>
            ) : campaigns.length === 0 ? (
                <div className="rounded-[4px] border border-dashed border-border bg-[var(--glass-fill)] text-center py-16  flex flex-col items-center justify-center">
                    <Megaphone className="w-10 h-10 text-primary mb-4 stroke-[1.5]" />
                    <h2 className="text-[15px] font-semibold text-foreground">No Campaigns Found</h2>
                    <p className="text-xs text-muted-foreground mt-1 max-w-sm font-sans leading-relaxed">
                        No sequences match your search criteria. Create an outreach campaign to start queueing contacts.
                    </p>
                    {!search.trim() && !status.trim() && (
                        <Link href="/campaigns/new" data-write className="mt-6 inline-flex h-8 items-center border border-border px-4 text-[11px] font-medium text-foreground hover:bg-accent transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/60">Create your first campaign</Link>
                    )}
                </div>
            ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
                    {campaigns.map((campaign, index) => {
                        const isActive = campaign.status === "active";
                        const leadCount = campaign._count?.leadList || campaign.targetCount || 0;
                        const completedCount = campaign.processedCount;
                        const completionRate = leadCount > 0 ? Math.min(100, Math.round((completedCount / leadCount) * 100)) : 0;

                        return (
                            <div
                                key={campaign.id}
                                className="relative flex flex-col justify-between p-6 rounded-lg border bg-card text-card-foreground shadow-sm hover:border-primary/50 transition-all duration-200 group min-h-56"
                            >
                                <div>
                                    <div className="flex justify-between items-center gap-2 mb-4">
                                        <span className="text-[10px] font-mono text-muted-foreground tracking-wider select-none uppercase">
                                            Campaign {String(index + 1).padStart(2, "0")}
                                        </span>
                                        <span className={cn(
                                            "text-xs px-2 py-0.5 rounded-full font-medium border uppercase tracking-wider",
                                            isActive
                                                ? "bg-success/10 text-success border-success/20"
                                                : "bg-muted text-muted-foreground border-border"
                                        )}>
                                            {campaign.status}
                                        </span>
                                    </div>

                                    <div className="space-y-1.5">
                                        <h2 className="text-base font-bold text-foreground group-hover:text-primary transition-colors truncate">
                                            {campaign.name}
                                        </h2>
                                        <p className="text-xs text-muted-foreground font-sans line-clamp-2 leading-relaxed min-h-[36px]">
                                            {campaign.description || "No description configured."}
                                        </p>
                                    </div>
                                </div>

                                <div className="mt-6 pt-4 border-t border-border space-y-4">
                                    <div className="grid grid-cols-2 gap-4">
                                        <div className="space-y-0.5">
                                            <span className="text-[10px] uppercase tracking-wider text-muted-foreground font-semibold">Target Size</span>
                                            <div className="text-base font-bold text-foreground">{leadCount}</div>
                                        </div>
                                        <div className="space-y-0.5">
                                            <span className="text-[10px] uppercase tracking-wider text-muted-foreground font-semibold">Processed</span>
                                            <div className="text-base font-bold text-foreground">{completedCount}</div>
                                        </div>
                                    </div>

                                    <div className="space-y-1.5">
                                        <div className="flex justify-between text-[10px] text-muted-foreground font-semibold uppercase tracking-wider">
                                            <span>Pipeline Completion</span>
                                            <span className="text-primary">{completionRate}%</span>
                                        </div>
                                        <div className="w-full bg-muted rounded-full h-1.5 overflow-hidden">
                                            <div className="h-full bg-primary rounded-full transition-all duration-500" style={{ width: `${completionRate}%` }} />
                                        </div>
                                    </div>

                                    <Link href={`/campaigns/${campaign.id}`}>
                                        <button className="w-full h-9 flex items-center justify-center text-xs font-semibold rounded-md border border-input text-foreground hover:bg-accent hover:text-accent-foreground transition-colors">
                                            View / Edit Campaign
                                        </button>
                                    </Link>
                                </div>
                            </div>
                        );
                    })}
                </div>
            )}
        </div>
    );
}
