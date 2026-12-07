import {
  type FocusEvent,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import { createPortal } from 'react-dom';
import { BRAND as REHEARSAL } from '../../../generated/brand-marks/rehearsal.ts';
import { REHEARSAL_COPY as C } from '../../../shared/copy/rehearsal.ts';
import { cn } from '../../lib/cn.ts';
import { BELOW_LG, BELOW_XL, useMediaQuery } from '../../lib/media.ts';
import type { BuddyScene } from '../art/buddy.tsx';
import { Buddy } from '../art/buddy.tsx';
import { BrandMark } from '../brand-mark.tsx';
import { Tooltip } from '../tooltip.tsx';
import { TooltipContainerContext } from '../tooltip-container.ts';
import { ChapterStepper } from './chapter-stepper.tsx';
import { FinishCard } from './finish-card.tsx';
import { holdLessonFocus, useLessonHost } from './host.ts';
import './lesson.css';
import {
  CollapseButton,
  NoticeBody,
  PanelStep,
  PauseButton,
  QuickBar,
  StepFooter,
} from './panel-step.tsx';
import { LessonPill } from './pill.tsx';
import type { LessonActions, LessonPanelStore, LessonView } from './store.ts';

type Mode = 'dock' | 'compact' | 'sheet';

/** Focus lost with a remounted panel, restored by the next one (a dialog opened or closed). */
let carry: string | null = null;
/** A panel has been shown and not yet gone: a remount for another host is a move, not an entrance. */
let shown = false;

const SCENE: Record<LessonView['phase'], BuddyScene> = {
  seeking: 'search',
  step: 'nudge',
  passed: 'nudge',
  wrongTurn: 'sorry',
  blocked: 'sorry',
  paused: 'tuck',
  finished: 'cheer',
};

const focusControl = (root: HTMLElement | null, id: string) =>
  root?.querySelector<HTMLElement>(`[data-lesson-focus="${id}"]`)?.focus({ preventScroll: true });

/**
 * The lesson panel. It portals into the newest open dialog, alert dialog or sheet (host.ts) so
 * Radix treats it as inside, or into the body. Docked right from 1024 px, a one-line bar under
 * 1280 while a host is open, a bottom sheet under 1024. State lives in the store.
 */
export function LessonPanel({ store }: { store: LessonPanelStore }) {
  const view = useSyncExternalStore(store.subscribe, store.getSnapshot, () => null);
  const host = useLessonHost();
  const sheet = useMediaQuery(BELOW_LG);
  const narrow = useMediaQuery(BELOW_XL);
  const none = view === null;
  useEffect(() => {
    if (none) shown = false;
  }, [none]);
  if (!view) return null;
  const mode: Mode = sheet ? 'sheet' : host && narrow ? 'compact' : 'dock';
  return createPortal(
    <PanelShell
      key={host?.id ?? 0}
      view={view}
      actions={store.actions}
      mode={mode}
      hosted={host !== null}
    />,
    host?.el ?? document.body,
  );
}

function PanelShell(props: {
  view: LessonView;
  actions: LessonActions;
  mode: Mode;
  hosted: boolean;
}) {
  const { view, actions, mode, hosted } = props;
  const ref = useRef<HTMLElement | null>(null);
  const [scope, setScope] = useState<HTMLElement | null>(null);
  const attach = useCallback((el: HTMLElement | null) => {
    ref.current = el;
    setScope(el);
  }, []);
  const moved = useRef(shown).current;
  const within = useRef<string | null>(null);
  const { collapsed, phase } = view;
  // A finished lesson asks Keep or Discard: it does not fold away to the pill.
  const folded = collapsed && phase !== 'finished';
  const pill = folded && mode !== 'sheet';
  const bar = mode === 'compact' || (mode === 'sheet' && folded);
  const dock = mode === 'dock' && !pill;
  // The sheet always keeps the page and dialogs clear of it, folded or not.
  const reserve = bar || mode === 'sheet';

  // Top layer: the panel paints above every dialog and ignores its transform.
  useLayoutEffect(() => {
    const el = ref.current;
    el?.showPopover?.();
    shown = true;
    if (carry) {
      const id = carry;
      carry = null;
      // The kit's close auto-focus keeps off until this lands (overlay.tsx).
      holdLessonFocus(true);
      requestAnimationFrame(() => {
        holdLessonFocus(false);
        if (document.activeElement && document.activeElement !== document.body) return;
        focusControl(el, id);
      });
    }
    return () => {
      if (within.current) carry = within.current;
      if (el?.isConnected) el.hidePopover?.();
    };
  }, []);

  // The page and any open dialog leave room (lesson.css reads these).
  useLayoutEffect(() => {
    const root = document.documentElement;
    const el = ref.current;
    if (hosted) root.setAttribute('data-lesson-hosted', '');
    if (dock) {
      root.setAttribute('data-lesson-dock', '');
      root.style.setProperty('--lesson-dock', '360px');
    }
    let watch: ResizeObserver | undefined;
    if (reserve && el) {
      const measure = () => {
        const box = el.getBoundingClientRect();
        // The Buddy peeks over the card's top edge: the page's bars sit above it.
        const peek = el.querySelector('.wl-buddy')?.getBoundingClientRect();
        const over = peek ? Math.max(0, box.top - peek.top) : 0;
        root.style.setProperty(
          '--lesson-bar',
          `${Math.ceil(box.height + over) + (mode === 'sheet' ? 0 : 20)}px`,
        );
      };
      root.setAttribute('data-lesson-bar', '');
      measure();
      if (typeof ResizeObserver !== 'undefined') {
        watch = new ResizeObserver(measure);
        watch.observe(el);
      }
    }
    return () => {
      watch?.disconnect();
      for (const a of ['data-lesson-hosted', 'data-lesson-dock', 'data-lesson-bar'])
        root.removeAttribute(a);
      root.style.removeProperty('--lesson-dock');
      root.style.removeProperty('--lesson-bar');
    };
  }, [hosted, dock, reserve, mode]);

  // Esc folds the panel and goes no further, so an open dialog stays open. Window capture runs
  // before Radix's document listener.
  const open = !folded;
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return;
      const el = ref.current;
      if (!el?.contains(document.activeElement)) return;
      e.preventDefault();
      e.stopPropagation();
      actions.setCollapsed(true);
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [open, actions]);

  // Focus follows the fold: the control that replaces the one that held it.
  const first = useRef(true);
  // biome-ignore lint/correctness/useExhaustiveDependencies: `folded` is the trigger
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    if (within.current) focusControl(ref.current, 'collapse');
  }, [folded]);

  const onFocus = (e: FocusEvent<HTMLElement>) => {
    within.current =
      (e.target as HTMLElement).closest('[data-lesson-focus]')?.getAttribute('data-lesson-focus') ??
      'collapse';
  };
  const onBlur = (e: FocusEvent<HTMLElement>) => {
    const next = e.relatedTarget as Node | null;
    if (next && ref.current?.contains(next)) return;
    const target = e.target as Element;
    // A control that is gone (the panel swapped it) still counts as focus held in the panel.
    queueMicrotask(() => {
      if (target.isConnected) within.current = null;
    });
  };

  const setCollapsed = (v: boolean) => actions.setCollapsed(v);
  return (
    <TooltipContainerContext value={scope}>
      <aside
        ref={attach}
        popover="manual"
        aria-label={`${C.panel}: ${view.title}`}
        data-lesson-scope=""
        data-lesson-panel=""
        data-mode={mode}
        data-pill={pill ? '' : undefined}
        data-min={mode === 'sheet' && folded ? '' : undefined}
        data-moved={moved ? '' : undefined}
        onFocus={onFocus}
        onBlur={onBlur}
      >
        {pill ? (
          <LessonPill view={view} onExpand={() => setCollapsed(false)} />
        ) : (
          <div
            className={cn(
              'rh-card relative border border-border bg-surface-overlay text-fg shadow-elevation-3',
              mode === 'sheet' ? 'rounded-t-xl border-b-0' : 'rounded-lg',
            )}
          >
            {bar ? (
              <QuickBar
                view={view}
                actions={actions}
                collapsed={folded}
                onCollapse={setCollapsed}
              />
            ) : (
              <>
                <Buddy key={SCENE[phase]} size="sm" at="end" scene={SCENE[phase]} immediate />
                <div className="flex items-center gap-2 pt-3 pr-2 pl-4">
                  <Tooltip content={REHEARSAL.name} plainTitle>
                    <span className="inline-flex">
                      <BrandMark brand={REHEARSAL} size={16} label={REHEARSAL.name} />
                    </span>
                  </Tooltip>
                  <h2 className="m-0 min-w-0 flex-1 truncate text-sm font-semibold text-fg-strong">
                    {view.title}
                  </h2>
                  {phase === 'step' || phase === 'seeking' || phase === 'passed' ? (
                    <PauseButton onPause={actions.pause} />
                  ) : null}
                  <CollapseButton collapsed={false} onChange={setCollapsed} />
                </div>
                <div className="rh-scroll">
                  <ChapterStepper chapters={view.chapters} />
                  <Body view={view} actions={actions} />
                </div>
                {phase === 'step' || phase === 'seeking' || phase === 'passed' ? (
                  <StepFooter view={view} actions={actions} />
                ) : null}
              </>
            )}
          </div>
        )}
      </aside>
    </TooltipContainerContext>
  );
}

function Body({ view, actions }: { view: LessonView; actions: LessonActions }) {
  switch (view.phase) {
    case 'finished':
      return <FinishCard view={view} actions={actions} />;
    case 'paused':
      return (
        <NoticeBody title={C.paused} action={actions.resume} label={C.resume} focus="resume" />
      );
    case 'wrongTurn':
      return (
        <NoticeBody title={C.wrongTurn} action={actions.back} label={C.backToLesson} focus="back" />
      );
    case 'blocked':
      return (
        <NoticeBody
          title={C.blocked}
          text={view.blocked?.need}
          action={view.blocked?.next ? actions.nextChapter : null}
          label={C.nextChapter}
          focus="nextChapter"
        />
      );
    default:
      return <PanelStep view={view} />;
  }
}
