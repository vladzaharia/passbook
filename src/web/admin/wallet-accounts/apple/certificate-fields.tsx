import { useEffect, useRef } from 'react';
import { FileDrop, FormField, Input, SegmentedControl, Textarea } from '@/web/ui/index.ts';
import { MAX_P12_BYTES, type UploadDraft, type UploadMode } from './upload-input.ts';

/** Format switch plus the .p12 or PEM inputs, shared by upload and rotate. */
export function CertificateFields({
  draft,
  errors,
  patch,
  autoFocus,
}: {
  draft: UploadDraft;
  errors: Record<string, string>;
  patch: (p: Partial<UploadDraft>) => void;
  /** The format choice takes focus when the dialog opens. */
  autoFocus?: boolean;
}) {
  const format = useRef<HTMLDivElement>(null);
  // The kit control has no autoFocus: focus the chosen segment once on mount.
  // biome-ignore lint/correctness/useExhaustiveDependencies: mount only
  useEffect(() => {
    if (autoFocus) format.current?.querySelector<HTMLElement>('[aria-checked=true]')?.focus();
  }, []);
  return (
    <>
      <div ref={format}>
        <SegmentedControl<UploadMode>
          label="Format"
          value={draft.mode}
          onValueChange={(mode) => patch({ mode })}
          options={[
            { value: 'p12', label: '.p12 file' },
            { value: 'pem', label: 'PEM', title: 'PEM certificate and key' },
          ]}
        />
      </div>
      {draft.mode === 'p12' ? (
        <>
          <div>
            <FileDrop
              art="certificate"
              accept=".p12,.pfx"
              maxBytes={MAX_P12_BYTES}
              label={draft.p12 ? draft.p12.name : 'Choose a .p12 file'}
              invalid={Boolean(errors.p12 || errors.pkcs12Base64)}
              onFiles={([file]) => patch({ p12: file })}
            />
            {errors.p12 || errors.pkcs12Base64 ? (
              <p role="alert" className="mt-1.5 text-xs text-danger">
                {errors.p12 ?? errors.pkcs12Base64}
              </p>
            ) : null}
          </div>
          <FormField label="Password" error={errors.pkcs12Password}>
            {(p) => (
              <Input
                {...p}
                type="password"
                autoComplete="off"
                value={draft.p12Password}
                onChange={(e) => patch({ p12Password: e.target.value })}
              />
            )}
          </FormField>
        </>
      ) : (
        <>
          <FormField label="Certificate (PEM)" error={errors.certificatePem}>
            {(p) => (
              <Textarea
                {...p}
                className="font-mono text-xs"
                spellCheck={false}
                value={draft.certificatePem}
                onChange={(e) => patch({ certificatePem: e.target.value })}
              />
            )}
          </FormField>
          <FormField label="Private key (PEM)" error={errors.privateKeyPem}>
            {(p) => (
              <Textarea
                {...p}
                className="font-mono text-xs"
                spellCheck={false}
                autoComplete="off"
                value={draft.privateKeyPem}
                onChange={(e) => patch({ privateKeyPem: e.target.value })}
              />
            )}
          </FormField>
        </>
      )}
    </>
  );
}
