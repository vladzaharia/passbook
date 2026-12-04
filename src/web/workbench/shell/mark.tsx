import { WB_SHELL_COPY } from '@/shared/copy/workbench-shell.ts';
import { Wordmark } from '../../ui/layout/wordmark.tsx';

/** The Workbench lockup: the shared PassBook mark and wordmark, then WORKBENCH. */
export function WorkbenchMark({ to }: { to: string }) {
  return <Wordmark to={to} hello={false} surface={WB_SHELL_COPY.mark} label={WB_SHELL_COPY.mark} />;
}
