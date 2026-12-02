/** Template brand select and Move passes. `{x}` marks a value. */
export const BRAND_MOVE_COPY = {
  select: {
    label: 'Brand',
    retiring: 'Retiring',
    archived: 'Archived',
    failed: 'Could not change the brand. Try again.',
  },
  change: {
    title: 'Change brand',
    body: 'New Live passes use {to} after the next release. {n} passes stay on {from}.',
    bodyNone: 'New Live passes use {to} after the next release.',
    confirm: 'Change',
    confirmMove: 'Change and move passes',
    done: 'Brand changed',
  },
  stay: { line: '{n} passes stay on {from}', lineOne: '1 pass stays on {from}', move: 'Move' },
  move: {
    title: 'Move passes',
    template: 'Template',
    from: 'From',
    to: 'To',
    note: 'Holders get the new pass by email.',
    confirm: 'Move {n} passes',
    confirmOne: 'Move 1 pass',
    nothing: 'Nothing to move.',
    started: 'Moving passes',
    noId: '{brand} has no Apple ID yet.',
  },
} as const;

export const fill = (text: string, values: Record<string, string | number>) =>
  text.replace(/\{(\w+)\}/g, (_, k: string) => String(values[k] ?? ''));
