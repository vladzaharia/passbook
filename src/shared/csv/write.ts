export const BOM = String.fromCharCode(0xfeff);

/** A leading =, +, - or @ (after any spaces, tabs or line breaks) makes spreadsheets run the cell as a formula: prefix a quote. */
export function guardCell(v: string): string {
  return /^[ \t\r\n]*[=+\-@]|^[\t\r]/.test(v) ? `'${v}` : v;
}

/** One RFC 4180 row, no line break. Text cells are formula-guarded; numbers and null (empty) are not text. */
export function csvLine(cells: readonly (string | number | null)[]): string {
  return cells
    .map((v) => {
      if (v === null) return '';
      const safe = typeof v === 'string' ? guardCell(v) : String(v);
      return /[",\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
    })
    .join(',');
}

/** RFC 4180 CSV: quotes fields with delimiters, quotes or line breaks; CRLF rows. */
export function toCsv(header: readonly string[], rows: readonly (readonly string[])[]): string {
  return [header, ...rows].map(csvLine).join('\r\n');
}
