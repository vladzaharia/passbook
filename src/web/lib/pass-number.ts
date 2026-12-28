/** A short number is useful only when it identifies one pass in the current choices. */
export function passNumber(passId: string, choices: readonly { passId: string }[]): string {
  const suffix = passId.slice(-8);
  return choices.some((item) => item.passId !== passId && item.passId.endsWith(suffix))
    ? passId
    : suffix;
}
