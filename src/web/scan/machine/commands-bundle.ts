import type { BundleCmd } from './bundle-peek.ts';
import type { Host } from './commands.ts';
import { inputBody, wireOf } from './commands-wire.ts';
import type { ScanDeps } from './ports.ts';

/**
 * Asks `resolve` which bundle the pass just checked in belongs to. Best effort: one retry, then a
 * stable log code and the row stays without a group line (the verdict already shows).
 */
export function peekBundle(deps: ScanDeps, host: Pick<Host, 'dispatch'>, cmd: BundleCmd): void {
  const ask = () =>
    deps.api.resolve(
      {
        idempotencyKey: cmd.key,
        input: inputBody(wireOf(cmd.input)),
        clientTs: deps.clock.now(),
        ...deps.base(),
      },
      { signal: new AbortController().signal },
    );
  ask()
    .catch(ask)
    .then(
      (answer) => {
        const bundle = answer.bundle ?? answer.card?.bundle;
        if (bundle && bundle.size > 1)
          host.dispatch({ type: 'bundle', scanId: cmd.scanId, bundle });
      },
      () => {
        // biome-ignore lint/suspicious/noConsole: the scanner has no client log; this is the one stable code
        console.info('scan.bundle.peek_failed');
      },
    );
}
