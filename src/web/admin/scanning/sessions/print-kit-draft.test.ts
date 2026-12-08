import { describe, expect, it } from 'vitest';
import { TRAINING_PRESETS } from '@/shared/staff-training/presets.ts';
import {
  applyFacts,
  controlsOf,
  differsFromPreset,
  draftFrom,
  emptyKitDraft,
  kitErrors,
  moduleIsOn,
  requestOf,
  resetToPreset,
  setupOf,
  unsupportedModules,
  withModule,
} from './print-kit-draft.ts';

const preset = TRAINING_PRESETS.find((p) => p.modules.length > 0) ?? TRAINING_PRESETS[0]!;

describe('print kit draft', () => {
  it('starts from the Door guide for the scanner role', () => {
    const d = emptyKitDraft();
    expect(d.pieces).toEqual(['door_guide']);
    expect(d.roles).toEqual(['scanner']);
    expect(d.paper).toBe('letter');
  });

  it('keeps the defaults when nothing was saved', () => {
    expect(draftFrom(undefined, 'required')).toEqual({
      ...emptyKitDraft(),
      requirePractice: 'required',
    });
  });

  it('toggles a module against its preset and resets back', () => {
    const base = resetToPreset(emptyKitDraft(), preset.id);
    const mod = preset.modules[0]!;
    expect(moduleIsOn(base, mod)).toBe(true);
    const off = withModule(base, mod, false);
    expect(moduleIsOn(off, mod)).toBe(false);
    expect(off.modulesOff).toEqual([mod]);
    expect(differsFromPreset(off)).toBe(true);
    const back = resetToPreset(off);
    expect(differsFromPreset(back)).toBe(false);
    expect(back.modulesOff).toEqual([]);
  });

  it('maps copies to stations and cards', () => {
    const d = {
      ...emptyKitDraft(),
      roles: ['scanner', 'manager'] as const,
      stationCopies: { door: 3 },
      cardCopies: { scanner: 5, manager: 2 },
    };
    const c = controlsOf({ ...d, roles: [...d.roles] });
    expect(c.stations).toEqual({ door: 3 });
    expect(c.cards).toEqual({ scanner: 5, manager: 2 });
  });

  it('turns off modules the session cannot support and drops the Lobby card without a Lobby', () => {
    const base = {
      ...resetToPreset(emptyKitDraft(), 'custom'),
      pieces: ['door_guide', 'kiosk_card'] as const,
      modulesOn: ['groups' as const],
    };
    const none = applyFacts({ ...base, pieces: [...base.pieces] }, { signals: [], lobby: false });
    expect(unsupportedModules({ signals: [], lobby: false })).toContain('groups');
    expect(moduleIsOn(none, 'groups')).toBe(false);
    expect(none.pieces).toEqual(['door_guide']);
    const lobby = applyFacts({ ...base, pieces: [...base.pieces] }, { signals: [], lobby: true });
    expect(lobby.pieces).toEqual(['door_guide', 'kiosk_card']);
  });

  it('drops the Lobby card when facts failed, and keeps the draft while they load', () => {
    const base = { ...emptyKitDraft(), pieces: ['door_guide' as const, 'kiosk_card' as const] };
    expect(applyFacts(base, undefined, false).pieces).toEqual(['door_guide', 'kiosk_card']);
    expect(applyFacts(base, undefined, true).pieces).toEqual(['door_guide']);
  });

  it('splits text into trimmed lines in the request', () => {
    const d = { ...emptyKitDraft(), houseRules: ' a \n\nb', contacts: 'x' };
    expect(setupOf(d).houseRules).toEqual(['a', 'b']);
    expect(requestOf({ ...d, greyscale: true }).greyscale).toBe(true);
    expect(requestOf(d).greyscale).toBeUndefined();
  });

  it('reports empty pieces, roles and over-long text', () => {
    const errors = kitErrors({
      ...emptyKitDraft(),
      pieces: [],
      roles: [],
      houseRules: 'x'.repeat(500),
    });
    expect(errors.pieces).toBeDefined();
    expect(errors.use).toBeDefined();
    expect(errors.text?.houseRules).toBeDefined();
  });
});
