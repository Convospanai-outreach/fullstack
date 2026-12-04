"use client";

import { useEffect, useState } from "react";

const STORAGE_KEY = "cmf_analytics_consent";
type Choice = "granted" | "denied";

// Separate from analytics: whether the app may keep a partner's referral link for up to 60 days.
// A cookie on the parent domain, because the app (where the link is used) reads it too.
const REFERRAL_CONSENT_COOKIE = "cmf_ref_consent";

function readReferralChoice(): Choice | null {
  const value = document.cookie.split("; ").find((c) => c.startsWith(`${REFERRAL_CONSENT_COOKIE}=`))?.split("=")[1];
  return value === "granted" || value === "denied" ? value : null;
}

function writeReferralChoice(choice: Choice) {
  const host = window.location.hostname;
  const domain = host.includes(".") && !/^[\d.]+$/.test(host) ? `; domain=${host.split(".").slice(-2).join(".")}` : "";
  const secure = window.location.protocol === "https:" ? "; secure" : "";
  document.cookie = `${REFERRAL_CONSENT_COOKIE}=${choice}; path=/; max-age=${365 * 24 * 60 * 60}; samesite=lax${domain}${secure}`;
}

function readChoice(): Choice | null {
  try {
    const value = window.localStorage.getItem(STORAGE_KEY);
    return value === "granted" || value === "denied" ? value : null;
  } catch {
    return null;
  }
}

function loadGoogleAnalytics(measurementId: string) {
  const win = window as any;
  if (typeof win.gtag === "function") return;
  win.dataLayer = win.dataLayer || [];
  win.gtag = function gtag() {
    // gtag.js requires the Arguments object, not an array.
    // eslint-disable-next-line prefer-rest-params
    win.dataLayer.push(arguments);
  };
  const script = document.createElement("script");
  script.async = true;
  script.src = `https://www.googletagmanager.com/gtag/js?id=${measurementId}`;
  script.setAttribute("data-cfasync", "false");
  document.head.appendChild(script);
  win.gtag("js", new Date());
  win.gtag("config", measurementId, { send_page_view: true });
}

function revokeGoogleAnalytics(measurementId: string) {
  const win = window as any;
  win[`ga-disable-${measurementId}`] = true;
  const host = window.location.hostname;
  const domains = [host, `.${host}`, `.${host.split(".").slice(-2).join(".")}`];
  for (const name of document.cookie.split("; ").map((c) => c.split("=")[0])) {
    if (name === "_ga" || name?.startsWith("_ga_") || name === "_gid") {
      for (const domain of domains) {
        document.cookie = `${name}=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/; domain=${domain}`;
      }
      document.cookie = `${name}=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/`;
    }
  }
}

type PostHogConfig = { key: string; host: string };

const postHogConfig = (key?: string, host?: string): PostHogConfig | undefined => (key && host ? { key, host } : undefined);

// The layout's PostHog snippet only defines window.posthog; calling init is what downloads posthog-js and contacts
// PostHog, so it runs only after Accept. Before init the stub has no methods, so the opt-in/out calls below are no-ops.
function startPostHog(config: PostHogConfig) {
  const posthog = (window as any).posthog;
  if (!posthog || typeof posthog.capture === "function") return;
  posthog.init(config.key, {
    api_host: config.host,
    defaults: "2026-05-30",
    person_profiles: "identified_only",
    opt_out_capturing_by_default: true,
  });
}

function applyChoice(choice: Choice, measurementId: string, postHogConfig?: PostHogConfig) {
  if (choice === "granted") {
    (window as any)[`ga-disable-${measurementId}`] = false;
    loadGoogleAnalytics(measurementId);
    if (postHogConfig) startPostHog(postHogConfig);
    (window as any).posthog?.opt_in_capturing?.();
  } else {
    revokeGoogleAnalytics(measurementId);
    (window as any).posthog?.opt_out_capturing?.();
  }
}

export function ConsentBanner({ measurementId, posthogKey, posthogHost }: { measurementId: string; posthogKey?: string | undefined; posthogHost?: string | undefined }) {
  const [choice, setChoice] = useState<Choice | null>(null);
  const [referralChoice, setReferralChoice] = useState<Choice | null>(null);
  const [open, setOpen] = useState(false);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    const stored = readChoice();
    setChoice(stored);
    setReferralChoice(readReferralChoice());
    setOpen(stored === null);
    setReady(true);
    if (stored) applyChoice(stored, measurementId, postHogConfig(posthogKey, posthogHost));
  }, [measurementId, posthogKey, posthogHost]);

  const decide = (next: Choice) => {
    try {
      window.localStorage.setItem(STORAGE_KEY, next);
    } catch {
      // Choice still applies for this page view when storage is blocked.
    }
    setChoice(next);
    setOpen(false);
    applyChoice(next, measurementId, postHogConfig(posthogKey, posthogHost));
  };

  const decideReferral = (next: Choice) => {
    writeReferralChoice(next);
    setReferralChoice(next);
  };

  if (!ready) return null;

  if (!open) {
    return (
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="fixed bottom-2 left-3 lg:left-[248px] z-[90] flex min-h-8 items-center rounded-md bg-background/80 px-3 py-1.5 text-xs text-foreground/80 underline hover:text-foreground focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary/30"
      >
        Cookie settings
      </button>
    );
  }

  return (
    <div
      role="dialog"
      aria-label="Cookie preferences"
      className="fixed inset-x-3 bottom-3 z-[100] mx-auto max-w-xl rounded-xl border border-border bg-background p-4 text-sm text-foreground shadow-2xl"
    >
      <p>
        We use analytics cookies to understand how the site is used. They stay off unless you accept.
        {choice ? ` Current choice: ${choice === "granted" ? "accepted" : "rejected"}.` : ""}{" "}
        <a href="/privacy" className="underline">Privacy policy</a>
      </p>
      <div className="mt-3 flex gap-2">
        <button
          type="button"
          onClick={() => decide("denied")}
          className="rounded-lg border border-border px-3 py-1.5 font-medium hover:bg-card focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary/30"
        >
          Reject
        </button>
        <button
          type="button"
          onClick={() => decide("granted")}
          className="rounded-lg bg-primary px-3 py-1.5 font-medium text-primary-foreground hover:bg-primary/80 focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary/30"
        >
          Accept
        </button>
      </div>
      <div className="mt-3 border-t border-border pt-3">
        <p className="text-xs">
          Partner referrals: if a partner&apos;s link brought you here, may we remember it for up to 60 days so they are
          credited if you sign up later?{" "}
          {referralChoice ? `Current choice: ${referralChoice === "granted" ? "yes" : "no"}.` : "Not asked yet; this is separate from analytics."}
        </p>
        <div className="mt-2 flex gap-2 text-xs">
          <button
            type="button"
            aria-pressed={referralChoice === "denied"}
            onClick={() => decideReferral("denied")}
            className="rounded-lg border border-border px-3 py-1 font-medium hover:bg-card focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary/30"
          >
            No
          </button>
          <button
            type="button"
            aria-pressed={referralChoice === "granted"}
            onClick={() => decideReferral("granted")}
            className="rounded-lg border border-border px-3 py-1 font-medium hover:bg-card focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary/30"
          >
            Yes, remember it
          </button>
        </div>
      </div>
    </div>
  );
}
