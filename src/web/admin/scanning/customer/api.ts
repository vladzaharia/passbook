import { useQuery } from '@tanstack/react-query';
import {
  type ScreenPresetListRead,
  ScreenPresetListReadSchema,
  type SettingsViewRead,
  SettingsViewReadSchema,
  type SheetLevel,
} from '@/shared/contracts/scan-settings-view.ts';
import { api } from '@/web/lib/api.ts';
import { useMode } from '@/web/lib/mode.ts';

/** The customer sheet's reads. Both paths are fixed by Scanners (V1a); the sheet only parses them. */
export const SCREEN_SETTINGS_PATH = '/api/v1/screen-settings';
export const SCREEN_PRESETS_PATH = '/api/v1/screen-presets';

export type CustomerGallery = 'look' | 'verdict_style';

export interface CustomerAt {
  level: Exclude<SheetLevel, 'org'>;
  sessionId?: string;
  deviceId?: string;
}

export const customerKeys = {
  all: ['screen-settings', 'customer'] as const,
  view: (at: CustomerAt, mode: string) => [...customerKeys.all, 'view', at, mode] as const,
  presets: (gallery: CustomerGallery, mode: string) =>
    [...customerKeys.all, 'presets', gallery, mode] as const,
};

/** Exactly the ids a level names (`refineSettingsAt`): setup the scanner, session the session, device both. */
export const viewQuery = (at: CustomerAt) => ({
  kind: 'customer' as const,
  level: at.level,
  ...(at.level !== 'setup' && at.sessionId ? { sessionId: at.sessionId } : {}),
  ...(at.level !== 'session' && at.deviceId ? { deviceId: at.deviceId } : {}),
});

export const getCustomerView = (at: CustomerAt, signal?: AbortSignal): Promise<SettingsViewRead> =>
  api.get(SCREEN_SETTINGS_PATH, SettingsViewReadSchema, { query: viewQuery(at), signal });

export const getCustomerPresets = (
  gallery: CustomerGallery,
  signal?: AbortSignal,
): Promise<ScreenPresetListRead> =>
  api.get(SCREEN_PRESETS_PATH, ScreenPresetListReadSchema, {
    query: { kind: 'customer', gallery },
    signal,
  });

export function useCustomerView(at: CustomerAt) {
  const mode = useMode();
  return useQuery({
    queryKey: customerKeys.view(at, mode),
    queryFn: ({ signal }) => getCustomerView(at, signal),
  });
}

export function useCustomerPresets(gallery: CustomerGallery) {
  const mode = useMode();
  return useQuery({
    queryKey: customerKeys.presets(gallery, mode),
    queryFn: ({ signal }) => getCustomerPresets(gallery, signal),
    staleTime: 5 * 60_000,
  });
}
