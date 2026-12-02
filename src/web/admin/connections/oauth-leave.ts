/** The vendor's sign-in leaves the app; the callback returns to the connection with `?oauth=`. */
export const leaveFor = (url: string) => window.location.assign(url);
