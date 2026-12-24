"use client";

import { useEffect, useState } from "react";
import { Loader2, Search } from "lucide-react";

type Term = { term: string; clicks: number; impressions: number };
type Connection = { sites: string[]; sealed: string };

const buttonClass = "inline-flex items-center gap-2 rounded-lg border border-foreground/10 bg-card px-4 py-2.5 text-sm font-semibold text-foreground outline-none transition hover:bg-foreground/5 focus-visible:ring-2 focus-visible:ring-primary/40 disabled:opacity-50";

const siteName = (site: string) => site.replace(/^sc-domain:/, "");

function fullHost(address: string) {
  const bare = siteName(address.trim());
  try {
    return new URL(/^https?:\/\//i.test(bare) ? bare : `https://${bare}`).hostname;
  } catch {
    return "";
  }
}

/** "https://www.acme.com/pricing", "acme.com" and "sc-domain:acme.com" are all "acme.com". */
const hostOf = (address: string) => fullHost(address).replace(/^www\./, "");

/**
 * The account's entries for the scanned website: its own domain entry (it has every version), else its own
 * addresses. Failing both, the domain entry of the closest parent.
 */
function sameWebsite(sites: string[], website: string) {
  const host = hostOf(website);
  const own = sites.filter((s) => hostOf(s) === host);
  const domain = own.find((s) => s.startsWith("sc-domain:"));
  if (domain) return [domain];
  if (own.length) return own;
  // A parent keeps its "www.": the entry for www.acme.com says nothing about blog.acme.com.
  const parents = sites.filter((s) => s.startsWith("sc-domain:") && host.endsWith(`.${fullHost(s)}`));
  return parents.sort((a, b) => fullHost(b).length - fullHost(a).length).slice(0, 1);
}

/**
 * Lets the user pick keywords from what people really typed into Google before their website came up.
 * `takeCode` hands over Google's one-time code after signing in there, and only once.
 */
export default function GoogleSearchTerms(props: {
  apiBase: string;
  /** The address that was scanned. Only its search terms are offered, not the account's other websites. */
  website: string;
  maxKeywords: number;
  takeCode: () => string | null;
  onLeave: (authUrl: string) => void;
  onAdd: (terms: string[]) => void;
}) {
  const { apiBase, website, maxKeywords, takeCode, onLeave, onAdd } = props;
  const url = `${apiBase}/setup/google-terms`;
  const [authUrl, setAuthUrl] = useState<string | null>(null);
  const [connection, setConnection] = useState<Connection | null>(null);
  const [site, setSite] = useState("");
  const [terms, setTerms] = useState<Term[]>([]);
  const [ticked, setTicked] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  async function ask<T>(body: unknown, onAnswer: (answer: T) => void | Promise<void>) {
    setBusy(true);
    setMessage(null);
    try {
      const res = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data?.error || "Google sign-in did not work. Try again.");
      await onAnswer(data);
    } catch (e) {
      setMessage(e instanceof Error ? e.message : "Google sign-in did not work. Try again.");
    } finally {
      setBusy(false);
    }
  }

  function readTerms(chosen: string, sealed: string) {
    setSite(chosen);
    setTerms([]);
    setTicked([]);
    if (!chosen) return;
    return ask<{ terms: Term[] }>({ sealed, site: chosen }, (found) => {
      setTerms(found.terms);
      if (found.terms.length === 0) setMessage("Google has no search terms to show for this website yet. New or quiet websites often have none. Type your keywords above.");
    });
  }

  useEffect(() => {
    fetch(url)
      .then((res) => res.json())
      .then((data) => setAuthUrl(data?.authUrl ?? null))
      .catch(() => setAuthUrl(null)); // typing keywords always works, so there is nothing to report
    const code = takeCode();
    if (!code) return;
    void ask<Connection>({ code }, async (found) => {
      const sites = sameWebsite(found.sites, website);
      setConnection({ ...found, sites });
      if (sites.length === 0) setMessage(`${hostOf(website)} is not in Google Search Console for this Google account. Add it there first, or use another account.`);
      if (sites.length === 1) await readTerms(sites[0]!, found.sealed);
    });
    // Runs once: Google's code works a single time.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (!authUrl && !busy && !message && !connection) return null;

  return (
    <div className="rounded-lg border border-foreground/10 p-4">
      {authUrl && (
        <button
          type="button"
          onClick={() => onLeave(authUrl)}
          disabled={busy}
          className={buttonClass}
        >
          <Search className="h-4 w-4" />
          {connection ? "Use another Google account" : "Use search terms from Google"}
        </button>
      )}
      {!connection && (
        <p className="mt-3 text-sm text-muted-foreground">
          See what people typed into Google when your website came up. Your website must be in Google Search Console. We only read these terms and do not save your Google access.
        </p>
      )}

      {connection && connection.sites.length > 1 && (
        <label className="mt-4 block text-sm text-foreground/80">
          Which version of your website?
          <select
            value={site}
            onChange={(e) => void readTerms(e.target.value, connection.sealed)}
            disabled={busy}
            className="mt-2 w-full rounded-lg border border-foreground/10 bg-background px-3 py-2.5 text-sm text-foreground outline-none focus:border-primary/70"
          >
            <option value="">Choose one</option>
            {connection.sites.map((item) => <option key={item} value={item}>{siteName(item)}</option>)}
          </select>
        </label>
      )}

      {/* Always on the page, so a screen reader announces the change when the terms arrive. */}
      <p role="status" className={busy ? "mt-3 flex items-center gap-2 text-sm text-muted-foreground" : "sr-only"}>
        {busy ? <><Loader2 className="h-4 w-4 animate-spin" /> Reading from Google.</> : terms.length > 0 && `${terms.length} search terms found.`}
      </p>
      {message && <p role="alert" className="mt-3 text-sm text-destructive">{message}</p>}

      {terms.length > 0 && (
        <fieldset className="mt-4">
          <legend className="text-sm text-foreground/80">Last 90 days on {siteName(site)}. Tick the ones your buyers would use.</legend>
          <ul className="mt-2 max-h-64 divide-y divide-foreground/10 overflow-y-auto rounded-lg border border-foreground/10">
            {terms.map(({ term, clicks, impressions }) => (
              <li key={term}>
                <label className="flex cursor-pointer items-start gap-3 px-3 py-2.5 text-sm text-foreground hover:bg-foreground/5">
                  <input
                    type="checkbox"
                    className="mt-1 shrink-0"
                    checked={ticked.includes(term)}
                    disabled={!ticked.includes(term) && ticked.length >= maxKeywords}
                    onChange={() => setTicked((now) => (now.includes(term) ? now.filter((t) => t !== term) : [...now, term]))}
                  />
                  <span className="min-w-0 break-words">
                    {term}
                    <span className="block text-xs text-muted-foreground">Shown {impressions} times, clicked {clicks}</span>
                  </span>
                </label>
              </li>
            ))}
          </ul>
          <button
            type="button"
            disabled={ticked.length === 0}
            onClick={() => { onAdd(ticked); setTicked([]); }}
            className={`mt-3 ${buttonClass}`}
          >
            Add {ticked.length} to keywords
          </button>
          <p className="mt-2 text-sm text-muted-foreground">You can keep {maxKeywords} keywords. The ones you add go first, and any past {maxKeywords} drop off the end.</p>
        </fieldset>
      )}
    </div>
  );
}
