import { includedFrom } from './livecode-from.ts';

/** Each feature's plan chip, read from the plan values; null when no plan has it. */
export const featurePlans = (): Record<string, string | null> => ({
  livecode: includedFrom((f) => f.liveCode !== 'none'),
  passprint: includedFrom((f) => f.print),
  truetag: includedFrom((f) => f.nfc === 'secure'),
  tag: includedFrom((f) => f.nfc !== 'off'),
});
