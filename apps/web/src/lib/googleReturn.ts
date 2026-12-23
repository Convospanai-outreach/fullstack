import type { WebsiteScanState } from "@/components/setup/WebsiteScanStep";
import { goTo } from "./goTo";

// Signing in at Google replaces this page, so the scan waits in this browser tab. Only the scan step is
// kept, never the whole setup form: other steps hold mailbox passwords and API keys.
const KEY = "setup-google-terms";
// As long as Google's access lasts. Older drafts are from a sign-in that was given up on.
const KEEP_MS = 15 * 60 * 1000;

type Saved = { state: string; at: number; step15: WebsiteScanState };
/** `code` is null when the user cancelled at Google, or came back with the Back button. */
export type GoogleReturn = { step15: WebsiteScanState; code: string | null };

export function leaveForGoogle(authUrl: string, step15: WebsiteScanState) {
  const state = crypto.randomUUID();
  sessionStorage.setItem(KEY, JSON.stringify({ state, at: Date.now(), step15 } satisfies Saved));
  goTo(`${authUrl}&state=${state}`);
}

/** Takes the saved scan and Google's answer, once. Google's answer counts only for a sign-in this tab started. */
export function takeGoogleReturn(): GoogleReturn | null {
  let saved: Saved | null = null;
  try {
    saved = JSON.parse(sessionStorage.getItem(KEY) ?? "null");
    sessionStorage.removeItem(KEY);
  } catch {
    // Storage is blocked or its content is broken: there is nothing to restore.
  }
  if (!saved || Date.now() - saved.at > KEEP_MS) return null;
  const params = new URLSearchParams(window.location.search);
  const code = params.get("state") === saved.state ? params.get("code") : null;
  // Google's one-time code must not stay in the address or the browser history.
  if (params.has("state")) window.history.replaceState(window.history.state, "", window.location.pathname);
  return { step15: saved.step15, code };
}
