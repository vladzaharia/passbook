import type { z } from 'zod';
import {
  CreatedScannerSetupSchema,
  type CreateScannerSetupSchema,
  type ScannerSetup,
} from '@/shared/contracts/scan-setups.ts';
import { admitsOf, ScannerSchema } from '@/shared/contracts/scanners.ts';
import { api } from '@/web/lib/api.ts';
import { isApiError } from '@/web/lib/errors.ts';

/** What the Console makes while a replacement waits for its device. */
export interface ReplacementRow {
  id: string;
  name: string;
  mode: ScannerSetup['mode'];
}

/** How a replacement is made and named for one kind of device. */
export interface ReplaceOps {
  create: (tempName: string) => Promise<ReplacementRow>;
  /** Gives the new device the old name once the old one is removed. */
  rename: (id: string, name: string) => Promise<unknown>;
}

const NAME_MAX = 40;
const SUFFIX = ' (new)';

/** Names are unique among live devices, so the new one waits under another name. */
export const replacementName = (name: string) =>
  `${name.slice(0, NAME_MAX - SUFFIX.length)}${SUFFIX}`;

/** Tries the name, then numbered variants, while another live device holds it. */
export async function createNamed<T>(
  tempName: string,
  make: (name: string) => Promise<T>,
): Promise<T> {
  for (let n = 1; ; n += 1) {
    const name = n === 1 ? tempName : `${tempName.slice(0, NAME_MAX - 3)} ${n}`;
    try {
      return await make(name);
    } catch (cause) {
      if (n >= 5 || !isApiError(cause) || cause.code !== 'SCANNER_NAME_TAKEN') throw cause;
    }
  }
}

/** Runs a step after the row exists. If it fails the row is removed, so no copy is left behind. */
export async function withCleanup<T>(id: string, step: () => Promise<T>): Promise<T> {
  try {
    return await step();
  } catch (cause) {
    await revokeById(id).catch(() => undefined);
    throw cause;
  }
}

const CREATABLE_ROLES = ['scan', 'customer', 'monitor'] as const;

/** The create body for a copy of a standalone scanner or screen: only what the create API takes. */
export function copyOf(s: ScannerSetup, name: string): z.input<typeof CreateScannerSetupSchema> {
  const admits = s.accepts ? admitsOf(s.accepts) : null;
  const accepts =
    admits && admits.eventIds.length === 1 && admits.templateIds.length === 0
      ? { eventId: admits.eventIds[0] as string }
      : admits && admits.eventIds.length === 0 && admits.templateIds.length > 0
        ? { templateIds: admits.templateIds }
        : null;
  const role = CREATABLE_ROLES.find((r) => r === s.deviceRole);
  return {
    orgId: s.orgId,
    name,
    kind: s.kind,
    ...(role ? { deviceRole: role } : {}),
    ...(accepts ? { accepts } : {}),
    settings: s.settings,
    timeZone: s.timeZone,
    ...(s.watch ? { watch: s.watch } : {}),
  };
}

/** A standalone scanner or screen: the setups API makes the copy and names it. */
export function setupOps(old: ScannerSetup): ReplaceOps {
  return {
    create: (tempName) =>
      createNamed(tempName, async (name) => {
        const made = await api.post(
          '/api/v1/scan-setups',
          CreatedScannerSetupSchema,
          copyOf(old, name),
        );
        return { id: made.id, name: made.name, mode: made.mode };
      }),
    rename: (id, name) =>
      api.action('PATCH', `/api/v1/scan-setups/${encodeURIComponent(id)}`, { name }),
  };
}

/** Removes a replacement row that never paired. */
export const revokeById = (id: string) =>
  api.post(`/api/v1/scanners/${encodeURIComponent(id)}/revoke`, ScannerSchema);
