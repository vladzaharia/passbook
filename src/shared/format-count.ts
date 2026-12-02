// A count a person reads, in the app's one locale. Kept apart from web/lib/format.ts so a page
// that needs only counts (the marketing pricing page) does not pull in the date formatters.
const COUNT = new Intl.NumberFormat('en-US');

/** 1,234. */
export const formatCount = (n: number): string => COUNT.format(n);
