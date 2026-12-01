// The website a visitor entered on the marketing homepage, kept until setup offers to read it. In localStorage because
// signup can finish in another tab, from the verification email. It only prefills a field, so storage being off is fine.
const KEY = "cmf.signupWebsite";

export function rememberSignupWebsite(website: string) {
    const value = website.trim().slice(0, 253);
    if (!value) return;
    try { localStorage.setItem(KEY, value); } catch { /* storage unavailable */ }
}

export function signupWebsite(): string {
    try { return localStorage.getItem(KEY) ?? ""; } catch { return ""; }
}
