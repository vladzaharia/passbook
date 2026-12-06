import { type ComponentProps, lazy, Suspense } from 'react';

const OperatorPanel = lazy(() =>
  import('./operator-panel.tsx').then((m) => ({ default: m.OperatorPanel })),
);

/** The desk's sidebar, loaded when an operator or folded device first needs it. */
export function LazyOperatorPanel(props: ComponentProps<typeof OperatorPanel>) {
  return (
    <Suspense fallback={null}>
      <OperatorPanel {...props} />
    </Suspense>
  );
}

const OperatorWorkspace = lazy(() =>
  import('./workspace/workspace.tsx').then((m) => ({ default: m.OperatorWorkspace })),
);

/** The desk's wide workspace, loaded when a wide operator first opens it. */
export function LazyOperatorWorkspace(props: ComponentProps<typeof OperatorWorkspace>) {
  return (
    <Suspense fallback={null}>
      <OperatorWorkspace {...props} />
    </Suspense>
  );
}
