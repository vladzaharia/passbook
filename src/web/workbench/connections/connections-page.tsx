import { ConnectionTools } from '../../admin/connections/tools/tools-panel.tsx';
import { useToolHost } from '../host/tool-host.tsx';

/** Connections (Workbench): the shared connection tools on this context's Test token. */
export function ConnectionsTool({ className }: { className: string }) {
  const { context } = useToolHost();
  return (
    <div className={className}>
      <h1 className="mb-4 text-xl font-semibold text-fg-strong">Connections</h1>
      <ConnectionTools orgId={context.orgId} timeZone={context.timeZone} />
    </div>
  );
}
