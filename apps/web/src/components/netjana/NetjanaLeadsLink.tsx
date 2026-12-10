"use client";

import Link from "next/link";
import useSWR from "swr";
import { netjanaOptions } from "./netjana";

/** Only workspaces connected to NetJana see this. */
export function NetjanaLeadsLink() {
    const { data } = useSWR("netjana-options", netjanaOptions);
    if (!data?.connected) return null;
    return (
        <Link
            href="/leads/netjana"
            id="netjana-leads-btn"
            className="h-9 border border-input rounded-md px-4 text-xs font-medium text-foreground hover:bg-accent hover:text-accent-foreground transition-colors flex items-center gap-2"
        >
            Find in NetJana
        </Link>
    );
}
