import * as DialogPrimitive from '@radix-ui/react-dialog';
import { useEffect, useRef, useSyncExternalStore } from 'react';
import { STEP_UP_COPY } from '@/shared/copy/step-up.ts';
import { cn } from '../lib/cn.ts';
import {
  dismissStepUp,
  elevationLeftMs,
  formatCountdown,
  runStepUpRetry,
  type StepUpPhase,
  stepUpSessionPort,
  stepUpState,
  subscribeStepUp,
} from '../lib/step-up.ts';
import { restoreDraft } from '../lib/step-up-draft.ts';
import { consumeStepUpReturn, startStepUpSignIn } from '../lib/step-up-window.ts';
import { Buddy } from './art/buddy.tsx';
import { KeyArt } from './art/key.tsx';
import { Button } from './button.tsx';
import { HostedCard } from './hosted-card.tsx';
import { LessonHost } from './lesson/host.ts';
import { DIALOG_ACTIONS, DIALOG_PANEL, DialogOverlay } from './overlay.tsx';
import { useNow } from './rel-time.tsx';
import { StepUpBand, StepUpFacts } from './step-up-parts.tsx';

type Shown = Exclude<StepUpPhase, 'idle'>;

/** The buddy takes part in each state: holds the key to ask, listens while the window is open, cheers, or is sorry. */
function StepUpBuddy({ phase, breakGlass }: { phase: Shown; breakGlass: boolean }) {
  switch (phase) {
    case 'asked':
      return (
        <Buddy
          size="lg"
          at="end"
          {...(breakGlass ? { mood: 'flat' as const } : {})}
          prop={<KeyArt size="sm" />}
        />
      );
    case 'waiting':
      return <Buddy size="lg" at="end" mood="curious" scene="listen" />;
    case 'confirmed':
      return <Buddy size="lg" at="end" mood="happy" scene="cheer" />;
    case 'failed':
      return <Buddy size="lg" at="end" mood="sad" scene="sorry" />;
    default:
      return <Buddy size="lg" at="end" mood="curious" scene="sorry" />;
  }
}

/**
 * "Confirm it's you": mounted once at the root; any API call answered STEP_UP_REQUIRED opens it.
 * One frame for every state (fixed line height, Cancel and the primary in the same slots), a bottom
 * sheet under 640 px (`size="sheet"`: always, for the scanner's narrow screens), above any dialog it was opened from. The caller's retry runs only on the
 * Confirmed primary: one click, never automatic.
 */
export function StepUpDialog({ size = 'auto' }: { size?: 'auto' | 'sheet' }) {
  const state = useSyncExternalStore(subscribeStepUp, stepUpState);
  const { phase } = state;
  const now = useNow(1000, phase === 'confirmed');
  const primary = useRef<HTMLButtonElement>(null);
  const close = useRef<HTMLButtonElement>(null);
  // Back from Polaris ID: put the typed fields back, once.
  useEffect(() => {
    consumeStepUpReturn();
    return restoreDraft(`${window.location.pathname}${window.location.search}`);
  }, []);
  // Focus follows the state: the primary on open and on every change, except Confirmed (it arrives in
  // the background, so a stray Enter must not run the retry): there it is Close.
  useEffect(() => {
    if (phase === 'confirmed') close.current?.focus();
    else if (phase !== 'idle') primary.current?.focus();
  }, [phase]);
  if (phase === 'idle') return null;
  const copy = STEP_UP_COPY.states[phase];
  const breakGlass = state.signInUrl.startsWith('/auth/breakglass');
  const primaryLabel =
    phase === 'asked'
      ? breakGlass
        ? STEP_UP_COPY.states.asked.primaryBreakGlass
        : STEP_UP_COPY.states.asked.primary
      : phase === 'confirmed'
        ? (state.retry?.label ?? STEP_UP_COPY.states.confirmed.primary)
        : STEP_UP_COPY.states[phase].primary;
  const session = stepUpSessionPort()?.read();
  const known = session?.authenticated === true;
  const origin = breakGlass ? window.location.host : STEP_UP_COPY.facts.polaris;
  const validText = formatCountdown(elevationLeftMs(session, now));
  const onPrimary = () => {
    if (phase === 'confirmed') void runStepUpRetry();
    else startStepUpSignIn();
  };
  return (
    <DialogPrimitive.Root open onOpenChange={(open) => !open && dismissStepUp()}>
      <DialogPrimitive.Portal>
        {/* Above every dialog or sheet it was opened from. */}
        <DialogOverlay className="step-up-scrim z-[60]" />
        <DialogPrimitive.Content
          role="alertdialog"
          data-step-up={phase}
          onOpenAutoFocus={(e) => {
            e.preventDefault();
            primary.current?.focus();
          }}
          onInteractOutside={(e) => e.preventDefault()}
          className={cn(
            DIALOG_PANEL,
            'step-up-panel z-[70] outline-none sm:max-w-sm',
            // A sheet at every width: undo the centring DIALOG_PANEL applies from 640 up.
            size === 'sheet' &&
              'sm:inset-x-0 sm:top-auto sm:bottom-0 sm:left-0 sm:mx-auto sm:max-h-[calc(100dvh-env(safe-area-inset-top)-1rem)] sm:w-full sm:translate-x-0 sm:translate-y-0 sm:rounded-b-none sm:rounded-t-xl sm:border-b-0 sm:pb-[env(safe-area-inset-bottom)]',
          )}
        >
          <StepUpBand
            phase={phase}
            breakGlass={breakGlass}
            leftMs={elevationLeftMs(session, now)}
            known={known}
          />
          <HostedCard
            size="dialog"
            state={`step-up-${phase}`}
            scene={<StepUpBuddy key={phase} phase={phase} breakGlass={breakGlass} />}
            title={
              <DialogPrimitive.Title asChild>
                <span>{copy.title}</span>
              </DialogPrimitive.Title>
            }
            lede={
              <DialogPrimitive.Description asChild>
                {/* Two lines tall in every state, so nothing moves between them. */}
                <span className="line-clamp-2 block min-h-10">{copy.line}</span>
              </DialogPrimitive.Description>
            }
          >
            <StepUpFacts
              phase={phase}
              label={state.label}
              email={session?.authenticated ? session.user.primaryEmail : undefined}
              origin={origin}
              validText={validText}
              known={known}
            />
            <div className={cn(DIALOG_ACTIONS, 'min-h-9')}>
              <Button ref={close} variant="outline" onClick={dismissStepUp}>
                {phase === 'confirmed' ? STEP_UP_COPY.close : STEP_UP_COPY.cancel}
              </Button>
              <Button
                ref={primary}
                onClick={onPrimary}
                className="focus-visible:shadow-elevation-1"
              >
                {primaryLabel}
              </Button>
            </div>
          </HostedCard>
          <LessonHost />
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}
