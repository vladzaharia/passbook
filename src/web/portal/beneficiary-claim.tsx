import { useEffect, useRef, useState } from 'react';
import type { BeneficiaryCardPasses } from '@/shared/contracts/carriers.ts';
import type { SeatPreview } from '@/shared/contracts/pass-beneficiaries.ts';
import { conditionText } from '@/shared/copy/profile-sharing.ts';
import { useSession } from '../lib/session.ts';
import {
  Button,
  Card,
  CardBody,
  CardHeader,
  FormDialog,
  FormField,
  Input,
  toast,
} from '../ui/index.ts';
import { claimSeat, guestCardPasses, seatPreview } from './holder-api.ts';
import { HolderCardsPanel } from './holder-cards.tsx';
import { Sharing } from './sharing/profile-sharing.tsx';

function ClaimDialog({ userId, close }: { userId: string; close: (claimedPass?: string) => void }) {
  const [code, setCode] = useState('');
  const [seat, setSeat] = useState<SeatPreview | null>(null);
  const request = useRef<AbortController | null>(null);
  useEffect(() => () => request.current?.abort(), []);
  async function submit() {
    request.current?.abort();
    const run = new AbortController();
    request.current = run;
    if (!seat) {
      const preview = await seatPreview(userId, code.trim(), run.signal);
      if (!run.signal.aborted) setSeat(preview);
      return;
    }
    const claimed = await claimSeat(userId, seat, run.signal, code.trim());
    if (run.signal.aborted || !claimed) return;
    if (
      claimed.passId !== seat.passId ||
      claimed.beneficiarySlot !== seat.beneficiarySlot ||
      claimed.ownerGeneration !== seat.ownerGeneration ||
      claimed.mode !== 'test'
    )
      throw new Error('Check the invitation again.');
    toast.success('Test seat claimed');
    close(claimed.passId);
  }
  return (
    <FormDialog
      open
      title={seat ? 'Claim Test seat' : 'Test invitation'}
      onOpenChange={(open) => !open && close()}
      submitLabel={seat ? 'Enable Test profile and claim' : 'Review invitation'}
      onSubmit={submit}
    >
      {seat ? (
        <>
          <p className="break-all text-sm">{seat.beneficiarySlot}</p>
          {seat.conditions?.map((condition) => (
            <p className="text-sm" key={conditionText(condition)}>
              {conditionText(condition)}
            </p>
          ))}
        </>
      ) : (
        <FormField label="Invitation code">
          {(props) => (
            <Input
              {...props}
              required
              value={code}
              autoComplete="off"
              spellCheck={false}
              maxLength={128}
              onChange={(e) => setCode(e.target.value)}
            />
          )}
        </FormField>
      )}
    </FormDialog>
  );
}

function GuestCards({ userId }: { userId: string }) {
  const [list, setList] = useState<BeneficiaryCardPasses>();
  const [selected, setSelected] = useState<string>();
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const run = new AbortController();
    void guestCardPasses(userId, run.signal).then(
      (rows) => {
        if (!run.signal.aborted) setList(rows);
      },
      () => {
        if (!run.signal.aborted) setFailed(true);
      },
    );
    return () => run.abort();
  }, [userId]);
  if (failed) return <p role="alert">Cards unavailable</p>;
  if (!list) return <p role="status">Loading</p>;
  if (!list.length) return <p>No invited passes</p>;
  return (
    <div className="flex min-w-0 flex-col gap-2">
      {list.map((pass) => (
        <div key={pass.passId} className="flex min-w-0 flex-col gap-2">
          <Button
            variant="outline"
            size="sm"
            className="max-w-full truncate"
            aria-expanded={selected === pass.passId}
            onClick={() => setSelected(selected === pass.passId ? undefined : pass.passId)}
          >
            {pass.name} · {pass.organization}
          </Button>
          {selected === pass.passId ? (
            <HolderCardsPanel userId={userId} passId={pass.passId} canAdd />
          ) : null}
        </div>
      ))}
    </div>
  );
}

function ClaimCard({ userId }: { userId: string }) {
  const [open, setOpen] = useState(false);
  const [show, setShow] = useState(false);
  const [claimed, setClaimed] = useState<string>();
  return (
    <Card>
      <CardHeader title="Test invitations" />
      <CardBody className="flex flex-col gap-3">
        <div className="flex flex-wrap gap-2">
          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              setClaimed(undefined);
              setOpen(true);
            }}
          >
            Claim a seat
          </Button>
          <Button variant="outline" size="sm" aria-expanded={show} onClick={() => setShow(!show)}>
            Guest cards
          </Button>
        </div>
        {show ? <GuestCards userId={userId} /> : null}
        {claimed ? (
          <Sharing key={claimed} userId={userId} passId={claimed} atAddition embedded />
        ) : null}
        {open ? (
          <ClaimDialog
            userId={userId}
            close={(passId) => {
              setClaimed(passId);
              setOpen(false);
              setShow(false);
            }}
          />
        ) : null}
      </CardBody>
    </Card>
  );
}

export function BeneficiaryClaim({ userId }: { userId: string }) {
  const { authed } = useSession();
  if (authed?.amr !== 'oidc' || authed.user.id !== userId) return null;
  return <ClaimCard key={userId} userId={userId} />;
}
