import { useQueryClient } from '@tanstack/react-query';
import { useRouter } from '@tanstack/react-router';
import { type MutableRefObject, useEffect, useRef, useState } from 'react';
import { ENTITY_ADAPTERS } from '../../../generated/lesson-adapters.ts';
import { LESSON_LOADERS } from '../../../generated/tour-loaders.ts';
import type { LessonContext, SetLessonProgress } from '../../../shared/contracts/tours.ts';
import {
  couldNotRemove,
  discarded as discardedCopy,
  kept as keptCopy,
  REHEARSAL_COPY,
} from '../../../shared/copy/rehearsal.ts';
import type { LessonDefinition } from '../../../shared/tours/lesson-types.ts';
import { useSession } from '../../lib/session.ts';
import { toast } from '../toaster.tsx';
import { Spotlight } from '../tour/engine/spotlight.tsx';
import { type Box, unionBox } from '../tour/engine/targets.ts';
import type { EntityAdapter } from './adapter.ts';
import { availableLessons, blockedNow, nextInPath, type Where } from './catalog.ts';
import { createLessonStore, type LessonEngine } from './create-store.ts';
import { setDock } from './dock-store.ts';
import { setKeysSince } from './entities/api-key.ts';
import { startInvites } from './entities/invite.ts';
import { startImports } from './entities/pass-import.ts';
import type { RouteRef } from './machine.ts';
import { LessonPanel } from './panel.tsx';
import { discardMade, keepMade, makeKit, markMade } from './practice-api.ts';
import { useSetLessonProgress } from './progress.ts';

export interface LessonRequest {
  lessonId: string;
  context: LessonContext | null;
  /** Stored progress, when the lesson comes back after a reload. */
  resume?: {
    step: number;
    chapter: number;
    version: number;
    context: LessonContext | null;
    /** The server's start of this run, in ms. */
    startedAt?: number | null;
  };
  /** Tells a restart of the same lesson from the one before. */
  nonce: number;
}

/** What the host calls: a tour pauses the lesson, and gives it back. */
export interface LessonControl {
  /** Pauses a lesson that is running; true when it did, so only that one is resumed. */
  pauseForTour(): boolean;
  resume(): void;
}

export interface LessonRuntimeProps {
  request: LessonRequest;
  /** Null on platform pages: no kit, no practice rows, no context. */
  orgId: string | null;
  where: Where;
  control: MutableRefObject<LessonControl | null>;
  startLesson(id: string): void;
  /** Closes the Rehearsal menu, so it never sits over the finish card. */
  closeMenu(): void;
  onEnd(nonce: number): void;
}

/** How long Show me keeps the ring on. */
export const RING_MS = 3000;
/** Slack for the server's clock against this one, so a key made just after the start is never dropped. */
const CLOCK_SKEW_MS = 60_000;
/** Phones: the panel starts folded to its pill. */
const PHONE = '(max-width: 639.98px)';

const warn = (code: string, err: unknown) => {
  // biome-ignore lint/suspicious/noConsole: the web has no client log; this is the one stable code
  console.warn(code, err);
};

async function loadAdapters(): Promise<Record<string, EntityAdapter>> {
  const out: Record<string, EntityAdapter> = {};
  await Promise.all(
    Object.entries(ENTITY_ADAPTERS).map(async ([kind, load]) => {
      out[kind] = (await load()).adapter;
    }),
  );
  return out;
}

/**
 * Runs one lesson: loads it, makes the kit its chapters need, builds the engine and shows the panel.
 * It loads as the `lesson` chunk, only when a lesson starts.
 */
export function LessonRuntime({
  request,
  orgId,
  where,
  control,
  startLesson,
  closeMenu,
  onEnd,
}: LessonRuntimeProps) {
  const router = useRouter();
  const userId = useSession().authed?.user.id ?? null;
  const qc = useQueryClient();
  const save = useSetLessonProgress();
  const [engine, setEngine] = useState<LessonEngine | null>(null);
  const [ring, setRing] = useState<Box | null>(null);
  const latest = useRef({ save, startLesson, closeMenu, onEnd, where, orgId, userId });
  latest.current = { save, startLesson, closeMenu, onEnd, where, orgId, userId };
  const ringTimer = useRef<ReturnType<typeof setTimeout>>(undefined);

  // biome-ignore lint/correctness/useExhaustiveDependencies: a lesson starts once per request; the rest is read from `latest`
  useEffect(() => {
    let alive = true;
    let eng: LessonEngine | null = null;
    const load = LESSON_LOADERS[request.lessonId as keyof typeof LESSON_LOADERS];
    let kitToasted = false;
    const failKit = (err: unknown) => {
      warn('lessons.kit_failed', err);
      if (!alive || kitToasted) return;
      kitToasted = true;
      toast.error(err, REHEARSAL_COPY.kitFailed);
    };
    const fail = (err: unknown, title: string) => {
      if (!alive) return;
      toast.error(err, title);
      latest.current.onEnd(request.nonce);
    };
    void (async () => {
      let def: LessonDefinition;
      let adapters: Record<string, EntityAdapter>;
      try {
        if (!load) throw new Error(`no lesson ${request.lessonId}`);
        [{ lesson: def }, adapters] = await Promise.all([load(), loadAdapters()]);
      } catch (err) {
        // biome-ignore lint/suspicious/noConsole: the web has no client log; this is the one stable code
        console.error('lessons.load_failed', request.lessonId, err);
        return fail(err, REHEARSAL_COPY.startFailed);
      }
      const kit: Record<string, string> = {};
      const need = async (chapter: number) => {
        const org = latest.current.orgId;
        const miss = (def.chapters[chapter]?.needs ?? []).filter((k) => !(k in kit));
        if (!org || miss.length === 0) return;
        Object.assign(kit, await makeKit(org, def.id, miss));
        // A list the person already has open was read before the kit existed.
        // A piece is named by its short kind (`session`); its adapter may carry a longer one (`scanning-session`).
        // The refetch is awaited: the first step looks for a control for only 1.5 s, so the list must be fresh by then.
        const refetches: Promise<void>[] = [];
        for (const piece of miss) {
          const short = piece.split(':')[0] ?? '';
          for (const [kind, adapter] of Object.entries(adapters))
            if (kind === short || kind.endsWith(`-${short}`))
              for (const queryKey of adapter.roots)
                refetches.push(qc.invalidateQueries({ queryKey }));
        }
        await Promise.all(refetches);
      };
      try {
        await need(request.resume?.chapter ?? 0);
      } catch (err) {
        return fail(err, REHEARSAL_COPY.kitFailed);
      }
      if (!alive) return;
      const current = (): RouteRef => {
        const m = router.state.matches.at(-1);
        return { id: m?.routeId ?? '', params: (m?.params ?? {}) as Record<string, string> };
      };
      eng = createLessonStore({
        qc,
        adapters,
        scope: () => (latest.current.orgId ? { orgId: latest.current.orgId } : null),
        route: {
          current,
          subscribe: (l) => router.subscribe('onResolved', l),
        },
        // A dev build lists blocked lessons, so it runs them.
        isBlocked: (until) => (import.meta.env.DEV ? false : blockedNow(until)),
        kit: () => kit,
        userId: () => latest.current.userId ?? undefined,
        save: (id: string, next: SetLessonProgress) => {
          latest.current.save(id, next);
          // The chapter just entered, and the one after it, so a step never waits for its pieces.
          void need(next.chapter + 1).catch((err) => failKit(err));
          void need(next.chapter).catch((err) => failKit(err));
        },
        upNext: (id) => {
          const next = nextInPath(id, availableLessons(latest.current.where));
          return next ? { id: next.id, title: next.title } : null;
        },
        navigate: (to) => void router.navigate({ to: to.id, params: to.params } as never),
        spotlight: (els) => {
          clearTimeout(ringTimer.current);
          setRing(unionBox(els));
          ringTimer.current = setTimeout(() => setRing(null), RING_MS);
        },
        onMade: (id, mark) => {
          const org = latest.current.orgId;
          return org ? markMade(org, id, mark.kind, mark.id) : Promise.resolve();
        },
        onMarkFailed: (_id, err) => {
          warn('lessons.mark_failed', err);
          if (alive) toast.error(err, REHEARSAL_COPY.markFailed, undefined, 'lesson-mark-failed');
        },
        onMarkSaved: () => toast.dismiss('lesson-mark-failed'),
        onKeep: (id) => {
          const org = latest.current.orgId;
          if (!org) return;
          keepMade(org, id).then(
            ({ kept }) => toast.success(keptCopy(kept)),
            (err) => toast.error(err, REHEARSAL_COPY.keepFailed),
          );
        },
        onDiscard: (id) => {
          const org = latest.current.orgId;
          if (!org) return;
          discardMade(org, id).then(
            (res) =>
              res.failed.length > 0
                ? toast.error(
                    new Error(couldNotRemove(res.failed.length)),
                    REHEARSAL_COPY.someStayed,
                  )
                : toast.success(discardedCopy(res.discarded)),
            (err) => toast.error(err, REHEARSAL_COPY.discardFailed),
          );
        },
        onStartNext: (_id, nextId) => {
          if (nextId) latest.current.startLesson(nextId);
        },
      });
      control.current = {
        pauseForTour: () => {
          const phase = eng?.getSnapshot()?.phase;
          if (!phase || phase === 'paused' || phase === 'finished') return false;
          eng?.actions.pause();
          return true;
        },
        resume: () => eng?.actions.resume(),
      };
      setEngine(eng);
      startImports(Boolean(request.resume));
      startInvites(Boolean(request.resume));
      setKeysSince(request.resume ? 0 : Date.now() - CLOCK_SKEW_MS);
      eng.start(def, { context: request.context, resume: request.resume });
      if (window.matchMedia?.(PHONE).matches) eng.actions.setCollapsed(true);
    })();
    return () => {
      alive = false;
      clearTimeout(ringTimer.current);
      control.current = null;
      eng?.stop();
      setDock({ active: null, step: null });
    };
  }, [request]);

  // The dock for page hooks, the end of the lesson, and the ring following the step.
  useEffect(() => {
    if (!engine) return;
    let seen = false;
    let finishedSeen = false;
    let at: string | null = null;
    const sync = () => {
      const v = engine.getSnapshot();
      if (!v) {
        setDock({ active: null, step: null });
        setRing(null);
        if (seen) latest.current.onEnd(request.nonce);
        return;
      }
      seen = true;
      if (v.phase === 'finished' && !finishedSeen) {
        finishedSeen = true;
        latest.current.closeMenu();
      }
      const step = v.step ? { n: v.step.n, of: v.step.of, title: v.step.title } : null;
      setDock({ active: v.lessonId, step });
      if (v.step?.id !== at) {
        at = v.step?.id ?? null;
        setRing(null);
      }
    };
    sync();
    return engine.subscribe(sync);
  }, [engine, request.nonce]);

  if (!engine) return null;
  return (
    <>
      <LessonPanel store={engine} />
      <Spotlight box={ring} hidden={false} scrim={false} />
    </>
  );
}
