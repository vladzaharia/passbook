import { describe, expect, it } from 'vitest';
import type { ScanSession } from '../../../shared/contracts/scan-session.ts';
import { sessionFixture } from '../boot/session.test-support.ts';
import { effectiveInputs, inputOf, readAllowed, shellInputsOf } from './effective-inputs.ts';

const build = (
  settings: object = {},
  facts?: ScanSession['inputs'],
  nfcReader?: { use: boolean; model: 'any'; connection: 'keyboard' | 'auto' },
) => {
  const base = sessionFixture();
  const session = {
    ...base,
    inputs: facts,
    scanner: base.scanner && {
      ...base.scanner,
      settings: { ...base.scanner.settings, ...settings },
    },
    workspace: { device: { nfcReader } },
  } as unknown as ScanSession;
  return effectiveInputs(session, session.scanner);
};

describe('effectiveInputs', () => {
  it('is all on when nothing says otherwise', () => {
    expect(build()).toEqual({
      camera: true,
      barcode: true,
      nfc: true,
      nfcExternal: true,
      typed: true,
    });
  });

  it('turns an input off from the device switch or the plan fact', () => {
    expect(build({ inputs: { barcode: 'off' } }).barcode).toBe(false);
    expect(build({}, { nfc: false }).nfc).toBe(false);
    expect(build({}, { externalReaders: false }).nfcExternal).toBe(false);
    expect(build({}, { camera: false, typed: false })).toMatchObject({
      camera: false,
      typed: false,
    });
  });

  it('reads the deprecated reader `use: false` and a keyboard reader as the external switch', () => {
    expect(
      build({}, undefined, { use: false, model: 'any', connection: 'keyboard' }).nfcExternal,
    ).toBe(false);
    expect(
      build({}, undefined, { use: true, model: 'any', connection: 'keyboard' }).nfcExternal,
    ).toBe(true);
    expect(build({ inputs: { nfcExternal: 'off' } }).nfcExternal).toBe(false);
  });

  it('keeps the camera on beside a reader', () => {
    expect(build({ reader: 'nfc' }).camera).toBe(true);
    expect(build({ reader: 'barcode' }).camera).toBe(true);
  });
});

describe('what the shell is told', () => {
  it('names the three inputs it owns', () => {
    expect(shellInputsOf({ ...build(), nfc: false })).toEqual({
      barcode: 'auto',
      nfc: 'off',
      nfcExternal: 'auto',
    });
  });
});

describe('readAllowed', () => {
  const off = { ...build(), barcode: false, nfc: false, nfcExternal: false };
  const tag = (source: 'native' | 'webnfc' | 'reader' | 'keyboard') => ({
    method: 'nfc' as const,
    tag: { uid: '04a2b37f3a', tech: 'a' as const, source },
  });

  it('classifies a read by where it came from', () => {
    expect(inputOf({ method: 'wedge', code: 'x' })).toBe('barcode');
    expect(inputOf(tag('native'))).toBe('nfc');
    expect(inputOf(tag('webnfc'))).toBe('nfc');
    expect(inputOf(tag('reader'))).toBe('nfcExternal');
    expect(inputOf(tag('keyboard'))).toBe('nfcExternal');
    expect(inputOf({ method: 'camera', code: 'x' })).toBeNull();
    expect(inputOf({ method: 'manual', passId: 'p' })).toBeNull();
  });

  it('drops only the reads of an input that is off', () => {
    expect(readAllowed(off, { method: 'wedge', code: 'x' })).toBe(false);
    expect(readAllowed(off, tag('native'))).toBe(false);
    expect(readAllowed(off, tag('reader'))).toBe(false);
    expect(readAllowed(off, { method: 'camera', code: 'x' })).toBe(true);
    expect(readAllowed(build(), tag('native'))).toBe(true);
  });
});
