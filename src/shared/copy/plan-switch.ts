/** Most managed IDs and brands a refusal or a notice lists; the rest are counted. */
export const PLAN_LISTED = 25;

/** The switch-plan dialog on the Plan page. `{x}` marks a value. */
export const PLAN_SWITCH_COPY = {
  plans: 'Plans',
  switch: 'Switch',
  title: 'Switch to {plan}',
  confirm: 'Switch plan',
  cancel: 'Cancel',
  scheduled: '{plan} starts {date}',
  when: '{plan} starts {date}.',
  ids: {
    title: 'Pass Type IDs',
    over: '{n} over',
    included: 'Included',
    default: 'Default',
    keep: 'Keep {n} × {price}',
    open: 'Open Brands',
    line: '{plan} includes {limit} Pass Type {noun}. You have {need}.',
    more: 'and {n} more',
    retire: ' Retire {n}.',
    retireKeep: ' Retire {n}, or keep them for {price} each.',
  },
  failed: 'Could not switch plans. Try again.',
} as const;

export const planSwitchFill = (text: string, values: Record<string, string | number>) =>
  text.replace(/\{(\w+)\}/g, (_, k: string) => String(values[k] ?? ''));
