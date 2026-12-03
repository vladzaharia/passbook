/** Fills `{name}` markers. A missing value stays as its marker so a gap is visible in tests. */
export function scanLine(text: string, values: Record<string, string | number> = {}): string {
  return text.replace(/\{(\w+)\}/g, (marker, key: string) =>
    key in values ? String(values[key]) : marker,
  );
}
