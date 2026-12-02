/** The notice sent seven local days before a scheduled downgrade that leaves managed IDs or brands behind. */
export const DOWNGRADE_NOTICE_COPY = {
  subject: (org: string, plan: string, date: string) => `${org}: ${plan} starts ${date}`,
  title: (plan: string, date: string) => `${plan} starts ${date}`,
  intro: (plan: string, included: number) =>
    included === 0
      ? `${plan} includes no managed Pass Type IDs.`
      : `${plan} includes ${included} managed Pass Type ${included === 1 ? 'ID' : 'IDs'}.`,
  ids: 'These IDs are over the limit:',
  brands: 'These brands are over the limit:',
  more: (n: number) => `and ${n} more`,
  keep: 'Retire them, archive the brands, or keep them for the add-on price. Passes already issued keep updating.',
  action: 'Open Plan',
} as const;
