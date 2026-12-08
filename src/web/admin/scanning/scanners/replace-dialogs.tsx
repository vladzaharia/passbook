import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import type { Mode } from '@/shared/contracts/common.ts';
import { SCAN_REPLACE_COPY as COPY } from '@/shared/copy/scan-replace.ts';
import { isApiError } from '@/web/lib/errors.ts';
import { ConfirmDialog, Dialog, DialogContent, toast } from '@/web/ui/index.ts';
import { ModePill } from '@/web/ui/layout/mode-pill.tsx';
import { KeyedNote } from '../../tags/keyed-on.tsx';
import { type Pairing, PairingFace } from '../pairing-face.tsx';
import { scanningKeys } from '../queries.ts';
import { mintPairing, type PairingMint } from '../scanner-api.ts';
import {
  type ReplacementRow,
  type ReplaceOps,
  replacementName,
  revokeById,
} from './replace-api.ts';

interface Target {
  id: string;
  name: string;
  mode: Mode;
}

interface FaceProps {
  scanner: Target;
  title: string;
  pairing: Pairing;
  mint: PairingMint;
  onPaired?: () => void;
  onClose: () => void;
}

/** The pairing face in the same dialog shell as Pair. */
function FaceDialog({ scanner, title, pairing, mint, onPaired, onClose }: FaceProps) {
  return (
    <Dialog open onOpenChange={() => undefined}>
      <DialogContent
        size="lg"
        closeButton={false}
        title={
          <span className="inline-flex flex-wrap items-center gap-2">
            {title}
            <ModePill mode={scanner.mode} />
          </span>
        }
        onInteractOutside={(e) => e.preventDefault()}
        onEscapeKeyDown={(e) => e.preventDefault()}
      >
        <PairingFace
          scanner={scanner}
          pairing={pairing}
          mint={mint}
          onClose={onClose}
          onPaired={onPaired}
        />
      </DialogContent>
    </Dialog>
  );
}

/** Restore: a removed device pairs again. Straight to the code, or asks first after a replace found it removed. */
export function RestoreDialog({
  scanner,
  ask = false,
  onClose,
}: {
  scanner: Target;
  ask?: boolean;
  onClose: () => void;
}) {
  const client = useQueryClient();
  const [confirmed, setConfirmed] = useState(!ask);
  const said = useRef(false);
  const started = useRef(false);
  const [pairing, setPairing] = useState<Pairing>();
  useEffect(() => {
    if (!confirmed || started.current) return;
    started.current = true;
    mintPairing(scanner.id, { restore: true }).then(
      (p) => {
        setPairing(p);
        void client.invalidateQueries({ queryKey: scanningKeys.scanners });
      },
      (cause: unknown) => {
        toast.error(cause, COPY.couldNotRestore);
        onClose();
      },
    );
  }, [confirmed, scanner.id, client, onClose]);
  if (!confirmed) {
    return (
      <ConfirmDialog
        open
        onOpenChange={(o) => !o && !said.current && onClose()}
        title={COPY.restoreTitle(scanner.name)}
        description={COPY.removed(scanner.name)}
        confirmLabel={COPY.restore}
        onConfirm={() => {
          said.current = true;
          setConfirmed(true);
        }}
      />
    );
  }
  if (!pairing) return null;
  return (
    <FaceDialog
      scanner={scanner}
      title={COPY.restoreTitle(scanner.name)}
      pairing={pairing}
      mint={{ restore: true }}
      onClose={onClose}
    />
  );
}

type Phase =
  | { at: 'ask' }
  | { at: 'face'; row: ReplacementRow; pairing: Pairing }
  | { at: 'restore' };

/**
 * Replace: one confirm, then a copy of the device is made and given a code that names the old one.
 * The server removes the old device when the new one pairs. Closing before that removes the copy.
 */
export function ReplaceDialog({
  scanner,
  ops,
  onClose,
}: {
  scanner: Target;
  ops: ReplaceOps;
  onClose: () => void;
}) {
  const client = useQueryClient();
  const [phase, setPhase] = useState<Phase>({ at: 'ask' });
  const said = useRef(false);
  const sending = useRef(false);
  // The copy while it waits for its device; gone once paired.
  const live = useRef<string | null>(null);
  const refresh = () => client.invalidateQueries({ queryKey: scanningKeys.scanners });
  const drop = () => {
    const id = live.current;
    live.current = null;
    if (id)
      void revokeById(id).then(refresh, (cause: unknown) => toast.error(cause, COPY.couldNotDrop));
  };
  const dropRef = useRef(drop);
  dropRef.current = drop;
  const alive = useRef(true);
  // Leaving the page without Close still drops the unpaired copy, even one still being made.
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      dropRef.current();
    };
  }, []);

  const confirm = async () => {
    if (sending.current) return;
    sending.current = true;
    try {
      const row = await ops.create(replacementName(scanner.name));
      live.current = row.id;
      if (!alive.current) {
        drop();
        return;
      }
      try {
        const pairing = await mintPairing(row.id, { replaces: scanner.id });
        if (!alive.current) {
          drop();
          return;
        }
        said.current = true;
        setPhase({ at: 'face', row, pairing });
      } catch (cause) {
        drop();
        if (isApiError(cause) && cause.code === 'SCANNER_NOT_FOUND') {
          said.current = true;
          setPhase({ at: 'restore' });
          void refresh();
          return;
        }
        throw cause;
      }
    } finally {
      sending.current = false;
    }
  };

  const paired = () => {
    const id = live.current;
    live.current = null;
    void refresh();
    if (id)
      ops
        .rename(id, scanner.name)
        .then(refresh, (cause: unknown) => toast.error(cause, COPY.couldNotName));
  };
  const close = () => {
    drop();
    said.current = false;
    onClose();
  };

  if (phase.at === 'restore') return <RestoreDialog scanner={scanner} ask onClose={onClose} />;
  if (phase.at === 'face') {
    return (
      <FaceDialog
        scanner={phase.row}
        title={COPY.title(scanner.name)}
        pairing={phase.pairing}
        mint={{ replaces: scanner.id }}
        onPaired={paired}
        onClose={close}
      />
    );
  }
  return (
    <ConfirmDialog
      open
      onOpenChange={(o) => !o && !said.current && close()}
      title={COPY.title(scanner.name)}
      description={
        <>
          {COPY.line(scanner.name)}
          <KeyedNote deviceId={scanner.id} />
        </>
      }
      confirmLabel={COPY.confirm}
      onConfirm={confirm}
    />
  );
}
