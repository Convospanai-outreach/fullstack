// The website a visitor entered on the marketing homepage, kept until setup offers to read it. In localStorage because
// signup can finish in another tab, from the verification email. It only prefills a field, so storage being off is fine.
// It must not reach someone else's account in the same browser: a signup without a website clears it, saving setup's
// website step clears it, and it is ignored after a day.
const KEY = "cmf.signupWebsite";
const MAX_AGE_MS = 24 * 60 * 60 * 1000;

export function rememberSignupWebsite(website: string) {
    const url = website.trim().slice(0, 253);
    if (!url) return forgetSignupWebsite();
    try { localStorage.setItem(KEY, JSON.stringify({ url, at: Date.now() })); } catch { /* storage unavailable */ }
}

export function forgetSignupWebsite() {
    try { localStorage.removeItem(KEY); } catch { /* storage unavailable */ }
}

export function signupWebsite(): string {
    try {
        const saved = JSON.parse(localStorage.getItem(KEY) ?? "null") as { url?: unknown; at?: unknown } | null;
        if (typeof saved?.url !== "string" || typeof saved.at !== "number" || Date.now() - saved.at > MAX_AGE_MS) return "";
        return saved.url;
    } catch {
        return "";
    }
}
