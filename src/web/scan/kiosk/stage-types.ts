import type { ScreenStageSlotProps } from '../../ui/screen-stage/slot.tsx';

// Derived from the slot's props: the page may import only the slot from the stage (bundle-guard.test.ts).
export type ScreenCue = ScreenStageSlotProps['cue'];
export type CueOptions = NonNullable<ScreenStageSlotProps['cueOptions']>;
export type ScreenKeep = NonNullable<ScreenStageSlotProps['keeps']>[number];
export type StageReport = Parameters<NonNullable<ScreenStageSlotProps['onReport']>>[0];
