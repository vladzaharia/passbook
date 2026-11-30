import { useNavigate } from '@tanstack/react-router';
import { ArrowUpRight, BookOpen, RotateCcw, Trash2 } from 'lucide-react';
import { lazy, Suspense, useState } from 'react';
import { WB_SANDBOX_COPY } from '@/shared/copy/workbench-sandbox.ts';
import { WB_SHELL_COPY } from '@/shared/copy/workbench-shell.ts';
import { PATHS } from '@/shared/developers.ts';
import { wbPath } from '@/shared/workbench.ts';
import { OrgPicker, type PickerGroup } from '../../ui/layout/org-picker.tsx';
import { keepTool, type WbContext } from '../host/contexts.ts';
import { adminLink } from '../host/tool-host.tsx';
import {
  type ContextSwitcherProps,
  contextMark,
  contextMeta,
  SWITCH_LABEL,
} from './switcher-face.tsx';

// The confirm and what follows it load when an action is chosen, not with the menu.
const Danger = lazy(() => import('../sandbox/danger.tsx'));

/** The switcher's menu (lazy): Switch, Go, and the sandbox's Danger group. */
export function ContextMenu({
  context,
  contexts,
  tool,
  onNavigate,
  defaultOpen,
}: ContextSwitcherProps & { defaultOpen: boolean }) {
  const navigate = useNavigate();
  const [act, setAct] = useState<'start-over' | 'delete' | null>(null);
  const [followId, setFollowId] = useState<string | null>(null);
  const go = (target: WbContext) => {
    onNavigate?.();
    if (target.orgId === context.orgId) return;
    void navigate({ to: wbPath(target.orgId, keepTool(target, tool ?? 'home')) });
  };
  const options = contexts.map((c) => ({
    key: c.orgId,
    label: c.name,
    icon: contextMark(c),
    meta: contextMeta(c),
    current: c.orgId === context.orgId,
    onSelect: () => go(c),
  }));
  // Another space is another document: admin adopts mode=test on a full load.
  const leave = (href: string) => () => window.location.assign(href);
  const groups: PickerGroup[] = [
    { key: 'switch', heading: WB_SHELL_COPY.switchGroup, options },
    {
      key: 'go',
      heading: WB_SHELL_COPY.goGroup,
      actions: [
        {
          key: 'admin',
          label: WB_SHELL_COPY.openInAdmin,
          icon: <ArrowUpRight aria-hidden />,
          onSelect: leave(adminLink(context.orgId)),
        },
        {
          key: 'docs',
          label: WB_SHELL_COPY.docs,
          icon: <BookOpen aria-hidden />,
          onSelect: leave(PATHS.home),
        },
      ],
    },
    ...(context.kind === 'sandbox'
      ? [
          {
            key: 'danger',
            heading: WB_SANDBOX_COPY.dangerGroup,
            actions: [
              {
                key: 'start-over',
                label: WB_SANDBOX_COPY.startOver,
                icon: <RotateCcw aria-hidden />,
                onSelect: () => setAct('start-over'),
              },
              {
                key: 'delete',
                label: WB_SANDBOX_COPY.deleteSandbox,
                destructive: true,
                icon: <Trash2 aria-hidden />,
                onSelect: () => setAct('delete'),
              },
            ],
          },
        ]
      : []),
  ];
  return (
    <>
      <OrgPicker
        icon={contextMark(context)}
        name={context.name}
        meta={contextMeta(context)}
        label={SWITCH_LABEL}
        groups={groups}
        defaultOpen={defaultOpen}
      />
      {act || followId ? (
        <Suspense fallback={null}>
          <Danger
            act={act}
            followId={followId}
            onDone={() => setAct(null)}
            onStarted={setFollowId}
          />
        </Suspense>
      ) : null}
    </>
  );
}
