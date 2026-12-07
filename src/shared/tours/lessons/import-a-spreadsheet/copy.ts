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
    sampleTitle: 'Get a file',
    sampleBody: `${C.sample} gives a file that fits. The lesson's members.csv works too.`,
    sourceTitle: 'Add the file',
    sourceBody: `${C.source.file}, ${C.fileTab}: add the file, then press ${C.start}.`,
    sourceHint:
      'The import is Test only. Switch the Console to Test first. Use a file of up to 6 rows.',
  },
  check: {
    chapter: 'Match and check',
    result: 'Rows matched and checked.',
    matchTitle: 'Match columns',
    matchBody: 'Each column goes to a field. The match is automatic; fix any that is off.',
    rowsTitle: 'Check the rows',
    rowsBody: `Press ${C.match.checkRows(3)}.`,
    tilesTitle: 'Read the result',
    tilesBody: 'It shows what is new, what updates and what is skipped, before anything is made.',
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
    seeTitle: 'Read the tally',
    seeBody: `It says what was made. ${C.results.viewPasses} lists the passes.`,
    undoTitle: 'Undo the import',
    undoBody: `Press ${C.undo.button}, then ${C.undo.confirm}. It stays possible for 24 hours.`,
    undoHint: 'Passes that were edited or scanned since stay.',
  },
} as const;
