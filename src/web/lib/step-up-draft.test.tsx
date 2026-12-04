import { render, screen, waitFor } from '@testing-library/react';
import { useId, useState } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { restoreDraft, saveDraft } from './step-up-draft.ts';

function Form() {
  const [slug, setSlug] = useState('');
  const [secret, setSecret] = useState('');
  const [ref, setRef] = useState('');
  return (
    <form>
      <input
        data-draft
        aria-label="Organization slug"
        value={slug}
        onChange={(e) => setSlug(e.target.value)}
      />
      <input
        aria-label="Webhook secret"
        value={secret}
        onChange={(e) => setSecret(e.target.value)}
      />
      <input type="password" aria-label="Passphrase" />
      <input aria-label="Reference" value={ref} onChange={(e) => setRef(e.target.value)} />
    </form>
  );
}

/** Like the kit's FormField: a generated id, a label, no name. `shifted` changes the generated id. */
function Spacer() {
  useId();
  return null;
}
function LabelledForm({ shifted }: { shifted: boolean }) {
  return (
    <>
      {shifted ? <Spacer /> : null}
      <UrlForm />
    </>
  );
}
function UrlForm() {
  const id = useId();
  const [url, setUrl] = useState('');
  return (
    <form>
      <label htmlFor={id}>URL</label>
      <input data-draft id={id} value={url} onChange={(e) => setUrl(e.target.value)} />
    </form>
  );
}

afterEach(() => sessionStorage.clear());

describe('step-up draft', () => {
  it('puts marked fields back into a controlled form once, and never keeps an unmarked one', async () => {
    const first = render(<Form />);
    const slug = screen.getByLabelText('Organization slug') as HTMLInputElement;
    const secret = screen.getByLabelText('Webhook secret') as HTMLInputElement;
    // Typing, as the browser does it.
    for (const [el, value] of [
      [slug, 'henrys'],
      [secret, 'whsec_1'],
      [screen.getByLabelText('Reference') as HTMLInputElement, 'ref-9'],
    ] as const) {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(el, value);
      el.dispatchEvent(new Event('input', { bubbles: true }));
    }
    saveDraft('/admin/o/o1/settings');
    const kept = sessionStorage.getItem('passbook:step-up:/admin/o/o1/settings') ?? '';
    expect(kept).not.toContain('whsec');
    expect(kept).not.toContain('ref-9');
    first.unmount();

    render(<Form />);
    restoreDraft('/admin/o/o1/settings');
    await waitFor(() =>
      expect((screen.getByLabelText('Organization slug') as HTMLInputElement).value).toBe('henrys'),
    );
    expect((screen.getByLabelText('Webhook secret') as HTMLInputElement).value).toBe('');
    // Once: the draft is gone.
    expect(sessionStorage.getItem('passbook:step-up:/admin/o/o1/settings')).toBeNull();
  });

  it('matches a field by its label when its generated id differs on the next load', async () => {
    const first = render(<LabelledForm shifted={false} />);
    const before = screen.getByLabelText('URL') as HTMLInputElement;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(
      before,
      'https://hooks.example.com/a',
    );
    before.dispatchEvent(new Event('input', { bubbles: true }));
    saveDraft('/admin/connections/new');
    first.unmount();

    render(<LabelledForm shifted />);
    restoreDraft('/admin/connections/new');
    await waitFor(() =>
      expect((screen.getByLabelText('URL') as HTMLInputElement).value).toBe(
        'https://hooks.example.com/a',
      ),
    );
  });

  it('keeps nothing for another route', () => {
    render(<Form />);
    restoreDraft('/elsewhere');
    expect((screen.getByLabelText('Organization slug') as HTMLInputElement).value).toBe('');
  });
});
