import { WB_SHELL_COPY } from '@/shared/copy/workbench-shell.ts';
import type { WbTool } from '@/shared/workbench.ts';
import { EntityAvatar } from '../../ui/avatar.tsx';
import { PICKER_TRIGGER, PickerFace, PickerMeta } from '../../ui/layout/org-picker-face.tsx';
import type { WbContext } from '../host/contexts.ts';

export const SWITCHER_TRIGGER = PICKER_TRIGGER;

export const contextMark = (c: WbContext) => <EntityAvatar kind="org" id={c.orgId} name={c.name} />;

/** "Sandbox · Test" or "Organization · Test": the kind, then the mode (the Workbench is Test-only). */
export const contextMeta = (c: WbContext) => (
  <PickerMeta
    kind={c.kind === 'sandbox' ? WB_SHELL_COPY.sandbox : WB_SHELL_COPY.organization}
    mode="test"
  />
);

/** The switcher's face before its menu loads: the same face the picker draws. */
export const SWITCH_LABEL = WB_SHELL_COPY.switchContext;

export function SwitcherFace({ context }: { context: WbContext }) {
  return <PickerFace icon={contextMark(context)} name={context.name} meta={contextMeta(context)} />;
}

export interface ContextSwitcherProps {
  context: WbContext;
  contexts: readonly WbContext[];
  tool: WbTool | null;
  onNavigate?: () => void;
}
