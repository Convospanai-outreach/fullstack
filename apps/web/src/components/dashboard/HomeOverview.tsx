"use client";

import Link from "next/link";
import useSWR from "swr";
import type { HiddenFeatureKey } from "@/lib/productFlags";
import { FeatureLockChip, useFeatureLocks } from "@/components/dashboard/SectionTabs";

type ChannelKey = "email" | "linkedin" | "whatsapp" | "call";

interface Overview {
  channels: { channel: ChannelKey; sent: number; replies: number | null }[];
}

// Every channel is always shown. One whose feature is off stays visible, greyed, with how to turn it on.
const CHANNELS: Record<ChannelKey, { label: string; feature?: HiddenFeatureKey; href: string; empty: string; start: { label: string; href: string } }> = {
  email: { label: "Email", href: "/campaigns", empty: "Nothing sent yet.", start: { label: "Start a sequence", href: "/campaigns/new" } },
  linkedin: { label: "LinkedIn (logged by hand)", feature: "linkedin-runner", href: "/linkedin-runner", empty: "Nothing logged yet.", start: { label: "Open LinkedIn outreach", href: "/linkedin-runner" } },
  whatsapp: { label: "WhatsApp", feature: "whatsapp", href: "/whatsapp", empty: "Nothing sent yet.", start: { label: "Open WhatsApp", href: "/whatsapp" } },
  call: { label: "Logged calls", feature: "caller", href: "/caller", empty: "No calls logged yet.", start: { label: "Log a call on a lead", href: "/leads" } },
};

const fetcher = async (url: string) => {
  const res = await fetch(url, { cache: "no-store" });
  if (!res.ok) throw new Error(`overview ${res.status}`);
  return res.json();
};

const action = "font-medium text-primary hover:underline";

// Home: what each outreach channel did this week, one card per channel.
// Renders nothing if the API is unavailable, so an outage never reads as an empty account.
export function HomeOverview() {
  const { data, error } = useSWR<Overview>("/api/dashboard/overview", fetcher);
  const lockFor = useFeatureLocks();
  // No workspace yet (empty list) or an outage: show nothing rather than an empty grid.
  if (error || !data?.channels?.length) return null;

  return (
    <section aria-labelledby="home-channels-heading" className="mb-4">
      <h2 id="home-channels-heading" className="mb-2.5 text-sm font-medium text-foreground">Outreach by channel, last 7 days</h2>
      <ul className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
        {data.channels.map((c) => {
          const meta = CHANNELS[c.channel];
          const lock = lockFor(meta.feature);
          return (
            // Greyed by the label and chip only: dimming the whole card would drop the hint below readable contrast.
            <li key={c.channel} className="glass flex flex-col px-4 py-3.5">
              <div className="flex items-center justify-between gap-2">
                <Link href={meta.href} className={`text-sm font-medium hover:text-primary ${lock ? "text-muted-foreground" : "text-foreground"}`}>{meta.label}</Link>
                {lock && <FeatureLockChip lock={lock} />}
              </div>
              {lock && c.sent === 0 ? (
                <>
                  <p className="mt-2 flex-1 text-[13px] text-muted-foreground">{lock.hint}</p>
                  {/* Switched off for every workspace: there is nothing the user can turn on. */}
                  {lock.label !== "Unavailable" && (
                    <Link href={`/settings/features?feature=${meta.feature}`} className={`mt-2 text-[13px] ${action}`}>
                      {lock.label === "Off" ? "Turn on" : "Set up"}
                    </Link>
                  )}
                </>
              ) : c.sent === 0 ? (
                <>
                  <p className="mt-2 flex-1 text-[13px] text-muted-foreground">{meta.empty}</p>
                  <Link href={meta.start.href} className={`mt-2 text-[13px] ${action}`}>{meta.start.label}</Link>
                </>
              ) : (
                <dl className="mt-2 grid grid-cols-3 gap-2 tabular-nums">
                  <div>
                    <dt className="text-[11px] text-muted-foreground">Sent or logged</dt>
                    <dd className="font-display text-xl font-medium text-foreground">{c.sent}</dd>
                  </div>
                  <div>
                    <dt className="text-[11px] text-muted-foreground">{c.channel === "call" ? "Conversations" : "Replies"}</dt>
                    <dd className="font-display text-xl font-medium text-foreground">
                      {c.replies ?? <span className="text-[12px] font-normal text-muted-foreground">Not tracked yet</span>}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-[11px] text-muted-foreground">Reply rate</dt>
                    <dd className="font-display text-xl font-medium text-foreground">{c.replies === null ? "" : `${Math.round((c.replies / c.sent) * 100)}%`}</dd>
                  </div>
                </dl>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
