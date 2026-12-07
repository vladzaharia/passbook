/** The surface words of the PassBook lockup (PassBook | CONSOLE). Set in capitals by CSS. */
export const SURFACE_WORDS = {
  console: 'Console',
  workbench: 'Workbench',
  developers: 'Developers',
  status: 'Status',
  scanner: 'Scanner',
} as const;

/** The word a sign-in leads to, by the operator space of the page that asked for it. */
export const SURFACE_WORD_OF_SPACE = {
  admin: SURFACE_WORDS.console,
  workbench: SURFACE_WORDS.workbench,
  developers: SURFACE_WORDS.developers,
} as const;
