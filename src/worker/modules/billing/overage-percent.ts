/** The cap is reached when extras equal it; a zero cap pauses at the first extra. */
export const capReached = (extrasMinor: number, capMinor: number | null): boolean =>
  capMinor !== null && extrasMinor >= capMinor && (capMinor > 0 || extrasMinor > 0);

export const percentOf = (extrasMinor: number, capMinor: number | null): number =>
  capMinor === null
    ? 0
    : capMinor > 0
      ? Math.floor((extrasMinor * 100) / capMinor)
      : extrasMinor > 0
        ? 100
        : 0;
