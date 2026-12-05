import { useState } from 'react';
import type { z } from 'zod';
import type { SetupGuideSchema } from '@/shared/contracts/connection-setup.ts';
import { type InstructionStep, Instructions, RevealPanel } from '../../../ui/index.ts';
import {
  HeldSecret,
  type RotateSecretState,
  type SendResult,
  VerifyGuide,
} from '../../../ui/webhook-setup/index.ts';
import { SendCheck } from '../../../ui/webhook-setup/send-check.tsx';

type Guide = z.infer<typeof SetupGuideSchema>;
type Phase = 'idle' | 'sending' | 'delivered' | 'failed';

export const SECRET_ENV = 'PASSBOOK_WEBHOOK_SECRET';

/** Your server's steps: keep the secret, check each request, then send a test that ticks itself. */
function ServerSteps({
  endpointId,
  url,
  host,
  guide,
  canManage,
  zone,
  sendTest,
  onTested,
}: {
  endpointId: string;
  url: string;
  host: string;
  guide: Guide | undefined;
  canManage: boolean;
  zone: string;
  sendTest: () => Promise<SendResult>;
  onTested: (result: SendResult) => void;
}) {
  const [phase, setPhase] = useState<Phase>('idle');
  const [at, setAt] = useState<number>();
  const own = guide?.steps ?? [];
  const steps: InstructionStep[] = [
    {
      id: 'store',
      title: 'Store the signing secret',
      where: 'On your server',
      parts: [{ t: 'text', text: `Save it as ${SECRET_ENV}.` }],
    },
    ...own.map((s) => ({
      id: s.id,
      title: s.title,
      where: s.side === 'passbook' ? 'In PassBook' : 'On your server',
      parts: s.parts,
      verified: s.verified,
    })),
    {
      id: 'verify',
      title: "Check each request's signature",
      where: 'On your server',
      parts: [{ t: 'node', node: <VerifyGuide url={url} rules={own.length === 0} /> }],
    },
    {
      id: 'test',
      title: 'Test delivery',
      where: 'In PassBook',
      parts: [],
      check: {
        state: phase === 'delivered' ? 'ok' : phase === 'failed' ? 'failed' : 'waiting',
        label: 'Waiting for the test',
        at,
        live: (
          <SendCheck
            mode="send"
            host={host}
            canSend={canManage}
            title={false}
            send={sendTest}
            onChange={({ phase: next, result }) => {
              setPhase(next);
              if (next === 'delivered' && result) {
                setAt(Date.now());
                onTested(result);
              }
            }}
          />
        ),
      },
    },
  ];
  return (
    <>
      <h2 className="sr-only">Set up your server</h2>
      <h3 className="sr-only">Steps on your server</h3>
      <Instructions
        label="Steps on your server"
        steps={steps}
        storageKey={`wallet-outbound-setup:${endpointId}`}
        zone={zone}
      />
    </>
  );
}

export interface OutboundServerProps {
  endpointId: string;
  url: string;
  host: string;
  /** The secret PassBook just made, shown once. Absent on resume: a new one comes from a rotation. */
  secret: string | undefined;
  guide: Guide | undefined;
  canManage: boolean;
  zone: string;
  rotate: RotateSecretState;
  sendTest: () => Promise<SendResult>;
  onTested: (result: SendResult) => void;
}

/** The server phase: the secret once (or a new one on resume) over your server's steps. */
export function OutboundServer({ secret, rotate, ...rest }: OutboundServerProps) {
  const steps = <ServerSteps {...rest} />;
  if (secret)
    return (
      <RevealPanel
        zone={rest.zone}
        onceNote
        values={[
          {
            kind: 'secret',
            label: 'Signing secret',
            value: secret,
            copyLabel: 'Copy signing secret',
            filename: 'passbook-webhook-secret.txt',
          },
        ]}
      >
        {steps}
      </RevealPanel>
    );
  return (
    <div className="flex min-w-0 flex-col gap-6">
      <HeldSecret
        held={undefined}
        saved={false}
        onSaved={() => undefined}
        rotate={rotate}
        onRotated={() => rotate.reset()}
      />
      {steps}
    </div>
  );
}
