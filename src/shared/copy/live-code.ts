export const LIVE_CODE_COPY = {
  name: 'LiveCode',
  detail: "Changes on its own. Screenshots won't scan.",
  /** Barcode alt text is the human number only, never the word LiveCode. */
  altText: (humanNumber: string): string => humanNumber,
  docs: 'LiveCode (`rolling`)',
  equation: 'LiveCode + PIN = High',
} as const;
