import { KeyRound, ScanLine, ShieldCheck } from 'lucide-react';
import { type FormEvent, type Ref, useEffect, useId, useRef, useState } from 'react';
import { LEGAL_LINKS_TEXT } from '../../../shared/copy/legal-links.ts';
import { SCAN_COPY, scanLine } from '../../../shared/copy/scan.ts';
import { Button, buttonVariants } from '../../ui/button.tsx';
import { CodeField } from '../../ui/code-field.tsx';
import { Label } from '../../ui/label.tsx';
import { UI_COPY } from '../ui/copy.ts';
import { StageCard } from '../ui/stage-card.tsx';
import { MANAGER_SIGN_IN_HREF } from './pair-qr.ts';
import { PairScan } from './pair-scan.tsx';

const PAIR_LENGTH = 10;

/** Pair this device: the pairing code (10 Crockford characters, 5 and 5) typed or scanned. */
export function PairView({
  onPair,
  onScan,
  error,
  busy,
  inputRef,
  onAdmin,
  adminWho,
  hasPolarisSession = false,
  initialCode = '',
}: {
  onPair: (code: string) => void;
  /** Opens the camera to read a pairing QR. */
  onScan?: () => void;
  error?: string | null;
  busy?: boolean;
  inputRef?: Ref<HTMLInputElement>;
  onAdmin?: () => void;
  /** Who the admin scan would use: their name or email. */
  adminWho?: string | null | undefined;
  /** A Polaris ID session exists: Manager sign-in has nothing to add. */
  hasPolarisSession?: boolean;
  /** A code whose preview failed (a link, refused or offline), so Pair can be pressed again. */
  initialCode?: string;
}) {
  const id = useId();
  const [code, setCode] = useState(initialCode.slice(0, PAIR_LENGTH));
  const [scanning, setScanning] = useState(false);
  const wasScanning = useRef(false);
  useEffect(() => {
    // Back from the camera, the keyboard goes to the code field.
    if (wasScanning.current && !scanning) document.getElementById(id)?.focus();
    wasScanning.current = scanning;
  }, [scanning, id]);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (code.length === PAIR_LENGTH) onPair(code);
  };
  const b = SCAN_COPY.boot;
  return (
    <StageCard
      state="unpaired"
      title={b.pairTitle}
      testId="scan-pair"
      lineError={error ?? undefined}
    >
      {scanning ? (
        <PairScan
          onCode={(found) => {
            setScanning(false);
            setCode(found);
            onPair(found);
          }}
          onCancel={() => setScanning(false)}
        />
      ) : (
        <form onSubmit={submit} className="flex flex-col gap-4" noValidate>
          <div className="flex flex-col gap-2">
            <Label htmlFor={id}>{b.pairLabel}</Label>
            <div data-testid="pair-code">
              <CodeField
                id={id}
                value={code}
                onChange={setCode}
                length={PAIR_LENGTH}
                group={5}
                alphabet="crockford"
                inputRef={inputRef}
                invalid={Boolean(error)}
              />
            </div>
          </div>
          <Button
            type="submit"
            size="lg"
            className="w-full"
            loading={busy}
            disabled={code.length < PAIR_LENGTH}
          >
            {SCAN_COPY.actions.pair}
          </Button>
          <Button
            type="button"
            variant="secondary"
            size="lg"
            className="w-full"
            onClick={() => (onScan ? onScan() : setScanning(true))}
          >
            <ScanLine aria-hidden />
            {UI_COPY.scanPairingCode}
          </Button>
        </form>
      )}
      {scanning ? null : onAdmin ? (
        <div className="flex flex-col gap-3">
          <p className="scan-boot-divider">or</p>
          <Button
            variant="secondary"
            size="lg"
            className="w-full"
            iconStart={<ShieldCheck aria-hidden />}
            onClick={onAdmin}
          >
            Scan as Admin
          </Button>
          {adminWho ? (
            <p className="scan-card-line text-center">{scanLine(b.adminAs, { who: adminWho })}</p>
          ) : null}
        </div>
      ) : hasPolarisSession ? null : (
        <div className="flex flex-col gap-3">
          <p className="scan-boot-divider">or</p>
          <a
            className={`${buttonVariants({ variant: 'secondary', size: 'lg' })} w-full`}
            href={MANAGER_SIGN_IN_HREF}
          >
            <KeyRound aria-hidden />
            {UI_COPY.managerSignIn}
          </a>
        </div>
      )}
      {scanning ? null : (
        <p
          className="scan-card-line flex flex-wrap justify-center gap-x-4 text-center"
          data-testid="pair-legal"
        >
          {LEGAL_LINKS_TEXT.map((line) => (
            <span className="whitespace-nowrap" key={line}>
              {line.replace('https://', '')}
            </span>
          ))}
        </p>
      )}
    </StageCard>
  );
}
