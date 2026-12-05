/** Server minus device time, from the `Date` header of the newest scan API answer. */
let offsetMs = 0;

/** Remembers the offset from a response; a missing or bad header leaves it as it was. */
export function noteServerDate(res: Pick<Response, 'headers'>, deviceNow = Date.now()): void {
  const at = Date.parse(res.headers.get('date') ?? '');
  if (!Number.isNaN(at)) offsetMs = at - deviceNow;
}

/** The server's clock, for a deadline the server set. */
export const serverNow = (): number => Date.now() + offsetMs;

/** Test only. */
export const resetServerClock = (): void => {
  offsetMs = 0;
};
