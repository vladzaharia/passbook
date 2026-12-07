import { fireEvent, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { vi } from 'vitest';
import type { ScanSession } from '../../../../shared/contracts/scan-session.ts';
import { ThemeProvider } from '../../../lib/theme.tsx';
import type { ScanApi } from '../../api/scan-api.ts';
import { sessionFixture } from '../../boot/session.test-support.ts';
import { WedgeFieldsContext } from '../../input/wedge-field.tsx';
import { WedgeFields } from '../../input/wedge-source.ts';
import { fixtureCounts, fixtureOutcome } from '../../machine/fixture-data.test-support.ts';
import { states } from '../../machine/fixtures.test-support.ts';
import { fakeDeps } from '../../machine/store.test-support.ts';
import { createScanStore } from '../../machine/store.ts';
import { ScanStoreContext } from '../../machine/use-scan-machine.ts';
import type { ScanRuntime } from '../../platform/runtime.ts';
import { OperatorWorkspace } from './workspace.tsx';

export const ID = '01900000-0000-7000-8000-000000000001';
export const PASS = '01900000-0000-7000-8000-0000000000aa';
export const NOW = Date.now();

const row = (passId: string, title: string) => ({
  passId,
  title,
  subtitle: null,
  templateName: 'Member',
  status: 'active' as const,
  maskedEmail: null,
  photoUrl: null,
  doorState: null,
  lastScanAt: null,
});

export function setup(
  over: {
    lookup?: ScanApi['lookup'];
    items?: unknown[];
    state?: ReturnType<typeof states.ready>;
    scanCard?: ReactNode;
    card?: Record<string, unknown>;
    /** The device acts as a desk: notes and mark-out are open. */
    desk?: boolean;
    linked?: NonNullable<ScanSession['linked']>;
    /** `session.help.available`; defaults on. */
    help?: boolean;
  } = {},
) {
  const lookup = vi.fn(
    over.lookup ??
      (async ({ q }: { q: string }) => ({
        items: q.startsWith('okafor')
          ? [row(PASS, 'Maya Okafor')]
          : [row(PASS, 'Maya Okafor'), row(`${PASS}1`, 'Mara Lopez')],
        more: false,
      })),
  );
  const resolve = vi.fn(async (body: { input: { code?: string; passId?: string } }) =>
    body.input.passId
      ? fixtureOutcome('ready', 'choose', {
          card: {
            ...fixtureOutcome('ready').card,
            passId: body.input.passId,
            title: 'Maya Okafor',
            ...over.card,
          } as never,
        })
      : fixtureOutcome('refused', 'not_found'),
  );
  const items = over.items ?? [
    {
      id: ID,
      at: NOW - 60_000,
      deviceId: ID,
      deviceName: 'Front desk',
      passId: PASS,
      title: 'Maya Okafor',
      outcome: 'ok',
      direction: 'in',
      scanId: ID,
      reason: null,
      staff: null,
      method: 'wedge',
      undoable: false,
      groupSize: null,
    },
  ];
  const api = {
    activity: async () => ({ items }),
    lookup,
    resolve,
    override: async () => fixtureOutcome('ok'),
    undo: async () => fixtureOutcome('ok'),
    notes: async () => ({ items: [] }),
    history: async () => ({ items: [], more: false }),
  } as unknown as ScanApi;
  const fake = fakeDeps();
  const store = createScanStore(fake.deps, over.state ?? states.ready());
  const fields = new WedgeFields();
  const emitted: unknown[] = [];
  const resume = vi.fn();
  const checkIn = vi.fn();
  const runtime = {
    resume,
    emit: (read: unknown) => emitted.push(read),
    checkIn,
    camera: { start: vi.fn(), stop: vi.fn() },
    tapCamera: vi.fn(),
    closeCamera: vi.fn(),
    fields,
  } as unknown as ScanRuntime;
  const base = sessionFixture();
  const session = {
    ...base,
    templates: base.templates.length
      ? base.templates
      : ['Members', 'Day pass'].map((name, i) => ({
          id: `t${i}`,
          name,
          style: 'generic',
          formats: [],
          actions: [],
        })),
    counts: fixtureCounts(),
    help: { available: over.help ?? true },
    ...(over.linked ? { linked: over.linked } : {}),
    scanner: base.scanner && {
      ...base.scanner,
      settings: {
        ...base.scanner.settings,
        lookup: true,
        ...(over.desk ? { roleWithoutSignIn: 'desk' as const } : {}),
      },
    },
  } as ScanSession;
  render(
    <ThemeProvider>
      <ScanStoreContext.Provider value={store}>
        <WedgeFieldsContext.Provider value={fields}>
          <OperatorWorkspace
            live={false}
            api={api}
            runtime={runtime}
            session={session}
            counts={session.counts}
            branding={null}
            logoUrl={null}
            modeLabel="Operator"
            chips={null}
            testing={null}
            menu={null}
            scanCard={over.scanCard ?? null}
            videoRef={{ current: null }}
            announcement={{ text: 'No visits left.', polite: false, n: 1 }}
            onTitle={() => undefined}
          />
        </WedgeFieldsContext.Provider>
      </ScanStoreContext.Provider>
    </ThemeProvider>,
  );
  return { api, lookup, resolve, emitted, store, resume, checkIn, runtime, calls: fake.calls };
}

/** The one field: a combobox with keys, a search box on touch. */
export const field = () =>
  screen.getByRole(document.querySelector('[data-input="touch"]') ? 'searchbox' : 'combobox', {
    name: 'Name, email or code',
  }) as HTMLInputElement;
export const key = (el: Element, init: KeyboardEventInit) =>
  fireEvent.keyDown(el, { bubbles: true, cancelable: true, ...init });
