import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { describe, expect, it } from 'vitest';
import type { EntitlementKey, EntitlementValue } from '@/shared/contracts/entitlements.ts';
import { installDomShims } from '@/web/lib/test-utils.tsx';
import { draftOf, ValueField, valueFromDraft } from './value-field.tsx';

installDomShims();

let saved: EntitlementValue | undefined;
let error: string | undefined;
function Harness({ k, initial }: { k: EntitlementKey; initial: EntitlementValue }) {
  const [draft, setDraft] = useState(() => draftOf(k, initial));
  const parsed = valueFromDraft(k, draft);
  saved = 'value' in parsed ? parsed.value : undefined;
  error = 'error' in parsed ? parsed.error : undefined;
  return <ValueField featureKey={k} draft={draft} onChange={setDraft} />;
}
const box = (name: string) => screen.getByRole('checkbox', { name });

describe('option lines in the value field', () => {
  it('toggles Secure NFC tags to secure and Basic back to off', async () => {
    render(<Harness k="nfc" initial="basic" />);
    expect(box('Basic NFC tags')).toBeChecked();
    await userEvent.click(box('Secure NFC tags'));
    expect(saved).toBe('secure');
    await userEvent.click(box('Secure NFC tags'));
    await userEvent.click(box('Basic NFC tags'));
    expect(saved).toBe('off');
  });

  it('locks the base line of scanning rules', () => {
    render(<Harness k="scanning.rules" initial="basic" />);
    expect(box('Check-in')).toBeChecked();
    expect(box('Check-in')).toBeDisabled();
  });

  it('a pass style toggle edits the block list and keeps unknown entries', async () => {
    render(<Harness k="templates.stylesBlocked" initial={['coupon', 'future']} />);
    expect(box('Coupons')).not.toBeChecked();
    await userEvent.click(box('Boarding passes'));
    expect(saved).toEqual(['coupon', 'future', 'boardingPass']);
    await userEvent.click(box('Coupons'));
    expect(saved).toEqual(['future', 'boardingPass']);
  });

  it('All connectors locks the type lines', async () => {
    render(<Harness k="connectors" initial={['*']} />);
    expect(box('All connectors')).toBeChecked();
    const type = screen.getAllByRole('checkbox').find((c) => c !== box('All connectors'));
    expect(type).toBeChecked();
    expect(type).toBeDisabled();
    await userEvent.click(box('All connectors'));
    expect(saved).not.toContain('*');
  });

  it('Limited keeps recipes and unknown entries', async () => {
    render(<Harness k="connectors" initial={['future', 'shopify']} />);
    const row = box('Shopify');
    expect(row).toBeChecked();
    const limited = screen.getAllByRole('checkbox', { name: 'Limited' })[0];
    if (!limited) throw new Error('no Limited box');
    await userEvent.click(limited);
    await userEvent.type(
      screen.getByRole('textbox', { name: 'Shopify recipes' }),
      'orders, refunds',
    );
    expect(saved).toEqual(['future', 'shopify/orders', 'shopify/refunds']);
  });

  it('an empty Limited recipes field blocks saving instead of saving Off', async () => {
    render(<Harness k="connectors" initial={['future', 'shopify']} />);
    const limited = screen.getAllByRole('checkbox', { name: 'Limited' })[0];
    if (!limited) throw new Error('no Limited box');
    await userEvent.click(limited);
    expect(error).toBe('Name at least one recipe.');
    expect(screen.getByText('Name at least one recipe.')).toBeInTheDocument();
    await userEvent.type(screen.getByRole('textbox', { name: 'Shopify recipes' }), 'orders');
    expect(error).toBeUndefined();
    expect(saved).toEqual(['future', 'shopify/orders']);
  });

  it('an untouched list changes nothing, and Poster passes has its own line', () => {
    render(<Harness k="templates.stylesBlocked" initial={['coupon']} />);
    expect(saved).toEqual(['coupon']);
    expect(box('Poster passes')).toBeChecked();
  });

  it('All connectors on then off leaves every line showing what the draft holds', async () => {
    render(<Harness k="connectors" initial={['csv-url/sheet']} />);
    expect(screen.getByRole('textbox', { name: 'CSV sheet link recipes' })).toHaveValue('sheet');
    await userEvent.click(box('All connectors'));
    await userEvent.click(box('All connectors'));
    expect(saved).toContain('csv-url');
    expect(saved).not.toContain('csv-url/sheet');
    expect(screen.queryByRole('textbox', { name: 'CSV sheet link recipes' })).toBeNull();
    expect(box('CSV sheet link')).toBeChecked();
  });

  it('a toggle on then off returns the original value', async () => {
    render(<Harness k="connectors" initial={['shopify']} />);
    await userEvent.click(box('Shopify'));
    expect(saved).toEqual([]);
    await userEvent.click(box('Shopify'));
    expect(saved).toEqual(['shopify']);
  });

  it('a value changed under a blank Limited field drops the blank', async () => {
    render(<Harness k="connectors" initial={['shopify']} />);
    await userEvent.click(screen.getAllByRole('checkbox', { name: 'Limited' })[0] as HTMLElement);
    expect(error).toBe('Name at least one recipe.');
    await userEvent.click(box('All connectors'));
    expect(error).toBeUndefined();
    await userEvent.click(box('All connectors'));
    expect(screen.queryByRole('textbox', { name: 'Shopify recipes' })).toBeNull();
  });

  it('shows the form error under the list', () => {
    render(
      <ValueField
        featureKey="connectors"
        draft={draftOf('connectors', ['shopify'])}
        onChange={() => {}}
        error="Use entries like csv-url."
      />,
    );
    const message = screen.getByText('Use entries like csv-url.');
    expect(message).toBeInTheDocument();
    expect(screen.getByRole('group', { name: 'Options' })).toHaveAccessibleDescription(
      'Use entries like csv-url.',
    );
    expect(message).toHaveAttribute('id', expect.stringMatching(/-error$/));
  });

  it('shows no error while a Limited line waits for its recipe', () => {
    render(
      <ValueField
        featureKey="connectors"
        draft={{ ...draftOf('connectors', ['shopify']), blank: true }}
        onChange={() => {}}
        error="Name at least one recipe."
      />,
    );
    expect(screen.queryByText('Name at least one recipe.')).toBeNull();
  });
});
