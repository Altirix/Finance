/** Leaves the app for another site. In a file of its own, so that tests can stand in for it. */
export const goTo = (url: string): void => window.location.assign(url);
