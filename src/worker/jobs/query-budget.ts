import type { Job } from './types.ts';

/** D1 allows 1,000 queries per invocation (a batch counts as one); keep a margin for the rest. */
export const QUEUE_QUERY_BUDGET = 800;

/** Upper-bound queries for one record applied from a connection (lookup, publish, outbox). */
const QUERIES_PER_RECORD = 25;

/**
 * Estimated D1 queries one job spends. A queue invocation runs a whole batch, so the consumer
 * adds these up and defers the rest of the batch once the budget is gone.
 */
export function estimateQueries(job: Job): number {
  switch (job.kind) {
    case 'connection.webhook':
      // Durable item claims/finalization plus legacy binding and release proof reads.
      return 40 + (QUERIES_PER_RECORD + 8) * job.refs.length;
    case 'pass.refresh':
      return 40;
    case 'webhook.deliver':
      // 15 for the lane and a hand-off, plus 9 per failed attempt (extend, endpoint, due, claim, secrets,
      // limit, batch, disable check), at most 20.
      return 195;
    // CPU, not queries, is the cost (image checks, stamp strips): it runs alone in its invocation,
    // so a CPU kill cannot retry pushes and emails with it.
    case 'template.fork_update':
      return QUEUE_QUERY_BUDGET;
    // A reissue reconciles many copies, each with its own reads: it spends a whole invocation.
    case 'wallet.reissue':
    // A credential transfer: its own grant, batch and rebuild.
    case 'prints.claimed_rotate':
      return QUEUE_QUERY_BUDGET;
    case 'prints.bulk':
      // Per pass: the pass, its channels, org, template and print reads.
      return 10 + 10 * job.passIds.length;
    // A kind's hook may do a whole run's work: it spends an invocation.
    case 'operation.run':
      return QUEUE_QUERY_BUDGET;
    // The pass, the claim, the device reads, the results, the gone tally (two counters) and the events.
    case 'push.deliver':
      return 17;
    case 'message_rule.check':
      return 14;
    // Measured 7 with an in-memory registry: the row, the outbox check and commit, the dispatch.
    // The D1 registry adds its template reads.
    case 'pass.boundary_refresh':
      return 10;
    // One page read and a batch per pass of the page (`PAGE` in the kiosk module's jobs.ts).
    case 'kiosk.lookup_backfill':
      return 105;
    // A page of passes: the seal read, the taken-reference read and the guarded insert for each.
    case 'quad.backfill':
      return 105;
    // A page of passes: a guarded batch and a publish each (`RESET_PAGE` in the quad-codes jobs.ts): one invocation.
    case 'quad.reset':
      return QUEUE_QUERY_BUDGET;
    // A chunk of seals (seals, purges, proofs): 3 reads; the last message adds the closing reads and a write.
    case 'scan.retention_audit':
      return 20;
    default:
      return 15;
  }
}
