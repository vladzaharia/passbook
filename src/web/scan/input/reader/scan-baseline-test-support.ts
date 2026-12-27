// Fixture measurements share one clock per attempt. Only fixed phase names and durations leave the sampler.
type Phase =
  | 'read'
  | 'verification'
  | 'selection'
  | 'durableResult'
  | 'operatorDwell'
  | 'customerDwell';

export function scanBaseline(now = () => performance.now()) {
  const durationsMs: Partial<Record<Phase, number>> = {};
  let previous = now();
  return {
    mark(phase: Phase) {
      const end = now();
      durationsMs[phase] = end - previous;
      previous = end;
    },
    sample() {
      return { source: 'fixture' as const, durationsMs: { ...durationsMs } };
    },
  };
}
