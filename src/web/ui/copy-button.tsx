import { Check, Copy } from 'lucide-react';
import { type ComponentProps, useEffect, useRef, useState } from 'react';
import { IconButton } from './icon-button.tsx';

/** The check holds this long, like Button's done state. */
const RESET_MS = 1500;

type Clipboarded = { clipboard: { writeText(value: string): Promise<void> } };

export interface CopyButtonProps {
  value: string;
  label?: string;
  className?: string;
  variant?: ComponentProps<typeof IconButton>['variant'];
}

export function CopyButton({ value, label = 'Copy', className, variant }: CopyButtonProps) {
  const [state, setState] = useState<'idle' | 'copied' | 'failed'>('idle');
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);

  async function copy() {
    try {
      // Typed locally: key-value.tsx renders on the Worker (/p), whose lib has no Clipboard.
      await (navigator as unknown as Clipboarded).clipboard.writeText(value);
      setState('copied');
    } catch {
      // Clipboard needs a secure context and permission; tell the user instead of failing silently.
      setState('failed');
    }
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setState('idle'), RESET_MS);
  }

  return (
    <>
      <IconButton
        label={state === 'copied' ? 'Copied' : label}
        size="sm"
        variant={variant}
        className={className}
        icon={
          state === 'copied' ? <Check aria-hidden className="wl-check" /> : <Copy aria-hidden />
        }
        onClick={copy}
      />
      <span role="status" className="sr-only">
        {state === 'copied' ? 'Copied' : state === 'failed' ? 'Copy failed' : ''}
      </span>
    </>
  );
}
