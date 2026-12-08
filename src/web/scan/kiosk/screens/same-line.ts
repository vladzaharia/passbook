/** The unstaffed text is a note only when it says more than the title does. */
export const sameLine = (a: string | undefined, b: string): boolean =>
	!a ||
	a.replace(/[.!\s]+$/, "").toLowerCase() ===
		b.replace(/[.!\s]+$/, "").toLowerCase();
