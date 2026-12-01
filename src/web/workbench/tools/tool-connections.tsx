import { ConnectionsTool } from '../connections/connections-page.tsx';
import { useOptionalToolHost } from '../host/tool-host.tsx';
import { ToolPlaceholder } from './placeholder.tsx';

/** Connection tools; with no context the events placeholder stands in. */
export function ConnectionsPage() {
  if (!useOptionalToolHost()) return <ToolPlaceholder tool="events" />;
  return <ConnectionsTool className="wb-legacy wb-tool-connections" />;
}
