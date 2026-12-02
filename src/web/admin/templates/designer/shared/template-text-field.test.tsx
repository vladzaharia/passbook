import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import type { ScanText } from '@/passkit/template/scan-display/schema.ts';
import '../../../../lib/test-utils.tsx';
import { manifest, passJson } from '../scan/scan-fields-test-fixtures.ts';
import { ScanTextField } from './template-text-field.tsx';

async function openAdvanced(user: ReturnType<typeof userEvent.setup>, label: string) {
  await user.click(screen.getByRole('button', { name: `More for ${label}` }));
  await user.click(screen.getByRole('menuitem', { name: 'Advanced expression' }));
}

function Harness({
  initial,
  onValue,
}: {
  initial: ScanText;
  onValue?: (v: ScanText | undefined) => void;
}) {
  const [value, setValue] = useState<ScanText | undefined>(initial);
  return (
    <ScanTextField
      label="Label"
      value={value}
      audienceRole="desk"
      manifest={manifest}
      mergeKey="scan:r:label"
      onChange={(v) => {
        onValue?.(v);
        setValue(v);
      }}
    />
  );
}

describe('one-field text editor', () => {
  it('inserts at the caret, types after the chip and removes it with Backspace', async () => {
    const user = userEvent.setup();
    const seen = vi.fn();
    render(<Harness initial="Seat " onValue={seen} />);
    const input = screen.getByRole('textbox', { name: 'Label' }) as HTMLInputElement;
    await user.click(input);
    await user.keyboard('{Home}{ArrowRight}{ArrowRight}');
    await user.click(screen.getByRole('combobox', { name: /Add field to Label/ }));
    await user.click(screen.getByRole('option', { name: /inputs tier/i }));
    expect(seen).toHaveBeenLastCalledWith('Se{{inputs.tier}}at ');
    await user.keyboard('X');
    expect(seen).toHaveBeenLastCalledWith('Se{{inputs.tier}}Xat ');
    await user.keyboard('{Backspace}{Backspace}');
    expect(seen).toHaveBeenLastCalledWith('Seat ');
    expect(screen.queryByRole('button', { name: 'Field Tier' })).not.toBeInTheDocument();
  });

  it('formats a chip in its popover and keeps the saved string', async () => {
    const user = userEvent.setup();
    const seen = vi.fn();
    render(<Harness initial="{{inputs.quantity}} left" onValue={seen} />);
    await user.click(screen.getByRole('button', { name: 'Field Quantity' }));
    await user.click(screen.getByRole('combobox', { name: 'Format' }));
    await user.click(screen.getByRole('option', { name: 'Count' }));
    expect(seen).toHaveBeenLastCalledWith('{{inputs.quantity|count}} left');
    expect(screen.getByRole('button', { name: 'Field Quantity' })).toHaveTextContent('Count');
  });

  it('shows the plural switch only with a number field', async () => {
    const user = userEvent.setup();
    const seen = vi.fn();
    render(<Harness initial="{{inputs.tier}}" onValue={seen} />);
    expect(screen.queryByRole('switch')).not.toBeInTheDocument();
    cleanup();
    render(<Harness initial="{{inputs.quantity}} left" onValue={seen} />);
    await user.click(screen.getByRole('switch', { name: /Singular \/ plural/ }));
    expect(seen).toHaveBeenLastCalledWith({
      count: '',
      one: '{{inputs.quantity}} left',
      other: '{{inputs.quantity}} left',
    });
  });

  it('shows a placeholder, never the raw path', () => {
    render(<Harness initial="" />);
    expect(screen.getByPlaceholderText('Text or + Field')).toBeInTheDocument();
    cleanup();
    render(<Harness initial="{{inputs.quantity}}" />);
    expect(screen.queryByText(/inputs/)).not.toBeInTheDocument();
  });

  it('applies an advanced expression', async () => {
    const user = userEvent.setup();
    const seen = vi.fn();
    render(<Harness initial="Hi" onValue={seen} />);
    await openAdvanced(user, 'Label');
    const box = screen.getByLabelText('Label expression');
    await user.clear(box);
    await user.type(box, 'Hi {{{{inputs.tier|upper}}');
    await user.click(screen.getByRole('button', { name: 'Apply expression' }));
    expect(seen).toHaveBeenLastCalledWith('Hi {{inputs.tier|upper}}');
  });
});

describe('saved strings', () => {
  it.each([
    'Seat',
    '{{inputs.quantity}}',
    '{{inputs.quantity|count}} of {{inputs.quantity|money}}',
    'Hi {{holder.name}}!',
    '{{inputs.tier}}{{inputs.tier|upper}}',
    '',
  ])('shows %j as text and chips and saves it unchanged', async (saved) => {
    const user = userEvent.setup();
    const seen = vi.fn();
    render(<Harness initial={saved} onValue={seen} />);
    const chips = saved.split('{{').length - 1;
    expect(screen.queryAllByRole('button', { name: /^Field / })).toHaveLength(chips);
    expect(screen.queryByText(/\{\{|inputs\./)).not.toBeInTheDocument();
    const last = screen.getAllByRole('textbox').at(-1) as HTMLElement;
    await user.click(last);
    await user.keyboard('!{Backspace}');
    expect(seen).toHaveBeenLastCalledWith(saved);
  });
});

describe('scan binding fields', () => {
  it('inserts tokens, disables private choices and removes a token with Backspace', async () => {
    const user = userEvent.setup();
    const changed = vi.fn();
    function Example() {
      const [value, setValue] = useState<ScanText | undefined>('Hello ');
      return (
        <ScanTextField
          label="Greeting"
          value={value}
          manifest={manifest}
          passJson={passJson}
          audienceRole="desk"
          mergeKey="scan:r:greeting"
          onChange={(v, merge) => {
            changed(v, merge);
            setValue(v);
          }}
        />
      );
    }
    render(<Example />);
    await user.click(screen.getByRole('combobox', { name: /Add field to Greeting/ }));
    expect(screen.getByRole('option', { name: /inputs phone Number/i })).toHaveAttribute(
      'aria-disabled',
      'true',
    );
    await user.click(screen.getByRole('option', { name: /inputs tier/i }));
    expect(changed).toHaveBeenLastCalledWith('Hello {{inputs.tier}}', undefined);
    const token = screen.getByRole('button', { name: 'Field Tier' });
    token.focus();
    await user.keyboard('{Backspace}');
    expect(changed).toHaveBeenLastCalledWith('Hello ', undefined);
  });

  it('keeps the literal focused and retains the later duplicate token when the first is removed', async () => {
    const user = userEvent.setup();
    const changed = vi.fn();
    function Example() {
      const [value, setValue] = useState<ScanText | undefined>(
        'Hello {{inputs.quantity}} and {{inputs.quantity}}!',
      );
      return (
        <ScanTextField
          label="Greeting"
          value={value}
          manifest={manifest}
          mergeKey="scan:r:greeting"
          onChange={(next, merge) => {
            changed(next, merge);
            setValue(next);
          }}
        />
      );
    }
    render(<Example />);
    const literal = screen.getByRole('textbox', { name: 'Greeting' }) as HTMLInputElement;
    const tokens = screen.getAllByRole('button', { name: 'Field Quantity' });
    expect(tokens).toHaveLength(2);
    const first = tokens[0] as HTMLElement;
    const later = tokens[1] as HTMLElement;
    expect(first).not.toBe(later);

    literal.focus();
    literal.setSelectionRange(literal.value.length, literal.value.length);
    await user.keyboard('again ');
    expect(screen.getByRole('textbox', { name: 'Greeting' })).toBe(literal);
    expect(literal).toHaveFocus();
    expect(changed).toHaveBeenLastCalledWith(
      'Hello again {{inputs.quantity}} and {{inputs.quantity}}!',
      'scan:r:greeting',
    );
    const tokensAfterEdit = screen.getAllByRole('button', { name: 'Field Quantity' });
    expect(tokensAfterEdit[0]).toBe(first);
    expect(tokensAfterEdit[1]).toBe(later);

    await user.click(screen.getAllByRole('button', { name: 'Field Quantity' })[0] as HTMLElement);
    await user.click(screen.getByRole('button', { name: 'Remove Quantity' }));
    expect(changed).toHaveBeenLastCalledWith('Hello again  and {{inputs.quantity}}!', undefined);
    expect(screen.getByRole('button', { name: 'Field Quantity' })).toBe(later);
    expect(first).not.toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: 'Greeting' })).toBe(literal);
  });

  it('discards an open advanced draft when its audience loses access', async () => {
    const user = userEvent.setup();
    const { rerender } = render(
      <ScanTextField
        label="Title"
        value="{{inputs.tier}}"
        manifest={manifest}
        audienceRole="desk"
        mergeKey="scan:title"
        onChange={vi.fn()}
      />,
    );
    await openAdvanced(user, 'Title');
    expect(screen.getByLabelText('Title expression')).toHaveValue('{{inputs.tier}}');
    rerender(
      <ScanTextField
        label="Title"
        value="{{inputs.tier}}"
        manifest={manifest}
        audienceRole="door"
        mergeKey="scan:title"
        onChange={vi.fn()}
      />,
    );
    expect(screen.queryByLabelText('Title expression')).not.toBeInTheDocument();
    await openAdvanced(user, 'Title');
    expect(screen.getByLabelText('Title expression')).toHaveValue('');
    expect(screen.getByRole('button', { name: 'Field Unavailable field' })).toBeInTheDocument();
  });

  it('arrow keys stop in a hidden text run between chips', async () => {
    const user = userEvent.setup();
    render(<Harness initial="{{inputs.tier}}person@example.test{{inputs.tier}}" />);
    const [first, second] = screen.getAllByRole('button', { name: 'Field Tier' });
    first?.focus();
    await user.keyboard('{ArrowRight}');
    const hidden = screen.getByText(/Hidden text/).parentElement;
    expect(hidden?.closest('span[tabindex]')).toHaveFocus();
    await user.keyboard('{ArrowRight}');
    expect(second).toHaveFocus();
    await user.keyboard('{ArrowLeft}{ArrowLeft}');
    expect(first).toHaveFocus();
  });

  it.each(['person@example.test', '{"secret":"data"}'])(
    'hides unsafe literal text while retaining the source',
    async (source) => {
      const user = userEvent.setup();
      const changed = vi.fn();
      render(
        <ScanTextField
          label="Message"
          value={source}
          manifest={manifest}
          mergeKey="scan:message"
          onChange={changed}
        />,
      );
      expect(screen.queryByDisplayValue(source)).not.toBeInTheDocument();
      expect(screen.getByText(/Hidden text/)).toBeInTheDocument();
      expect(changed).not.toHaveBeenCalled();
      await openAdvanced(user, 'Message');
      expect(screen.getByLabelText('Message expression')).toHaveValue('');
      await user.click(screen.getByRole('button', { name: 'Replace Message text' }));
      expect(changed).toHaveBeenCalledWith('', undefined);
    },
  );

  it('limits title fields and preserves plural forms while editing', () => {
    const changed = vi.fn();
    const value = {
      count: '{{inputs.quantity}}',
      one: '# visit',
      other: '# visits',
      zero: 'No visits',
    };
    render(
      <ScanTextField
        label="Title"
        value={value}
        manifest={manifest}
        mergeKey="scan:title"
        allowedPaths={['holder.name', 'holder.firstName']}
        allowFormats={false}
        onChange={changed}
      />,
    );
    fireEvent.change(screen.getByLabelText('Singular'), { target: { value: '# entry' } });
    expect(changed).toHaveBeenLastCalledWith({ ...value, one: '# entry' }, 'scan:title:one');
    expect(value.one).toBe('# visit');
    expect(screen.queryByRole('combobox', { name: /Format/ })).not.toBeInTheDocument();
  });

  it('says why a contact detail is refused and accepts dates, times and ranges', () => {
    const changed = vi.fn();
    render(
      <ScanTextField
        label="Note"
        value="Hello"
        manifest={manifest}
        mergeKey="scan:note"
        onChange={changed}
      />,
    );
    const input = screen.getByLabelText('Note');
    fireEvent.change(input, { target: { value: 'Mail ada@example.com' } });
    expect(changed).not.toHaveBeenCalled();
    expect(input).toBeInvalid();
    expect(screen.getByText('Remove contact details, links or private text.')).toBeVisible();
    fireEvent.change(input, { target: { value: 'Valid until 2026-11-30' } });
    expect(changed).toHaveBeenLastCalledWith('Valid until 2026-11-30', 'scan:note');
    expect(screen.queryByText(/Remove contact details/)).not.toBeInTheDocument();
    for (const text of ['Doors 18.00 - 23.00', 'Season 2025-2026', 'Open 30.11.2026'])
      fireEvent.change(input, { target: { value: text } });
    expect(changed).toHaveBeenLastCalledWith('Open 30.11.2026', 'scan:note');
    fireEvent.change(input, { target: { value: 'Use {{x' } });
    expect(screen.getByText('Add fields with + Field.')).toBeVisible();
  });
});
