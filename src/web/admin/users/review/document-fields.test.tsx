import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, expect, it, vi } from 'vitest';
import type { CorrectionField } from '@/shared/contracts/person-corrections.ts';
import { installDomShims } from '@/web/lib/test-utils.tsx';
import { Button } from '@/web/ui/index.ts';
import { type DocumentRead, DocumentReadSchema } from './document-read.ts';
import { ReviewForm } from './review-form.tsx';

installDomShims();
const card: DocumentRead = {
  kind: 'licence',
  fullName: 'Alex Example',
  issuingCountry: 'CAN',
  birthDate: '2000-02-29',
  expiryDate: '2031-08-03',
  address: {
    line1: '1 Example',
    city: 'Montréal',
    region: 'QC',
    postalCode: 'H0H 0H0',
    country: 'CA',
  },
  fields: [
    { code: 'DAQ', label: 'Document number', value: 'CARD-TEST' },
    { code: 'DBB', label: 'Birth date', value: '2000-02-29' },
  ],
};
let read: DocumentRead;
const capture = vi.hoisted(() => vi.fn());
vi.mock('./capture.tsx', () => ({
  Capture: (props: { onDocument: (value: DocumentRead) => void; printed?: string }) => {
    capture(props.printed);
    return <Button onClick={() => props.onDocument(read)}>Read test document</Button>;
  },
}));
vi.mock('./passport-support.ts', () => ({
  usePassportWorker: () => ({ worker: {}, reset: vi.fn() }),
}));

beforeEach(() => {
  read = card;
  capture.mockClear();
});

async function review(fields: CorrectionField[], passport = false) {
  const submit = vi.fn();
  const user = userEvent.setup();
  const mount = (caseId: string) => (
    <ReviewForm
      submit={submit}
      request={{
        caseId,
        fields,
        revision: 3,
        state: 'pending',
        expiresAt: 2_000_000_000_000,
        reviewUntil: 2_000_000_000_000,
      }}
      userId="subject"
      verifyCapture={async () => true}
    />
  );
  const { rerender } = render(mount('case-1'));
  await user.click(screen.getByRole('combobox'));
  await user.click(screen.getByRole('option', { name: passport ? 'Passport' : 'Government ID' }));
  await user.click(screen.getByRole('button', { name: /with consent/ }));
  await user.click(screen.getByRole('button', { name: 'Read test document' }));
  const approve = screen.getByRole('button', { name: 'Approve' });
  const until = (value: string) =>
    fireEvent.change(
      screen.getByLabelText(passport ? 'Passport expiry' : 'Evidence valid until (UTC)'),
      { target: { value } },
    );
  async function check() {
    await user.click(screen.getByLabelText('I matched the holder to this account'));
    await user.click(
      screen.getByLabelText(
        passport && fields.includes('full_name')
          ? 'I checked every detail with the holder, including printed accents and punctuation'
          : 'I checked these details with the holder and the original',
      ),
    );
  }
  return { submit, user, approve, until, check, replace: () => rerender(mount('case-2')) };
}

it('wraps imported values without putting line breaks into a name or address', async () => {
  const { user } = await review(['full_name', 'address']);
  const fullName = screen.getByLabelText('Full name');
  expect(fullName).toHaveAttribute('maxlength', '160');
  expect(fullName).toHaveAttribute('spellcheck', 'false');
  await user.click(fullName);
  await user.keyboard('{Enter}');
  expect(fullName).toHaveValue(card.fullName);
  fireEvent.change(fullName, { target: { value: 'Alex\r\nExample' } });
  expect(fullName).toHaveValue('Alex Example');
  const street = screen.getByLabelText('Street address');
  fireEvent.change(street, { target: { value: '1 Example\nRoad' } });
  expect(street).toHaveValue('1 Example Road');
  expect(street).toHaveAttribute('maxlength', '120');
});

it('exposes other fields only on request and applies exactly the owner’s selection', async () => {
  const { user, submit, approve, until, check } = await review(['full_name', 'address']);
  expect(screen.queryByText('CARD-TEST')).toBeNull();
  const details = screen.getByRole('button', { name: 'Document fields (2)' });
  await user.click(details);
  expect(screen.getByText('CARD-TEST')).toBeVisible();
  expect(screen.getByText('2000-02-29')).toBeVisible();
  await user.click(details);
  expect(screen.queryByText('CARD-TEST')).toBeNull();
  expect(screen.queryByLabelText('Scanned birth date')).toBeNull();
  expect(screen.getByLabelText('Full name')).toHaveValue(card.fullName);
  expect(screen.getByLabelText('City')).toHaveValue('Montréal');
  until('2031-08-04');
  await check();
  expect(approve).toBeDisabled();
  until('2031-08-03');
  await check();
  expect(approve).toBeEnabled();
  fireEvent.change(screen.getByLabelText('Unit'), { target: { value: '3B' } });
  expect(approve).toBeDisabled();
  await check();
  await user.click(approve);
  expect(submit).toHaveBeenCalledExactlyOnceWith({
    decision: 'approve',
    expectedUserId: 'subject',
    expectedRevision: 3,
    observedFullName: card.fullName,
    observedAddress: { ...card.address, line2: '3B' },
    evidenceExpiresAt: Date.parse('2031-08-03'),
    source: 'government_id',
    holderMatched: true,
    originalReviewed: true,
  });
});

it('clears document values, expiry and checks on a new case or a discarded scan', async () => {
  const { user, approve, until, check, replace } = await review(['mailing_address', 'birth_date']);
  expect(screen.getByLabelText('Scanned birth date')).toHaveAttribute('readonly');
  expect(screen.getByLabelText('City')).toHaveValue('Montréal');
  expect(screen.queryByLabelText('Full name')).toBeNull();
  until('2031-08-01');
  await check();
  expect(approve).toBeEnabled();
  await user.click(screen.getByRole('button', { name: 'Clear scan' }));
  expect(screen.getByLabelText('Birth date')).toHaveValue('');
  expect(screen.getByLabelText('City')).toHaveValue('');
  expect(screen.getByLabelText('Evidence valid until (UTC)')).toHaveValue('');
  expect(approve).toBeDisabled();
  await user.click(screen.getByRole('button', { name: /with consent/ }));
  await user.click(screen.getByRole('button', { name: 'Read test document' }));
  await user.click(screen.getByRole('button', { name: /Document fields/ }));
  expect(screen.getByText('CARD-TEST')).toBeVisible();
  replace();
  expect(screen.queryByText('CARD-TEST')).toBeNull();
  expect(screen.getByLabelText('City')).toHaveValue('');
  expect(screen.getByLabelText('Birth date')).toHaveValue('');
});

it('never guesses the century or silently accepts a shortened passport name', async () => {
  read = {
    ...card,
    kind: 'passport',
    truncated: true,
    expiryDate: undefined,
    expiryYYMMDD: '310803',
    birthDate: undefined,
  };
  const { approve, until, check, user, submit } = await review(['full_name'], true);
  expect(capture).toHaveBeenCalledWith('');
  expect(screen.getByLabelText('Full name')).toHaveValue('');
  expect(screen.queryByLabelText('Birth date')).toBeNull();
  await user.type(screen.getByLabelText('Full name'), 'Alex Example');
  until('2031-03-08');
  await check();
  expect(approve).toBeDisabled();
  until('2031-08-03');
  await check();
  await user.click(approve);
  expect(submit.mock.calls[0]?.[0]).toMatchObject({ observedFullName: 'Alex Example' });
  expect(submit.mock.calls[0]?.[0]).not.toHaveProperty('observedDate');
});

it('rejects raw data, multiline or repeated field codes at the worker boundary', () => {
  for (const extra of [
    { image: 'data:' },
    { mrz: 'test' },
    { fields: [...card.fields, ...card.fields] },
    { fields: [{ code: 'DBB', value: 'A\nB', label: 'Date' }] },
    { birthDate: '2001-02-29' },
  ]) {
    expect(DocumentReadSchema.safeParse({ ...card, ...extra }).success).toBe(false);
  }
  expect(DocumentReadSchema.safeParse(card).success).toBe(true);
});
it('keeps an attended birth date request limited to the date and expiry', async () => {
  const { user, approve } = await review(['birth_date']);
  expect(screen.queryByRole('button', { name: /Document fields/ })).toBeNull();
  expect(screen.getByLabelText('Scanned birth date')).toHaveValue('2000-02-29');
  expect(screen.queryByText('CARD-TEST')).toBeNull();
  await user.click(screen.getByRole('button', { name: 'Clear scan' }));
  expect(approve).toBeDisabled();
});

it('requires confirmation of each address if only one was encoded', async () => {
  const { approve, until, check } = await review(['address', 'mailing_address']);
  const [street, mailing] = screen.getAllByLabelText('Street address');
  expect(street).toHaveValue('1 Example');
  expect(mailing).toHaveValue('');
  expect(mailing).toHaveAttribute('aria-invalid', 'true');
  expect(screen.getByText('Check the street address.')).toBeVisible();
  expect(screen.getByText('Check the city.')).toBeVisible();
  expect(screen.getByText('Enter a two-letter country code.')).toBeVisible();
  until('2031-08-01');
  await check();
  expect(approve).toBeDisabled();
});

it('requires the printed passport spelling to be checked again after editing', async () => {
  read = { ...card, kind: 'passport', expiryDate: undefined, expiryYYMMDD: '310803' };
  const { approve, until, check, user, submit } = await review(['full_name'], true);
  const original = screen.getByLabelText(
    'I checked every detail with the holder, including printed accents and punctuation',
  );
  const holder = screen.getByLabelText('I matched the holder to this account');
  expect(screen.getByLabelText('Full name')).toHaveValue('Alex Example');
  until('2031-08-03');
  await check();
  expect(approve).toBeEnabled();
  fireEvent.change(screen.getByLabelText('Full name'), { target: { value: 'Émile Smith-Jones' } });
  expect(original).not.toBeChecked();
  expect(holder).not.toBeChecked();
  expect(approve).toBeDisabled();
  await check();
  await user.click(approve);
  expect(submit.mock.calls[0]?.[0]).toMatchObject({ observedFullName: 'Émile Smith-Jones' });
});

it('shows missing address errors only after capture and clears them as fields are filled', async () => {
  read = { ...card, address: undefined };
  const user = userEvent.setup();
  render(
    <ReviewForm
      request={{
        caseId: 'case',
        fields: ['address'],
        revision: 3,
        state: 'pending',
        expiresAt: 2_000_000_000_000,
        reviewUntil: 2_000_000_000_000,
      }}
      userId="subject"
      verifyCapture={async () => true}
      submit={vi.fn()}
    />,
  );
  expect(screen.queryByText('Check the street address.')).toBeNull();
  await user.click(screen.getByRole('combobox'));
  await user.click(screen.getByRole('option', { name: 'Government ID' }));
  await user.click(screen.getByRole('button', { name: /with consent/ }));
  await user.click(screen.getByRole('button', { name: 'Read test document' }));
  for (const label of ['Street address', 'City', 'Country code']) {
    expect(screen.getByLabelText(label)).toHaveAttribute('aria-invalid', 'true');
  }
  fireEvent.change(screen.getByLabelText('Street address'), { target: { value: '1 Example' } });
  fireEvent.change(screen.getByLabelText('City'), { target: { value: 'Montréal' } });
  fireEvent.change(screen.getByLabelText('Country code'), { target: { value: 'CA' } });
  expect(screen.queryByText('Check the street address.')).toBeNull();
  expect(screen.queryByText('Check the city.')).toBeNull();
  expect(screen.queryByText('Enter a two-letter country code.')).toBeNull();
});

it('rechecks evidence if midnight passes between confirmation and approval', async () => {
  const { approve, until, check, submit } = await review(['full_name']);
  const fixed = vi.spyOn(Date, 'now').mockReturnValue(Date.parse('2031-07-31T23:57:20Z'));
  try {
    until('2031-08-01');
    await check();
    expect(approve).toBeEnabled();
    fixed.mockReturnValue(Date.parse('2031-08-01T00:00:00Z'));
    fireEvent.click(approve);
    expect(submit).not.toHaveBeenCalled();
    expect(approve).toBeDisabled();
  } finally {
    fixed.mockRestore();
  }
});
