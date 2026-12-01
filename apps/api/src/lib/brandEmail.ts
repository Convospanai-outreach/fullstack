import { appUrl } from "@/lib/appUrl";

// The CraftMyFunnel logo at the top of our own emails (verification, digest). Not used in team outreach.
export function emailLogoHtml(): string {
    return `<p style="margin:0 0 16px"><img src="${appUrl("/images/brand/logo-mark-cream.png")}" width="40" height="40" alt="CraftMyFunnel" style="display:block;border:0;border-radius:8px"></p>`;
}
