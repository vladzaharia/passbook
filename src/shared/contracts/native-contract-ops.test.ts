import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const root = resolve(__dirname, '../../..');
const hasBash = spawnSync('bash', ['--version']).status === 0;

describe('iOS ContractOps.generated.swift', () => {
  it.skipIf(!hasBash)('is current with the native contracts (bash is required)', () => {
    const run = spawnSync('bash', ['ios/scripts/gen-contract-ops.sh', '--check'], {
      cwd: root,
      encoding: 'utf8',
    });
    expect(run.stderr + run.stdout).toBe('');
    expect(run.status).toBe(0);
  });
});
