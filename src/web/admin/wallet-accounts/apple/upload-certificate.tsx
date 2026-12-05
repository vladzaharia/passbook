import { type InstructionStep, Instructions } from '@/web/ui/index.ts';
import { CertificateFields } from './certificate-fields.tsx';
import type { UploadDraft } from './upload-input.ts';

const REQUEST_URL = 'https://developer.apple.com/account/resources/certificates/add';

/** Making the .p12 happens in Keychain Access and Apple Developer: the form only takes the file. */
export const EXPORT_STEPS: readonly InstructionStep[] = [
  {
    id: 'request',
    title: 'Make a signing request',
    where: 'On your Mac',
    parts: [
      {
        t: 'path',
        items: [
          'Keychain Access',
          'Certificate Assistant',
          'Request a Certificate From a Certificate Authority',
        ],
      },
      { t: 'text', text: 'Choose Saved to disk.' },
    ],
  },
  {
    id: 'create',
    title: 'Create the certificate',
    where: 'In Apple Developer',
    parts: [
      { t: 'link', label: 'Open Certificates', href: REQUEST_URL },
      { t: 'path', items: ['Pass Type ID Certificate', 'Your pass type ID'] },
      { t: 'text', text: 'Upload the request, then download the .cer.' },
    ],
  },
  {
    id: 'keychain',
    title: 'Add it to your keychain',
    where: 'On your Mac',
    parts: [{ t: 'text', text: 'Open the .cer file.' }],
  },
  {
    id: 'export',
    title: 'Export the .p12',
    where: 'On your Mac',
    parts: [
      { t: 'path', items: ['Keychain Access', 'My Certificates', 'Pass Type ID'] },
      { t: 'text', text: 'Select it with its key, then File › Export Items. Set a password.' },
    ],
  },
];

export function CertificateStep({
  draft,
  errors,
  patch,
}: {
  draft: UploadDraft;
  errors: Record<string, string | undefined>;
  patch: (p: Partial<UploadDraft>) => void;
}) {
  return (
    <>
      {draft.mode === 'p12' ? (
        <Instructions label="Export the certificate" steps={EXPORT_STEPS} />
      ) : (
        <Instructions label="Get the certificate" steps={EXPORT_STEPS.slice(0, 3)} />
      )}
      <CertificateFields draft={draft} errors={errors as Record<string, string>} patch={patch} />
    </>
  );
}
