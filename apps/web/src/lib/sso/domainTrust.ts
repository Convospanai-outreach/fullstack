// Whether a team's claim to an email domain is trusted. Off: nothing yet proves a team owns a domain,
// and both Workspace auto-join and single sign-on hand accounts to whichever team claims one.
// Turn on together with proof of ownership.
export function domainTrustEnabled(): boolean {
    return false;
}
