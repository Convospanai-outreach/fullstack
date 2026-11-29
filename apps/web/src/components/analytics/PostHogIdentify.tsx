"use client";

import { useEffect } from "react";
import { useSession } from "next-auth/react";
import { usePathname } from "next/navigation";
import { readChoice } from "./ConsentBanner";

type PostHogLike = {
  __loaded?: boolean;
  get_distinct_id?: () => string;
  get_property?: (name: string) => unknown;
  identify?: (distinctId: string) => void;
  reset?: () => void;
};

// Links this browser's PostHog events to the signed-in user, using the same User id the API
// sends server-side events under. Only the id is sent, never the email or other person
// properties, and only after the visitor accepted analytics cookies.
export function identifyForAnalytics(posthog: PostHogLike | undefined, userId: string | undefined, consented: boolean, signedOut = false) {
  // After sign-out, stop attributing this browser's events to the previous user.
  if (signedOut) {
    if (posthog?.__loaded && posthog.get_property?.("$user_state") === "identified") posthog.reset?.();
    return;
  }
  if (!posthog || !userId || !consented) return;
  // Before posthog-js loads, `posthog` is a stub that queues calls and replays them after init.
  const current = posthog.__loaded ? posthog.get_distinct_id?.() : undefined;
  if (current === userId) return;
  if (current && posthog.get_property?.("$user_state") === "identified") posthog.reset?.();
  posthog.identify?.(userId);
}

export function PostHogIdentify() {
  const { data: session, status } = useSession();
  const pathname = usePathname();
  const userId = (session?.user as { id?: string } | undefined)?.id;

  // Re-checked on navigation so accepting the cookie banner links the visitor on the next page.
  useEffect(() => {
    identifyForAnalytics((window as unknown as { posthog?: PostHogLike }).posthog, userId, readChoice() === "granted", status === "unauthenticated");
  }, [userId, status, pathname]);

  return null;
}
