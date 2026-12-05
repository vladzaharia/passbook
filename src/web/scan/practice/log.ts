/** A stable code and plain counts, never a row's content: the scanner has no client log, like `logNativeCode`. */
export function logPracticeCode(
  code: string,
  fields?: Record<string, string | number | undefined>,
) {
  // biome-ignore lint/suspicious/noConsole: the scanner has no client log; this is the one stable code
  console.error(code, fields);
}
