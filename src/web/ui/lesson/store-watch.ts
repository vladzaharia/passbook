import type { Check } from '../../../shared/tours/lesson-types.ts';
import { entityKinds } from './evaluate.ts';
import { createObserver, type Observer } from './observe.ts';
import { watchDom } from './probes.ts';
import type { StoreDeps } from './store-support.ts';

/** The page watchers of a running lesson: the entity observer, a DOM listener and the route subscription. */
export function startWatch(
  deps: StoreDeps,
  root: Document,
  existing: Observer | null,
  h: { check: () => Check | undefined; onChange: () => void; onClick: (id: string) => void },
): { observer: Observer; watchers: Array<() => void> } {
  const observer =
    existing ??
    createObserver({
      qc: deps.qc,
      adapters: deps.adapters,
      kinds: () => entityKinds(h.check()),
      scope: deps.scope,
      onChange: h.onChange,
    });
  const watchers = [
    watchDom(
      {
        onClick: (id) => {
          h.onClick(id);
          observer.trigger();
        },
        onChange: observer.trigger,
      },
      root,
    ),
    deps.route.subscribe(observer.trigger),
  ];
  return { observer, watchers };
}
