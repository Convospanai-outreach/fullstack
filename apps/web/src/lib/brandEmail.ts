// The CraftMyFunnel logo at the top of our own emails (verification, invites, partner sign-in).
// Not used in team outreach. The image is in both the app's and the site's public folder.
export function emailLogoHtml(): string {
    const base = (process.env["NEXTAUTH_URL"] || "https://app.craftmyfunnel.live").replace(/\/$/, "");
    return `<p style="margin:0 0 16px"><img src="${base}/images/brand/logo-mark-cream.png" width="40" height="40" alt="CraftMyFunnel" style="display:block;border:0;border-radius:8px"></p>`;
}
