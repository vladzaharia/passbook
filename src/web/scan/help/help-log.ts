/** A 404 (gone) or a dropped connection (status 0) is expected here; the next read decides. */
export function isExpectedHelpError(error: unknown, ...also: number[]): boolean {
  const status = (error as { status?: number } | null)?.status;
  return status === 0 || status === 404 || (status !== undefined && also.includes(status));
}

/** Logs a help read failure that is neither a 404 nor a network error, with a stable code. */
export function logHelpError(code: string, error: unknown): void {
  const status = (error as { status?: number } | null)?.status;
  // biome-ignore lint/suspicious/noConsole: the scanner has no client log; this is the one stable code
  console.error(code, { status: status ?? null });
}
