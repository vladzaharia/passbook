import { ScannerSettingsSchema } from '../../../shared/contracts/scan.ts';
import type { GroupSpec } from '../../../shared/contracts/scan-settings-view.ts';
import {
  appearanceOf,
  audienceOf,
  cameraOf,
  identifyOf,
  resultFrameOf,
} from '../../../shared/scan-defaults.ts';
import { DEFAULT_SETTINGS } from './dto-console.ts';

type Role = Parameters<typeof appearanceOf>[0];

/**
 * What a group means when nothing is stored at any level: the same resolvers the live screen reads,
 * so the sheet never shows "unset" for a setting with a built-in meaning. Null: no defined default.
 */
export function defaultFor(spec: GroupSpec, role: Role): unknown {
  switch (spec.key) {
    case 'appearance':
      return appearanceOf(role, null);
    case 'monitorAudience':
      return audienceOf(null);
    case 'identify':
      return identifyOf(null);
    case 'camera':
      return cameraOf(null);
    case 'resultFrame':
      return resultFrameOf(null, undefined);
    case 'arrangement':
      return 'auto';
    case 'photo':
      // The door shows photos unless the setting is false.
      return ScannerSettingsSchema.parse(DEFAULT_SETTINGS).showPhoto !== false;
    case 'sound':
    case 'hardLimit':
    case 'acceptAllTemplates':
      return false;
    case 'direction':
      return 'in';
    case 'approvals':
      return 'managers';
    default:
      return (DEFAULT_SETTINGS as Record<string, unknown>)[spec.paths[0] ?? ''] ?? null;
  }
}
