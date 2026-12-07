import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';

vi.mock('./print-designs.tsx', () => ({ PrintThumb: () => <i data-testid="thumb" /> }));
vi.mock('./section-print-art.tsx', () => ({ PrintArtSection: () => <p>art rows</p> }));
vi.mock('./print-options.tsx', () => ({ PrintOptions: () => <p>option rows</p> }));
vi.mock('./print-more.tsx', () => ({
  PrintBasics: () => null,
  PrintTexts: () => <p>text rows</p>,
}));

import { DERIVED_PAPER } from '@/passkit/template/paper.ts';
import { printLook } from './print-look.ts';
import { type Disclosures, PrintFixedSection, PrintOutlineTop } from './print-outline-top.tsx';

const detail = { name: 'Signature', slots: [], options: [], regionFaces: {} } as never;
const withRegions = { ...(detail as object), regionFaces: { details: 'back' } } as never;

function Host({
  designId = 'sig',
  onChange = vi.fn(),
  readOnly = false,
  d = detail,
}: {
  designId?: string | undefined;
  onChange?: () => void;
  readOnly?: boolean;
  d?: never;
}) {
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set(['fixed']));
  const disclosures: Disclosures = {
    open,
    toggle: (id) =>
      setOpen((o) => new Set(o.has(id) ? [...o].filter((x) => x !== id) : [...o, id])),
  };
  return (
    <>
      <PrintOutlineTop
        designId={designId}
        detail={d}
        size="cr80"
        paper={{}}
        saved={DERIVED_PAPER}
        kind="admission"
        look={printLook({}, null, null)}
        card
        hasBrand={false}
        readOnly={readOnly}
        disclosures={disclosures}
        onChange={onChange}
        onEdit={vi.fn()}
      />
      <ul>
        <PrintFixedSection
          detail={detail}
          face="front"
          edits={{}}
          disclosures={disclosures}
          onEdit={vi.fn()}
        />
      </ul>
    </>
  );
}

describe('print outline top', () => {
  it('shows the PassPrint lockup once, with or without a design', () => {
    const { unmount } = render(<Host />);
    expect(screen.getAllByText('PassPrint')).toHaveLength(1);
    unmount();
    render(<Host designId={undefined} />);
    expect(screen.getAllByText('PassPrint')).toHaveLength(1);
  });

  it('shows the design with a thumbnail, its name and Change', async () => {
    const onChange = vi.fn();
    render(<Host onChange={onChange} />);
    const row = screen.getByTestId('print-design-row');
    expect(within(row).getByTestId('thumb')).toBeInTheDocument();
    expect(within(row).getByText('Signature')).toBeInTheDocument();
    await userEvent.setup().click(within(row).getByRole('button', { name: 'Change' }));
    expect(onChange).toHaveBeenCalledTimes(1);
  });

  it('disables Change when the design is read only', () => {
    render(<Host readOnly />);
    expect(screen.getByRole('button', { name: 'Change' })).toBeDisabled();
  });

  it('starts with Colours, Images and Options closed and Fixed open', () => {
    render(<Host />);
    for (const name of ['Colours', 'Images', 'Options'])
      expect(screen.getByRole('button', { name })).toHaveAttribute('aria-expanded', 'false');
    expect(screen.getByRole('button', { name: 'Fixed' })).toHaveAttribute('aria-expanded', 'true');
    expect(screen.queryByText('art rows')).toBeNull();
  });

  it('opens each disclosure on its own control', async () => {
    const user = userEvent.setup();
    render(<Host />);
    await user.click(screen.getByRole('button', { name: 'Images' }));
    expect(screen.getByText('art rows')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Options' }));
    expect(screen.getByText('option rows')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Colours' }));
    expect(screen.getByRole('region', { name: 'Colours' })).toBeInTheDocument();
  });

  it('shows the text inputs only for a design with no regions', async () => {
    const user = userEvent.setup();
    const { unmount } = render(<Host />);
    await user.click(screen.getByRole('button', { name: 'Options' }));
    expect(screen.getByText('text rows')).toBeInTheDocument();
    unmount();
    render(<Host d={withRegions} />);
    await user.click(screen.getByRole('button', { name: 'Options' }));
    expect(screen.getByText('option rows')).toBeInTheDocument();
    expect(screen.queryByText('text rows')).toBeNull();
  });
});
