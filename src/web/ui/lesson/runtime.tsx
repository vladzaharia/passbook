import { useQueryClient } from '@tanstack/react-query';
import { useRouter } from '@tanstack/react-router';
import { type MutableRefObject, useEffect, useRef, useState } from 'react';
import { ENTITY_ADAPTERS } from '../../../generated/lesson-adapters.ts';
import { LESSON_LOADERS } from '../../../generated/tour-loaders.ts';
import type { LessonContext, SetLessonProgress } from '../../../shared/contracts/tours.ts';
import type { LessonDefinition } from '../../../shared/tours/lesson-types.ts';
import { toast } from '../toaster.tsx';
import { Spotlight } from '../tour/engine/spotlight.tsx';
import { type Box, unionBox } from '../tour/engine/targets.ts';
import type { EntityAdapter } from './adapter.ts';
import { availableLessons, blockedNow, nextInPath, type Where } from './catalog.ts';
import { createLessonStore, type LessonEngine } from './create-store.ts';
import { setDock } from './dock-store.ts';
import type { RouteRef } from './machine.ts';
import { LessonPanel } from './panel.tsx';
import { discardMade, keepMade, makeKit, markMade } from './practice-api.ts';
import { useSetLessonProgress } from './progress.ts';

export interface LessonRequest {
  lessonId: string;
  context: LessonContext | null;
  /** Stored progress, when the lesson comes back after a reload. */
  resume?: { step: number; chapter: number; version: number; context: LessonContext | null };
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
  onEnd(nonce: number): void;
}

/** How long Show me keeps the ring on. */
export const RING_MS = 3000;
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
  onEnd,
}: LessonRuntimeProps) {
  const router = useRouter();
  const qc = useQueryClient();
  const save = useSetLessonProgress();
  const [engine, setEngine] = useState<LessonEngine | null>(null);
  const [ring, setRing] = useState<Box | null>(null);
  const latest = useRef({ save, startLesson, onEnd, where, orgId });
  latest.current = { save, startLesson, onEnd, where, orgId };
  const ringTimer = useRef<ReturnType<typeof setTimeout>>(undefined);

  // biome-ignore lint/correctness/useExhaustiveDependencies: a lesson starts once per request; the rest is read from `latest`
  useEffect(() => {
    let alive = true;
    let eng: LessonEngine | null = null;
    const load = LESSON_LOADERS[request.lessonId as keyof typeof LESSON_LOADERS];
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
        return fail(err, 'Could not start the lesson');
      }
      const kit: Record<string, string> = {};
      const need = async (chapter: number) => {
        const org = latest.current.orgId;
        const miss = (def.chapters[chapter]?.needs ?? []).filter((k) => !(k in kit));
        if (!org || miss.length === 0) return;
        Object.assign(kit, await makeKit(org, def.id, miss));
      };
      try {
        await need(request.resume?.chapter ?? 0);
      } catch (err) {
        return fail(err, 'Could not set up the practice items');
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
        // A person who chose this lesson runs it even if its marker still stands (a dev build lists it).
        isBlocked: (until) =>
          until !== undefined && until === def.blockedUntil ? false : blockedNow(until),
        kit: () => kit,
        save: (id: string, next: SetLessonProgress) => {
          latest.current.save(id, next);
          // The chapter just entered, and the one after it, so a step never waits for its pieces.
          void need(next.chapter + 1).catch((err) => warn('lessons.kit_failed', err));
          void need(next.chapter).catch((err) => warn('lessons.kit_failed', err));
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
          if (org)
            markMade(org, id, mark.kind, mark.id).catch((err) => warn('lessons.mark_failed', err));
        },
        onKeep: (id) => {
          const org = latest.current.orgId;
          if (!org) return;
          keepMade(org, id).then(
            ({ kept }) => toast.success(kept === 1 ? 'Kept 1 item' : `Kept ${kept} items`),
            (err) => toast.error(err, 'Could not keep the items'),
          );
        },
        onDiscard: (id) => {
          const org = latest.current.orgId;
          if (!org) return;
          discardMade(org, id).then(
            (res) =>
              res.failed.length > 0
                ? toast.error(
                    new Error(`${res.failed.length} could not be removed`),
                    'Some items stayed',
                  )
                : toast.success(
                    res.discarded === 1 ? 'Discarded 1 item' : `Discarded ${res.discarded} items`,
                  ),
            (err) => toast.error(err, 'Could not discard the items'),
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
