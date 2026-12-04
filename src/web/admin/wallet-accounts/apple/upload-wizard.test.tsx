import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { ApiError } from '@/web/lib/errors.ts';
import { json, problem, renderApp } from '@/web/lib/test-utils.tsx';
import { certificateFault } from './upload-faults.ts';

const page = () => json({ items: [], nextCursor: null });

function codeError(code: string) {
  return new ApiError({ status: 422, code, detail: `${code} detail` });
}

describe('certificateFault', () => {
  it('puts each certificate code on the field that fixes it', () => {
    const at = (code: string, mode: 'p12' | 'pem') =>
      Object.keys((certificateFault(codeError(code), mode) as ApiError).fields);
    expect(at('KEY_MISMATCH', 'pem')).toEqual(['privateKeyPem']);
    expect(at('KEY_MISMATCH', 'p12')).toEqual(['pkcs12Base64']);
    expect(at('PEM_INVALID', 'pem')).toEqual(['certificatePem']);
    expect(at('CERT_EXPIRED', 'p12')).toEqual(['pkcs12Base64']);
    expect(at('P12_UNREADABLE', 'p12')).toEqual(['pkcs12Password']);
    expect(at('P12_LEGACY', 'p12')).toEqual(['pkcs12Base64']);
    expect(at('CERT_NOT_PASS_TYPE', 'pem')).toEqual(['certificatePem']);
    expect(at('CERT_CHAIN_INVALID', 'p12')).toEqual(['pkcs12Base64']);
    expect(at('KEY_ENCRYPTED', 'pem')).toEqual(['privateKeyPem']);
    expect(at('KEY_FORMAT', 'p12')).toEqual(['pkcs12Base64']);
  });

  it('leaves other errors and field errors as they are', () => {
    const other = codeError('RATE_LIMITED');
    expect(certificateFault(other, 'p12')).toBe(other);
    const fielded = new ApiError({ status: 422, code: 'KEY_MISMATCH', fields: { label: 'x' } });
    expect(certificateFault(fielded, 'p12')).toBe(fielded);
  });
});

describe('upload wizard', () => {
  it('walks the .p12 export and sends a server code back to the certificate step', async () => {
    await renderApp('/admin/identities', {
      session: 'admin',
      handlers: {
        '/api/v1/wallet-identities': page,
        '/api/v1/identities': (_u, init) =>
          init?.method === 'POST'
            ? problem(422, 'P12_UNREADABLE', 'Wrong password or unreadable file.')
            : json({ items: [], nextCursor: null }),
      },
    });
    const ui = userEvent.setup();
    await screen.findByText('No identities');
    await ui.click(screen.getByRole('button', { name: 'Upload' }));
    const dialog = await screen.findByRole('dialog');
    await ui.type(within(dialog).getByLabelText(/^Label/), 'Acme');
    await ui.click(within(dialog).getByRole('button', { name: 'Next' }));

    const list = await within(dialog).findByRole('list', { name: 'Export the certificate' });
    expect(within(list).getAllByRole('listitem')).toHaveLength(4);
    expect(within(list).getByText('In Apple Developer')).toBeInTheDocument();
    await ui.click(within(dialog).getByRole('radio', { name: 'PEM certificate and key' }));
    const pem = await within(dialog).findByRole('list', { name: 'Get the certificate' });
    expect(within(pem).getAllByRole('listitem')).toHaveLength(3);
    await ui.click(within(dialog).getByRole('radio', { name: '.p12 file' }));

    await ui.upload(
      dialog.querySelector('input[type=file]') as HTMLInputElement,
      new File([new Uint8Array(10)], 'acme.p12'),
    );
    await ui.click(within(dialog).getByRole('button', { name: 'Next' }));
    expect(within(dialog).getByRole('region', { name: 'Certificate' })).toHaveTextContent(
      'acme.p12',
    );
    await ui.click(within(dialog).getByRole('button', { name: 'Upload identity' }));
    expect(
      await within(dialog).findByText('Wrong password or unreadable file.'),
    ).toBeInTheDocument();
    await waitFor(() =>
      expect(within(dialog).getByRole('heading', { name: 'Add the certificate' })).toBeVisible(),
    );
  });
});
