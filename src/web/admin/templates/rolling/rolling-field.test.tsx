import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { type ReactNode, useState } from 'react';
import { beforeEach, expect, it, vi } from 'vitest';
import '../../../lib/test-utils.tsx';
import { applyOp } from '@/shared/designer-ops/apply.ts';
import { readBarcode } from '@/shared/designer-ops/apply-more.ts';
import type { DesignDoc } from '@/shared/designer-ops/doc.ts';
import type { Op as DesignOp } from '@/shared/designer-ops/types.ts';
import { DesignerProvider } from '../designer/context.tsx';
import { sampleDoc } from '../designer/fixtures.ts';
import { initialState } from '../designer/reducer.ts';
import { RollingField } from './rolling-field.tsx';

const gate = vi.hoisted(() => ({ entitled: true }));
vi.mock('@/web/admin/scanning/plan-gate.ts', () => ({ useEntitled: () => gate.entitled }));
vi.mock(import('@tanstack/react-router'), async (actual) => ({
  ...(await actual()),
  Link: (({ children, params }: { children: ReactNode; params: { orgId: string } }) => (
    <a href={`/admin/o/${params.orgId}/plan`}>{children}</a>
  )) as never,
}));

beforeEach(() => {
  gate.entitled = true;
});

const scanCodeDoc = (): DesignDoc => {
  const doc = sampleDoc();
  return applyOp(doc, {
    op: 'barcode',
    settings: { ...readBarcode(doc), message: { kind: 'scanCode' } },
  });
};

const withManifest = (doc: DesignDoc, scan: unknown): DesignDoc => ({
  ...doc,
  manifest: { ...doc.manifest, scan },
});

/** The field over a live doc: each edit applies, as the designer does. */
function setup(start: DesignDoc, readOnly = false) {
  const edit = vi.fn();
  let current = start;
  function Harness() {
    const [doc, setDoc] = useState(start);
    current = doc;
    return (
      <DesignerProvider
        value={{
          doc,
          state: initialState(doc),
          edit: (op: DesignOp) => {
            edit(op);
            setDoc((d) => applyOp(d, op));
          },
          select: vi.fn(),
          focusTarget: vi.fn(),
          dispatch: vi.fn(),
          assetBase: '',
          readOnly,
          orgId: 'org1',
          stamps: { count: 0, setCount: vi.fn() },
        }}
      >
        <RollingField />
      </DesignerProvider>
    );
  }
  render(<Harness />);
  return { edit, user: userEvent.setup(), doc: () => current };
}

const toggle = () => screen.getByRole('switch', { name: 'LiveCode' });

it('titles the field with the LiveCode pill', () => {
  setup(scanCodeDoc());
  expect(screen.getByRole('heading', { name: 'LiveCode' })).toBeTruthy();
});

it('turns rolling on at 5 min with a scan-code barcode', async () => {
  const { edit, user } = setup(scanCodeDoc());
  expect(screen.queryByRole('alert')).toBeNull();
  await user.click(toggle());
  expect(edit).toHaveBeenCalledWith({ op: 'scan-rolling', interval: 300 });
});

it('shows Google and Apple with their window, no Samsung, and changes the interval', async () => {
  const doc = applyOp(scanCodeDoc(), { op: 'scan-rolling', interval: 60 });
  const { edit, user } = setup(doc);
  const rows = screen.getAllByRole('listitem');
  expect(rows.map((r) => r.dataset.wallet)).toEqual(['google', 'apple']);
  expect(rows[0]).toHaveTextContent('every 1 min · works up to 3 min');
  expect(rows[1]).toHaveTextContent('every 30 min · works up to 90 min');
  expect(within(rows[0] as HTMLElement).getByText('Google')).toBeTruthy();
  expect(screen.queryByText('Samsung')).toBeNull();
  await user.click(screen.getByRole('radio', { name: '30 min' }));
  expect(edit).toHaveBeenCalledWith({ op: 'scan-rolling', interval: 1800 });
  await user.click(toggle());
  expect(edit).toHaveBeenLastCalledWith({ op: 'scan-rolling', interval: null });
});

it('turning LiveCode off takes away the scanning it turned on', async () => {
  const start = withManifest(scanCodeDoc(), undefined);
  const { edit, user, doc } = setup(start);
  await user.click(toggle());
  expect(doc().manifest.scan).toBeDefined();
  await user.click(toggle());
  expect(edit).toHaveBeenLastCalledWith({ op: 'scan-rolling', interval: null });
  expect(doc().manifest).toEqual(start.manifest);
});

it('leaves scanning on when LiveCode did not turn it on', async () => {
  const start = withManifest(scanCodeDoc(), { actions: [] });
  const { user, doc } = setup(start);
  await user.click(toggle());
  await user.click(toggle());
  expect(doc().manifest.scan).toEqual({ actions: [] });
});

it('notes the missing scan-code barcode while off, and alerts once on', () => {
  setup(sampleDoc());
  expect(screen.queryByRole('alert')).toBeNull();
  expect(screen.getByText('Needs a scan-code barcode.')).toBeTruthy();
  expect(toggle()).toBeDisabled();
});

it('alerts when a rolling template has no scan-code barcode', () => {
  setup(applyOp(sampleDoc(), { op: 'scan-rolling', interval: 300 }));
  expect(screen.getByRole('alert')).toHaveTextContent('Needs a scan-code barcode.');
  expect(toggle()).toBeEnabled();
});

it('names the first plan and links to plans when the org is not entitled', () => {
  gate.entitled = false;
  setup(scanCodeDoc());
  expect(screen.getByText(/^Included from /).closest('[data-badge="plan"]')).toBeTruthy();
  expect(screen.getByRole('link', { name: 'See plans' })).toHaveAttribute(
    'href',
    '/admin/o/org1/plan',
  );
  expect(toggle()).toBeDisabled();
  expect(screen.queryByRole('alert')).toBeNull();
});

it('keeps the plan badge after a downgrade, and LiveCode can still turn off', async () => {
  gate.entitled = false;
  const { edit, user } = setup(applyOp(scanCodeDoc(), { op: 'scan-rolling', interval: 600 }));
  expect(screen.getByText(/^Included from /)).toBeTruthy();
  expect(toggle()).toBeChecked();
  await user.click(toggle());
  expect(edit).toHaveBeenLastCalledWith({ op: 'scan-rolling', interval: null });
});

it('shows an interval it does not allow as on, refused, and lets it turn off', async () => {
  const { edit, user } = setup(withManifest(scanCodeDoc(), { rolling: { interval: 120 } }));
  expect(toggle()).toBeChecked();
  expect(screen.getByRole('alert')).toHaveTextContent('This interval is not allowed.');
  expect(screen.queryAllByRole('listitem')).toHaveLength(0);
  await user.click(toggle());
  expect(edit).toHaveBeenLastCalledWith({ op: 'scan-rolling', interval: null });
});

it('cannot change a read-only template', async () => {
  const { edit, user } = setup(applyOp(scanCodeDoc(), { op: 'scan-rolling', interval: 300 }), true);
  expect(toggle()).toBeDisabled();
  for (const radio of screen.getAllByRole('radio')) expect(radio).toBeDisabled();
  await user.click(screen.getByRole('radio', { name: '30 min' }));
  expect(edit).not.toHaveBeenCalled();
});
