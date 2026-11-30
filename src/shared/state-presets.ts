/**
 * The ended state's StateView props: a voided, expired or removed pass, or a lapsed link. One
 * preset for the SSR pages (ssr/state-view.tsx), the pass page's ended card and the My passes card,
 * so the gold pass droops and the buddy plays the same beat everywhere.
 */
export const ENDED_STATE = {
  state: 'not-found',
  art: 'wallet',
  artState: 'expired',
  scene: 'beat',
} as const;
