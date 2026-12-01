import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { installDomShims, json } from '@/web/lib/test-utils.tsx';
import { renderTags } from '../../tags/test-fixtures.tsx';

const printSample = vi.hoisted(() => vi.fn());
const hostRef = vi.hoisted(() => ({ withSample: true }));
vi.mock('./host.tsx', async (original) => ({
  ...(await original<typeof import('./host.tsx')>()),
  useDesignerHost: () => ({
    printSample: hostRef.withSample ? printSample : undefined,
    saveBlob: vi.fn(),
  }),
}));

import { DERIVED_PAPER } from '@/passkit/template/paper.ts';
import { PrintCustomise } from './print-customise.tsx';
import { printLook } from './print-look.ts';
import { editsOf } from './print-look-edits.ts';
import { PrintSampleButton } from './print-sample.tsx';
import { PrintSection } from './print-section.tsx';
import { PrintSlots } from './print-slots.tsx';

beforeAll(installDomShims);

describe('slots by face', () => {
  const slots = [
    { id: 'title', type: 'text', face: 'front' as const, bind: { role: 'name' }, editable: true },
    { id: 'serial', type: 'typed', face: 'front' as const, bind: null, editable: true },
    { id: 'code', type: 'code', face: 'back' as const, bind: null, editable: true },
    { id: 'note', type: 'text', face: 'back' as const, bind: null, editable: true },
  ];

  it('groups Front and Back and never edits a code or typed slot', () => {
    render(<PrintSlots slots={slots} edits={{}} onEdit={vi.fn()} />);
    expect(screen.getByRole('heading', { name: 'Front' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Back' })).toBeInTheDocument();
    expect(screen.getAllByText('Locked')).toHaveLength(2);
    expect(screen.queryByRole('switch', { name: 'Show serial' })).toBeNull();
    expect(screen.queryByRole('switch', { name: 'Show code' })).toBeNull();
    expect(screen.getByRole('switch', { name: 'Show title' })).toBeInTheDocument();
  });
});

describe('preview edits', () => {
  it('draws literal text and expressions as fields of their own', () => {
    const { edits, fields } = editsOf(
      { a: { text: 'Hello' }, b: { expr: 'Hi {{name}}' }, c: { role: 'name' } },
      null,
      {},
    );
    expect(edits.get('c')).toEqual({ bind: { role: 'name' } });
    const a = edits.get('a')?.bind as { field: string };
    expect(fields[a.field]).toBe('Hello');
    const b = edits.get('b')?.bind as { field: string };
    expect(fields[b.field]).toBe('Hi Sample');
    const look = printLook({ custom: { slots: { a: { text: 'Hello' } } } }, null, null);
    expect(Object.values(look.fields)).toContain('Hello');
  });
});

describe('sample pdf', () => {
  const look = printLook({}, null, null);
  const button = () => (
    <PrintSampleButton orgId="o1" design="d1" size="cr80" look={look} paper={{}} />
  );

  it('asks the host for the sample with the draft choices', async () => {
    printSample.mockResolvedValue(new Blob(['x'], { type: 'application/pdf' }));
    URL.createObjectURL = vi.fn(() => 'blob:x');
    URL.revokeObjectURL = vi.fn();
    render(button());
    await userEvent.setup().click(screen.getByRole('button', { name: 'Sample PDF' }));
    await waitFor(() => expect(printSample).toHaveBeenCalled());
    expect(printSample.mock.calls[0]?.[0]).toBe('o1');
    expect(printSample.mock.calls[0]?.[1]).toMatchObject({ design: 'd1', size: 'cr80' });
  });

  it('is hidden when the host cannot make one', () => {
    hostRef.withSample = false;
    render(button());
    expect(screen.queryByRole('button', { name: 'Sample PDF' })).toBeNull();
    hostRef.withSample = true;
  });
});

describe('print section', () => {
  const props = {
    orgId: 'o1',
    templateId: 't1',
    size: 'cr80' as const,
    saved: DERIVED_PAPER,
    manifest: {},
    passJson: null,
    kind: 'admission' as const,
    onEdit: vi.fn(),
    onSize: vi.fn(),
  };

  it('is one line, with no controls, when the catalogue is empty', async () => {
    renderTags(<PrintSection {...props} />, {
      '/api/v1/orgs/o1/print-designs': () => json({ designs: [], total: 0 }),
    });
    await waitFor(() => expect(screen.getByText('No designs yet')).toBeInTheDocument(), {
      timeout: 4000,
    });
    expect(screen.queryByRole('button')).toBeNull();
    expect(screen.queryByRole('radio')).toBeNull();
  });
});

describe('customise wizard', () => {
  it('walks design, options, content, colours and back to a review', async () => {
    const user = userEvent.setup();
    const p = printLook({}, null, null);
    renderTags(
      <PrintCustomise
        open
        onOpenChange={vi.fn()}
        orgId="o1"
        templateId="t1"
        size="cr80"
        paper={{}}
        saved={DERIVED_PAPER}
        manifest={{}}
        passJson={null}
        look={p}
        kind="admission"
        card
        hasBrand={false}
        onEdit={vi.fn()}
        onSlot={vi.fn()}
        onBack={vi.fn()}
      />,
      { '/api/v1/orgs/o1/print-designs': () => json({ designs: [], total: 0 }) },
    );
    await screen.findByRole('dialog');
    const steps = [
      ['Options', 'Set options'],
      ['Content', 'Edit content'],
      ['Colours', 'Colours and art'],
      ['Back', 'Back blocks'],
      ['Review', 'Review'],
    ] as const;
    for (const [step, heading] of steps) {
      const [rail] = screen.getAllByRole('button', { name: step });
      await user.click(rail as HTMLElement);
      expect(await screen.findByRole('heading', { name: heading })).toBeInTheDocument();
    }
  });
});
