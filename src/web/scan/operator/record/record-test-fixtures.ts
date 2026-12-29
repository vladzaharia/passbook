import { vi } from 'vitest';
import type { ScanSession } from '../../../../shared/contracts/scan-session.ts';
import type { ScanApi } from '../../api/scan-api.ts';
import { sessionFixture } from '../../boot/session.test-support.ts';
import type { RecordContext } from './record.tsx';
export const PASS = '01900000-0000-7000-8000-000000000001';
const base = sessionFixture();
export const session: ScanSession = {
  ...base,
  staff: { id: PASS, name: 'Theo B.', role: 'desk' },
  scanner: base.scanner
    ? { ...base.scanner, settings: { ...base.scanner.settings, staffSignIn: true } }
    : null,
} as ScanSession;
export const desk = {
  picker: null,
  onAmount: vi.fn(),
  onValue: vi.fn(),
  onConfirm: vi.fn(),
  onCancel: vi.fn(),
  managers: [{ id: 'm1', name: 'Ana R.' }],
  code: false,
  approvals: 'managers' as const,
  note: undefined,
  onApprove: vi.fn(),
};
export const ctx = (over: Partial<RecordContext> = {}): RecordContext => ({
  api: {} as ScanApi,
  runtime: { checkIn: vi.fn(), emit: vi.fn() } as never,
  session,
  timeZone: 'UTC',
  clock: Date.now(),
  keys: { current: null },
  machine: vi.fn(),
  undo: null,
  release: vi.fn(),
  type: vi.fn(),
  buddy: null,
  showPass: vi.fn(),
  lookUp: vi.fn(),
  ...over,
});
