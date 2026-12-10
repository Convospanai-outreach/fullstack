"use client";

import useSWR from "swr";
import { netjanaOptions, netjanaSearch, type Preview } from "./netjana";

/** During campaign setup: how many people NetJana already holds for the chosen ICP. Shows nothing when not connected. */
export function useNetjanaMatches(icpId: string) {
    const { data: options } = useSWR("netjana-options", netjanaOptions);
    const search = options?.connected ? options.icps.find((i) => i.id === icpId)?.search : undefined;
    const wanted = search && (search.industry || search.role || search.location);
    return useSWR(wanted ? ["netjana-matches", icpId] : null, () => netjanaSearch<Preview>(search!));
}

/** Whether to go on to "Find in NetJana" after creating: there are matches, or the count is still on its way. */
export function goToNetjana({ data, isLoading }: { data?: { total: number } | undefined; isLoading: boolean }) {
    return data ? data.total > 0 : isLoading;
}

export function NetjanaIcpHint({ matches }: { matches: ReturnType<typeof useNetjanaMatches> }) {
    const { data, error, isLoading } = matches;
    if (isLoading) return <p className="mt-2 text-xs text-muted-foreground">Asking NetJana who matches this ICP…</p>;
    if (error) return <p className="mt-2 text-xs text-muted-foreground">NetJana did not answer. You can still create the campaign.</p>;
    if (!data) return null;
    return (
        <p role="status" className="mt-2 rounded-lg border border-primary/30 bg-primary/5 px-4 py-2.5 text-sm">
            {data.total > 0
                ? <>NetJana holds <strong>{data.total}</strong> matching people: {data.ready} ready to add, {data.needsReview} to review. After you create the campaign you can check and add them.</>
                : <>NetJana has no one matching this ICP yet. You can widen the search after creating the campaign.</>}
        </p>
    );
}
