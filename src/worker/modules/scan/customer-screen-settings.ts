import type { ScannerSettings } from '../../../shared/contracts/scan.ts';
import { PRESETS } from '../../../shared/scan-arrangements.ts';
import { isCustomerRole } from '../../../shared/scan-roles.ts';
import { usableVerdictWord, VERDICT_WORD_SLOTS } from '../../../shared/verdict-words.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { orgLayer } from './customer-settings-layers.ts';
import { screenWithOrgDefaults } from './customer-settings-resolve.ts';
import { parseCustomer } from './live-customer-settings.ts';
import { scanningSessionRow } from './repo-scanning-sessions.ts';

/** A device is a customer screen by its role, or by an arrangement it was set to that has a customer region. */
export function isCustomerScreen(deviceRole: string, settings: ScannerSettings): boolean {
  if (isCustomerRole(deviceRole)) return true;
  const key = settings.display?.arrangement;
  const preset = key === undefined ? undefined : PRESETS.find((p) => p.key === key);
  if (!preset) return false;
  const regions = [
    ...('role' in preset.main ? [preset.main.role] : preset.main.panes),
    preset.outer.role,
    preset.external.role,
  ];
  return regions.includes('customer');
}

/**
 * The session's own verdict words fill the slots the screen's own settings leave empty, over the
 * org's: Org, then Session, then the screen's own (setup or device) word. The screen needs no merge.
 */
function withSessionWords(
  own: ScannerSettings,
  shown: ScannerSettings,
  session: { refusedLine?: string; verdict?: { words?: Record<string, string | undefined> } },
): ScannerSettings {
  const words: Record<string, string | undefined> = { ...session.verdict?.words };
  if (words.desk === undefined && session.refusedLine !== undefined)
    words.desk = session.refusedLine;
  const verdict = { ...shown.display?.customer?.verdict };
  const slots: Record<string, { word?: string }> = { ...verdict.slots };
  let changed = false;
  for (const slot of VERDICT_WORD_SLOTS) {
    const word = usableVerdictWord(words[slot], slot, '');
    if (word === '' || own.display?.customer?.verdict?.slots?.[slot]?.word) continue;
    slots[slot] = { ...slots[slot], word };
    changed = true;
  }
  if (!changed) return shown;
  const customer = { ...shown.display?.customer, verdict: { ...verdict, slots } };
  return { ...shown, display: { ...shown.display, customer } } as ScannerSettings;
}

/** What GET /scan/session shows a screen: a customer screen's settings with the org default and the session's words in. */
export async function sessionScreenSettings(
  ctx: ServiceContext,
  orgId: string,
  scanner: { deviceRole: string; settings: string } | null,
  settings: ScannerSettings,
  sessionId: string | null = null,
): Promise<ScannerSettings> {
  if (!scanner || !isCustomerScreen(scanner.deviceRole, settings)) return settings;
  const shown = screenWithOrgDefaults(
    ctx,
    orgId,
    settings,
    scanner.settings,
    await orgLayer(ctx, orgId),
  );
  const session = sessionId ? await scanningSessionRow(ctx.env.DB, orgId, sessionId) : null;
  return session
    ? withSessionWords(settings, shown, parseCustomer(ctx, orgId, session.settings))
    : shown;
}
