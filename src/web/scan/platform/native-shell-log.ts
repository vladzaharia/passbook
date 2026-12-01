/** A stable code and nothing else: shell messages can carry tokens or links, so none is ever logged. */
export function logNativeCode(code: string) {
  // biome-ignore lint/suspicious/noConsole: the scanner has no client log; this is the one stable code
  console.error(code);
}
