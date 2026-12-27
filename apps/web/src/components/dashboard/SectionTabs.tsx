"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import useSWR from "swr";
import { frameFetch } from "@/lib/api/frameFetch";
import type { HiddenFeatureKey } from "@/lib/productFlags";
import { isLinkActive, sectionForPath, visibleTabs, type PlatformSwitches } from "@/lib/navSections";
import { featureLock, type FeatureLock, type FeatureStatus } from "@/lib/featureLock";

const fetcher = (url: string) => frameFetch(url).then((res) => res.json());

/** Every menu reads the same address, so they share one request. */
export function useMenuStatus() {
    return useSWR<{ features: FeatureStatus[] } & PlatformSwitches>("/api/settings/hidden-features", fetcher).data;
}

function useFeatureStatuses(): FeatureStatus[] | undefined {
    return useMenuStatus()?.features;
}

/** HIDDEN_FEATURES keys that are both built and enabled for this workspace. */
export function useLiveFeatureKeys(): Set<HiddenFeatureKey> {
    const features = useFeatureStatuses();
    return new Set((features ?? []).filter((f) => f.built && f.enabled).map((f) => f.key));
}

/** Lock for a feature-tied link: null while statuses load, for links with no feature, and for live features. */
export function useFeatureLocks(): (feature: HiddenFeatureKey | undefined) => FeatureLock | null {
    const features = useFeatureStatuses();
    return (feature) => (feature ? featureLock(features?.find((f) => f.key === feature)) : null);
}

/** Greyed-out chip next to a link whose feature isn't on yet. */
export function FeatureLockChip({ lock }: { lock: FeatureLock }) {
    return (
        <span className="ml-1.5 whitespace-nowrap rounded-full border border-current/30 px-1.5 py-px text-[10px] leading-none">
            {lock.label}
        </span>
    );
}

// Rendered once by the dashboard shell above every page: the pages of the current
// sidebar section, as tabs. Sections with a single page show nothing. Pages whose
// feature is off stay listed, greyed out with the reason, so nothing vanishes.
export function SectionTabs() {
    const pathname = usePathname() ?? "";
    const lockFor = useFeatureLocks();
    const switches = useMenuStatus();
    const section = sectionForPath(pathname);
    if (!section || section.tabs.length < 2) return null;

    return (
        <nav aria-label={`${section.label} pages`} className="-mx-4 -mt-4 mb-6 flex gap-1 overflow-x-auto overflow-y-hidden border-b border-[#C2A36B]/30 px-4 [background:var(--sidebar-bg)] lg:-mx-12 lg:-mt-8 lg:px-12">
            {visibleTabs(section, switches).map((tab) => {
                const active = isLinkActive(tab, pathname);
                const lock = lockFor(tab.feature);
                return (
                    <Link
                        key={tab.href}
                        href={tab.href}
                        title={lock?.hint}
                        aria-current={active ? "page" : undefined}
                        className={`flex items-center whitespace-nowrap border-b-2 px-3 py-2.5 text-[13px] leading-[1.3] transition-colors ${
                            active
                                ? "border-[#C2A36B] text-sidebar-foreground"
                                : lock
                                    ? "border-transparent text-sidebar-muted/60 hover:text-sidebar-muted"
                                    : "border-transparent text-sidebar-muted hover:text-sidebar-foreground"
                        }`}
                    >
                        {tab.label}
                        {lock && <FeatureLockChip lock={lock} />}
                    </Link>
                );
            })}
        </nav>
    );
}
