import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import '../lib/test-utils.tsx';
import { FormField } from './field.tsx';
import { InfoTip } from './info-tip.tsx';
import { Input } from './input.tsx';

describe('FormField', () => {
  it('marks a required field for assistive tech only, with no asterisk', () => {
    render(
      <FormField label="Name" required>
        {(p) => <Input {...p} />}
      </FormField>,
    );
    const input = screen.getByRole('textbox', { name: 'Name' });
    expect(input).toHaveAttribute('aria-required', 'true');
    expect(document.querySelector('[data-field]')?.textContent).not.toContain('*');
    expect(screen.queryByText('Optional')).toBeNull();
  });

  it('says Optional beside the label, outside the control name', () => {
    render(
      <FormField label="Email" optional>
        {(p) => <Input {...p} />}
      </FormField>,
    );
    expect(screen.getByText('Optional')).toBeTruthy();
    expect(screen.getByRole('textbox', { name: 'Email' })).not.toHaveAttribute('aria-required');
  });

  it('puts an InfoTip beside the label, so the control keeps its plain name', () => {
    render(
      <FormField
        label="Message"
        info={<InfoTip label="About the message">Shown on the pass.</InfoTip>}
      >
        {(p) => <Input {...p} />}
      </FormField>,
    );
    expect(screen.getByRole('textbox', { name: 'Message' })).toBeTruthy();
    const tip = screen.getByRole('button', { name: 'About the message' });
    expect(tip.closest('label')).toBeNull();
  });

  it('points the control at the error in place of the help', () => {
    render(
      <FormField label="Name" help="Shown to holders" error="Enter a name">
        {(p) => <Input {...p} />}
      </FormField>,
    );
    const input = screen.getByRole('textbox', { name: 'Name' });
    expect(input).toHaveAttribute('aria-invalid', 'true');
    expect(input).toHaveAccessibleDescription('Enter a name');
    expect(screen.queryByText('Shown to holders')).toBeNull();
  });
});
