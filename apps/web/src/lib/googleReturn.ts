import type { WebsiteScanState } from "@/components/setup/WebsiteScanStep";
import { goTo } from "./goTo";

// Signing in at Google replaces this page, so the scan waits in this browser tab. Only the scan step is
// kept, never the whole setup form: other steps hold mailbox passwords and API keys.
const KEY = "setup-google-terms";
// As long as Google's access lasts. Older drafts are from a sign-in that was given up on.
const KEEP_MS = 15 * 60 * 1000;

type Saved = { state: string; at: number; owner: string; step15: WebsiteScanState };
/**
 * `code` is null when the user cancelled at Google, or came back with the Back button. `owner` is who left:
 * use the rest only if the same person is still in the same workspace.
 */
export type GoogleReturn = { owner: string; step15: WebsiteScanState; code: string | null };

export function leaveForGoogle(authUrl: string, owner: string, step15: WebsiteScanState) {
  const state = crypto.randomUUID();
  sessionStorage.setItem(KEY, JSON.stringify({ state, at: Date.now(), owner, step15 } satisfies Saved));
  goTo(`${authUrl}&state=${state}`);
}

/** Takes the saved scan and Google's answer, once. Google's answer counts only for a sign-in this tab started. */
export function takeGoogleReturn(): GoogleReturn | null {
  const params = new URLSearchParams(window.location.search);
  // Google's one-time code must not stay in the address or the browser history, even when it is not used.
  if (params.has("state")) window.history.replaceState(window.history.state, "", window.location.pathname);
  let saved: Saved | null = null;
  try {
    saved = JSON.parse(sessionStorage.getItem(KEY) ?? "null");
    sessionStorage.removeItem(KEY);
  } catch {
    // Storage is blocked or its content is broken: there is nothing to restore.
  }
  if (!saved || Date.now() - saved.at > KEEP_MS) return null;
  const code = params.get("state") === saved.state ? params.get("code") : null;
  return { owner: saved.owner, step15: saved.step15, code };
}
