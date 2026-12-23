import { getBrowserApiUrl } from "@/lib/api/browserBase";

export interface ROIFunnel {
    totalLeads: number;
    totalSent: number;
    opportunities: number;
    wins: number;
    conversionRate: number;
}

export interface ROIFinancials {
    spend: number;
    revenue: number;
    roi: number;
    profit: number;
}

/** `from` and `to` are India-time dates (YYYY-MM-DD), both included. */
export interface ROIPeriod {
    from: string;
    to: string;
    dealValue: number;
    /** null when some of the period's AI usage records have been deleted. */
    aiCost: number | null;
}

export interface ROIResponse {
    funnel: ROIFunnel;
    financials: ROIFinancials;
    campaigns: Array<{ id: string; name: string; sent: number; openRate: number; replyRate: number; status: string }>;
    history: Array<{ date: string; revenue: number; spend: number }>;
    comparison: { current: ROIPeriod; previous: ROIPeriod };
    undatedWins: number;
    /** India-time date of the oldest AI usage record. Older ones are deleted. */
    aiCostSince: string | null;
}

export const ROIService = {
    getSummary: async (): Promise<ROIResponse> => {
        const res = await fetch(getBrowserApiUrl("/analytics/roi"));
        if (!res.ok) {
            const data = await res.json().catch(() => ({}));
            throw new Error(data.error || "Failed to load ROI metrics");
        }
        return res.json();
    }
};
