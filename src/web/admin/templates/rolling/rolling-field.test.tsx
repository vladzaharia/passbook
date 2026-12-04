import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactNode } from 'react';
import { beforeEach, expect, it, vi } from 'vitest';
import '../../../lib/test-utils.tsx';
import { applyOp } from '@/shared/designer-ops/apply.ts';
import { readBarcode } from '@/shared/designer-ops/apply-more.ts';
import type { DesignDoc } from '@/shared/designer-ops/doc.ts';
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

function setup(doc: DesignDoc, readOnly = false) {
  const edit = vi.fn();
  render(
    <DesignerProvider
      value={{
        doc,
        state: initialState(doc),
        edit,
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
    </DesignerProvider>,
  );
  return { edit, user: userEvent.setup() };
}

it('turns rolling on at 5 min with a scan-code barcode', async () => {
  const { edit, user } = setup(scanCodeDoc());
  expect(screen.queryByRole('alert')).toBeNull();
  await user.click(screen.getByRole('switch', { name: 'Rolling' }));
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
  await user.click(screen.getByRole('switch', { name: 'Rolling' }));
  expect(edit).toHaveBeenLastCalledWith({ op: 'scan-rolling', interval: null });
});

it('refuses without a scan-code barcode', () => {
  setup(sampleDoc());
  expect(screen.getByRole('alert')).toHaveTextContent('Needs a scan-code barcode.');
  expect(screen.getByRole('switch', { name: 'Rolling' })).toBeDisabled();
});

it('names the first plan and links to plans when the org is not entitled', () => {
  gate.entitled = false;
  setup(scanCodeDoc());
  expect(screen.getByText(/^Included from /)).toBeTruthy();
  expect(screen.getByRole('link', { name: 'See plans' })).toHaveAttribute(
    'href',
    '/admin/o/org1/plan',
  );
  expect(screen.getByRole('switch', { name: 'Rolling' })).toBeDisabled();
  expect(screen.queryByRole('alert')).toBeNull();
});

it('cannot change a read-only template', () => {
  setup(scanCodeDoc(), true);
  expect(screen.getByRole('switch', { name: 'Rolling' })).toBeDisabled();
});
