import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { useState } from 'react';
import { BADGE_WIZARD_COPY as COPY } from '@/shared/copy/badge-wizard.ts';
import { BADGE_SETUP_COPY, SCAN_BADGE_COPY } from '@/shared/copy/scan-badges.ts';
import { normaliseSetupCode } from '@/shared/print-code.ts';
import {
  ConfirmDialog,
  QueryFailed,
  SkeletonRows,
  StateView,
  toast,
  WizardFrame,
  type WizardStaged,
} from '../../ui/index.ts';
import { myPassQuery } from '../api.ts';
import { badgeNotMe, myBadgesKey, myBadgesQuery, setFirstPin } from './api.ts';
import { BadgeStep } from './badge-step.tsx';
import {
  type MyBadge,
  pinFailure,
  resumeStep,
  type StepId,
  stepAfter,
  stepBefore,
} from './derive.ts';
import { heldCode, spendHeldCode } from './held-code.ts';
import { SetupBar } from './setup-bar.tsx';
import { AppStep } from './step-app.tsx';
import { CodeStep, PinStep } from './step-code-pin.tsx';
import { DoneStep } from './step-done.tsx';
import { WalletStep } from './step-wallet.tsx';

const PIN_FORM = 'badge-pin-form';
const IDS: readonly StepId[] = ['badge', 'code', 'pin', 'wallet', 'app', 'done'];

/** `/account/badges/setup?badge=<id>`: the badge's own set-up, from its first unmet step. */
export function BadgeSetupPage({ badgeId }: { badgeId: string }) {
  const query = useQuery(myBadgesQuery);
  const badge = query.data?.items.find((b) => b.badgeId === badgeId);
  if (query.isPending) return <SkeletonRows rows={3} />;
  if (query.isError) {
    return <QueryFailed error={query.error} subject="badge" onRetry={() => query.refetch()} />;
  }
  if (!badge) {
    return <StateView state="empty" art="passes" title={COPY.badgeNotFound} />;
  }
  return <Setup key={badge.badgeId} badge={badge} />;
}

function Setup({ badge }: { badge: MyBadge }) {
  const navigate = useNavigate();
  const qc = useQueryClient();
  const [code, setCode] = useState(() => heldCode(badge.badgeId) ?? '');
  const [pin, setPin] = useState('');
  const [again, setAgain] = useState('');
  const [step, setStep] = useState<StepId>(() => resumeStep(badge, code !== ''));
  const [error, setError] = useState<string>();
  const [pinSet, setPinSet] = useState(badge.pinSet);
  const [appSeen, setAppSeen] = useState(false);
  const [asking, setAsking] = useState(false);
  const pass = useQuery(myPassQuery(badge.passId));
  const hasCode = code !== '';
  const walletOk = pass.data?.inWallet === true || badge.onboarding?.hasTag === true;

  const go = (to: StepId) => {
    setError(undefined);
    setStep(to);
  };
  const save = useMutation({
    mutationFn: setFirstPin,
    onSuccess: async (res) => {
      spendHeldCode();
      setCode('');
      setPin('');
      setAgain('');
      setPinSet(!res.dryRun);
      toast.success(res.dryRun ? BADGE_SETUP_COPY.testBadge : BADGE_SETUP_COPY.pinSetDone);
      await qc.invalidateQueries({ queryKey: myBadgesKey });
      go('wallet');
    },
    onError: (e) => {
      const f = pinFailure(e, Date.now(), badge.timeZone);
      setPin('');
      setAgain('');
      setError(f.line);
      setStep(f.step);
    },
  });
  const notMe = useMutation({
    mutationFn: () => badgeNotMe({ staffId: badge.staffId, badgeId: badge.badgeId }),
    onSuccess: () => {
      toast.success(BADGE_SETUP_COPY.notMeDone);
      return qc.invalidateQueries({ queryKey: myBadgesKey });
    },
    onError: (e) => toast.error(e, COPY.notMeFailed),
  });

  const claimOrOff = !badge.active || badge.onboarding?.next === 'claim';
  const submitPin = () => {
    if (!/^\d{6}$/.test(pin)) return setError(COPY.pinShort);
    if (pin !== again) return setError(COPY.pinMismatch);
    const setupCode = normaliseSetupCode(code);
    if (!setupCode) return go('code');
    setError(undefined);
    save.mutate({ staffId: badge.staffId, badgeId: badge.badgeId, setupCode, pin });
  };
  const next = () => {
    if (step === 'done') return void navigate({ to: '/' });
    if (step === 'code' && !normaliseSetupCode(code)) return setError(COPY.codeShort);
    if (step === 'app') setAppSeen(true);
    go(stepAfter(step, badge, hasCode));
  };
  const back = stepBefore(step, badge, hasCode);

  const headings = {
    ...COPY.headings,
    done: complete(pinSet, walletOk) ? BADGE_SETUP_COPY.doneReady : BADGE_SETUP_COPY.doneAlmost,
  };
  const index = IDS.indexOf(step);
  const wizard: WizardStaged<StepId> = {
    steps: IDS.map((id, i) => ({
      id,
      title: BADGE_SETUP_COPY.steps[i] ?? id,
      heading: headings[id],
      state: i === index ? 'current' : i < index ? 'done' : 'todo',
    })),
    mode: 'create',
    index,
    id: step,
    last: step === 'done',
    finishing: false,
    motion: { key: index, direction: 1 },
    formError: undefined,
    go: () => undefined,
  };
  const checks = [
    { id: 'badge', label: BADGE_SETUP_COPY.claimed, ok: !claimOrOff },
    { id: 'pin', label: BADGE_SETUP_COPY.pinTitle, ok: pinSet },
    { id: 'wallet', label: BADGE_SETUP_COPY.walletTitle, ok: walletOk },
    { id: 'app', label: BADGE_SETUP_COPY.appTitle, ok: appSeen },
  ] satisfies { id: StepId; label: string; ok: boolean }[];

  return (
    <>
      <WizardFrame
        title={COPY.title}
        wizard={wizard}
        onCancel={() => {
          spendHeldCode();
          void navigate({ to: '/' });
        }}
        bar={
          <SetupBar
            id={step}
            canNotMe={pinSet && badge.mode !== 'test'}
            canBack={back !== null}
            blocked={step === 'badge' && claimOrOff}
            busy={save.isPending}
            onBack={() => back && go(back)}
            onNext={next}
            onSkip={() => {
              if (step === 'app') setAppSeen(true);
              go(stepAfter(step, badge, hasCode));
            }}
            onNotMe={() => setAsking(true)}
            formId={PIN_FORM}
          />
        }
      >
        {step === 'badge' ? <BadgeStep badge={badge} /> : null}
        {step === 'code' ? <CodeStep code={code} onCode={setCode} error={error} /> : null}
        {step === 'pin' ? (
          <PinStep
            pin={pin}
            again={again}
            onPin={setPin}
            onAgain={setAgain}
            error={error}
            formId={PIN_FORM}
            onSubmit={submitPin}
          />
        ) : null}
        {step === 'wallet' ? <WalletStep passId={badge.passId} badgeId={badge.badgeId} /> : null}
        {step === 'app' ? <AppStep badgeId={badge.badgeId} /> : null}
        {step === 'done' ? (
          <DoneStep checks={checks} onFix={go} complete={complete(pinSet, walletOk)} />
        ) : null}
      </WizardFrame>
      <ConfirmDialog
        open={asking}
        onOpenChange={setAsking}
        title={`${SCAN_BADGE_COPY.notMe}?`}
        description={COPY.notMeAsk}
        confirmLabel={SCAN_BADGE_COPY.notMe}
        destructive
        onConfirm={async () => {
          await notMe.mutateAsync();
        }}
      />
    </>
  );
}

const complete = (pinSet: boolean, walletOk: boolean) => pinSet && walletOk;
