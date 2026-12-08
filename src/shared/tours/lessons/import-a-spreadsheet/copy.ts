import { IMPORT_COPY } from '../../../copy/imports.ts';

const C = IMPORT_COPY;

/** Words of the import-a-spreadsheet lesson; the control names come from the import screens' own copy. */
export const COPY = {
  /** Most rows the lesson's file may hold: Discard removes only the passes it marks, one slot each. */
  rowLimit: 6,
  title: 'Import a spreadsheet',
  area: 'Passes',
  start: {
    chapter: 'Choose the file',
    result: 'A file ready to import.',
    openTitle: 'Open Import',
    openBody: 'Press Import on Passes.',
    templateTitle: 'Pick a template',
    templateBody: `${C.template} sets what each row makes. Choose the one the lesson made.`,
    sourceTitle: 'Add the file',
    sourceBody: `${C.sample} gives a file that fits. Or ${C.source.file}, ${C.fileTab}: add one, then press ${C.start}.`,
    sourceHint:
      'The import is Test only. Switch the Console to Test first. Use a file of up to 6 rows.',
  },
  check: {
    chapter: 'Match and check',
    result: 'Rows matched and checked.',
    rowsTitle: 'Check the rows',
    rowsBody: `Columns match automatically; fix any that is off. Press ${C.match.checkRows(3)}.`,
  },
  issue: {
    chapter: 'Issue the passes',
    result: 'Test passes, issued.',
    issueTitle: 'Issue them',
    issueBody: `Press ${C.start}, then ${C.issue.run(3)}.`,
  },
  undo: {
    chapter: 'Undo it',
    result: 'The import undone.',
    undoTitle: 'Undo the import',
    undoBody: `The tally says what was made; ${C.results.viewPasses} lists it. Press ${C.undo.button}, then ${C.undo.confirm}. It stays possible for 24 hours.`,
    undoHint: 'Passes that were edited or scanned since stay.',
  },
} as const;
