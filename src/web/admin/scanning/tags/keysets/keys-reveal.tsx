import { Download } from 'lucide-react';
import { useEffect, useState } from 'react';
import { buttonVariants } from '@/web/ui/button-variants.ts';
import { type InstructionStep, Instructions, RevealPanel } from '@/web/ui/index.ts';
import type { MadeKeyset } from './api.ts';
import { SdmProfile } from './sdm-profile.tsx';

type Shown = MadeKeyset & { keys: NonNullable<MadeKeyset['keys']> };

/** Both keys as one text file, built in the browser; nothing of it is in the page text. */
function KeysDownload({ name, text }: { name: string; text: string }) {
  const [href, setHref] = useState<string>();
  useEffect(() => {
    const url = URL.createObjectURL(new Blob([text], { type: 'text/plain' }));
    setHref(url);
    return () => URL.revokeObjectURL(url);
  }, [text]);
  return (
    <a
      href={href}
      download={`${name}-keys.txt`}
      className={buttonVariants({ variant: 'outline', size: 'sm', className: 'w-fit' })}
    >
      <Download aria-hidden />
      Download keys
    </a>
  );
}

/** Generated keys shown once, and what to do with them. */
export function KeysReveal({ keyset }: { keyset: Shown }) {
  const { metaKey, fileKey } = keyset.keys;
  const steps: InstructionStep[] = [
    {
      id: 'save',
      title: 'Save the keys',
      where: 'In your password manager',
      parts: [
        {
          t: 'node',
          node: (
            <KeysDownload
              name={keyset.name}
              text={`Meta key: ${metaKey}\nFile key: ${fileKey}\n`}
            />
          ),
        },
        { t: 'text', text: 'You need them to program more tags.' },
      ],
    },
    {
      id: 'load',
      title: 'Load them into your tag writer',
      where: 'In your tag writer',
      parts: [
        { t: 'text', text: 'Use the meta key and file key above as the application keys.' },
        { t: 'node', node: <SdmProfile keyset={keyset} /> },
      ],
    },
    {
      id: 'test',
      title: 'Write a test tag',
      where: 'In PassBook',
      parts: [{ t: 'link', label: 'Open Tags', href: '/admin/scanning?tab=tags' }],
    },
  ];
  return (
    <RevealPanel
      onceNote
      values={[
        { kind: 'secret', label: 'Meta key', value: metaKey },
        { kind: 'secret', label: 'File key', value: fileKey },
      ]}
    >
      <Instructions
        label="After creating the keys"
        steps={steps}
        storageKey={`keyset-keys:${keyset.id}`}
      />
    </RevealPanel>
  );
}
