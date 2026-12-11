"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { SETTINGS_GROUPS, matchesPath } from "@/lib/navSections";
import { FeatureLockChip, useFeatureLocks } from "@/components/dashboard/SectionTabs";

// The one Settings layout: a left sub-nav with six sections. Used by settings/layout.tsx
// and by the pages that belong to Settings but live outside /settings (governance, billing,
// profile), so every settings page renders under the same nav.
export function SettingsFrame({ children }: { children: React.ReactNode }) {
    const pathname = usePathname() ?? "";
    const lockFor = useFeatureLocks();
    // Every link shows; one tied to a feature that's off is greyed out with the reason.
    const groups = SETTINGS_GROUPS;
    // The most specific link wins, so /governance/access highlights Access control, not Trust overview.
    const activeHref = groups.flatMap((group) => group.links)
        .filter((link) => matchesPath(link.href, pathname))
        .sort((a, b) => b.href.length - a.href.length)[0]?.href;

    return (
        <div className="flex flex-col gap-6 md:flex-row">
            <nav aria-label="Settings" className="md:w-52 md:shrink-0 space-y-5">
                {groups.map((group) => (
                    <div key={group.label}>
                        <p className="px-2 pb-1 text-[10px] font-medium uppercase tracking-wide text-muted-foreground">{group.label}</p>
                        <div className="space-y-0.5">
                            {group.links.map((link) => {
                                const active = link.href === activeHref;
                                const lock = lockFor(link.feature);
                                return (
                                    <Link
                                        key={link.href}
                                        href={link.href}
                                        title={lock?.hint}
                                        aria-current={active ? "page" : undefined}
                                        className={`flex items-center rounded-md px-2 py-1.5 text-[13px] transition-colors ${
                                            active
                                                ? "bg-primary/10 text-primary"
                                                : lock
                                                    ? "text-muted-foreground/60 hover:bg-accent hover:text-muted-foreground"
                                                    : "text-muted-foreground hover:bg-accent hover:text-foreground"
                                        }`}
                                    >
                                        {link.label}
                                        {lock && <FeatureLockChip lock={lock} />}
                                    </Link>
                                );
                            })}
                        </div>
                    </div>
                ))}
            </nav>
            <div className="min-w-0 flex-1">{children}</div>
        </div>
    );
}
