import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { installDomShims } from '../../lib/test-utils.tsx';
import { type Lifecycle, LifecycleFields, withOnMissing } from './lifecycle-fields.tsx';

const life: Lifecycle = {
  mode: 'poll',
  intervalMinutes: '',
  holderEmailField: '',
  defaultTemplateId: '',
  autoCreate: false,
  autoEmail: false,
  onMissing: 'keep',
  voidWhen: [],
};

const HELP = 'Needs a Deleted flag on this list.';

async function options(keepOnly: boolean) {
  installDomShims();
  render(<LifecycleFields value={life} onChange={() => {}} keepOnly={keepOnly} />);
  await userEvent.setup().click(screen.getByRole('combobox', { name: /When a record is missing/ }));
  return screen.getAllByRole('option').map((o) => o.textContent);
}

describe('the missing-record policy', () => {
  it('offers only Keep, with one help line, where a removal cannot be seen', async () => {
    expect(await options(true)).toEqual(['Keep the pass']);
    expect(screen.getByText(HELP)).toBeInTheDocument();
  });

  it('offers all three otherwise', async () => {
    expect(await options(false)).toEqual(['Keep the pass', 'Flag the pass', 'Void the pass']);
    expect(screen.queryByText(HELP)).toBeNull();
  });

  it('saves Keep where it cannot work', () => {
    expect(withOnMissing({ ...life, onMissing: 'void' }, false).onMissing).toBe('keep');
    expect(withOnMissing({ ...life, onMissing: 'void' }, true).onMissing).toBe('void');
  });
});
