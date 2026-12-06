import type { ScreenMedia, ScreenWay } from './types.ts';

/**
 * The forms a door takes, from its inputs. Phone wallet and Printed pass need only a camera or reader;
 * Card or tag needs nfc; Pass code only where typing is staffed. Refused forms are absent.
 * The server derives `media` for the real screen; this is the same rule for fixtures and previews.
 */
export function mediaForWays(ways: ScreenWay[], typedStaffed = false): ScreenMedia[] {
  const scans = ways.includes('camera') || ways.includes('reader') || ways.includes('nfc');
  const out: ScreenMedia[] = [];
  if (scans) out.push('wallet');
  if (ways.includes('nfc')) out.push('tag');
  if (scans) out.push('print');
  if (ways.includes('typed') && typedStaffed) out.push('code');
  return out;
}
