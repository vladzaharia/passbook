/** Server minus device time, from the `Date` header of the newest scan API answer. */
let offsetMs = 0;

/** A cached answer carries the `Date` of when it was stored, not of the server now. */
const fromCache = (headers: Headers): boolean =>
  Number(headers.get('age')) > 0 || /\bhit\b/i.test(headers.get('x-cache') ?? '');

/** Remembers the offset from a response; a missing, bad or cached header leaves it as it was. */
export function noteServerDate(res: Pick<Response, 'headers'>, deviceNow = Date.now()): void {
  if (fromCache(res.headers)) return;
  const at = Date.parse(res.headers.get('date') ?? '');
  if (!Number.isNaN(at)) offsetMs = at - deviceNow;
}

/** The server's clock, for a deadline the server set. */
export const serverNow = (): number => Date.now() + offsetMs;

/** Test only. */
export const resetServerClock = (): void => {
  offsetMs = 0;
};
