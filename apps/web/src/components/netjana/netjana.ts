import { getBrowserApiUrl } from "@/lib/api/browserBase";

export type Criteria = { industry: string; role: string; location: string };

export type Preview = {
    total: number;
    fetched: number;
    ready: number;
    needsReview: number;
    missingEmail: number;
    missingPhone: number;
    sample: Array<{
        id: string;
        full_name: string;
        email: string | null;
        company: string | null;
        group: string | null;
        industry: string | null;
        department: string | null;
        location: string | null;
        review_status: string;
        custom?: Record<string, string> | null;
    }>;
};

export type Options =
    | { connected: false }
    | {
        connected: true;
        icps: Array<{ id: string; name: string; search: Criteria }>;
        campaigns: Array<{ id: string; name: string; icpId: string | null }>;
        missingEmail: number;
    };

export const netjanaOptions = async (): Promise<Options> => {
    const res = await fetch(getBrowserApiUrl("/netjana/leads"));
    if (!res.ok) throw new Error("Could not reach the NetJana settings");
    return res.json();
};

export async function netjanaSearch<T>(body: Record<string, unknown>): Promise<T> {
    const res = await fetch(getBrowserApiUrl("/netjana/leads"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
    });
    const data = await res.json().catch(() => null);
    if (!res.ok) throw new Error(data?.error || "NetJana search failed");
    return data as T;
}

export type EmailsFound = {
    found: number;
    notFound: number;
    alreadyHeld: number;
    doNotContact: number;
    failed: number;
    outOfCredits: boolean;
    creditsUsed: number;
    remaining: number;
};

export async function netjanaFindEmails(): Promise<EmailsFound> {
    const res = await fetch(getBrowserApiUrl("/netjana/find-emails"), { method: "POST" });
    const data = await res.json().catch(() => null);
    if (!res.ok) throw new Error(data?.error || "Email search failed");
    return data;
}
