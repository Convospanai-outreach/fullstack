/** Leaves the app for another site. In its own file so tests can replace it. */
export const goTo = (url: string) => window.location.assign(url);
