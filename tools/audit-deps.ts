// `npm audit` over every dependency, dev tools included. Fails on a high or critical advisory unless it is listed
// here as having no fix inside the declared ranges. Remove an entry when its fix lands. Usage: node tools/audit-deps.ts
import { spawnSync } from 'node:child_process';

export const ALLOWED = [
  {
    id: 'GHSA-37g9-w4hg-h9qr',
    package: 'ws',
    why: 'only fix is outside the range the Cloudflare toolchain (miniflare, wrangler, vite and vitest plugins) declares',
    added: '2026-12-04',
  },
];

interface Via {
  url?: string;
  name?: string;
  severity?: string;
}

/** Throws on anything that is not npm's audit JSON, so a broken audit fails closed. */
export function evaluate(raw: string): { blocked: string[]; allowed: string[] } {
  const vulnerabilities = (
    JSON.parse(raw) as { vulnerabilities?: Record<string, { via?: (Via | string)[] }> }
  ).vulnerabilities;
  if (!vulnerabilities || typeof vulnerabilities !== 'object')
    throw new Error('no vulnerabilities field');
  const blocked = new Set<string>();
  const allowed = new Set<string>();
  for (const entry of Object.values(vulnerabilities)) {
    for (const via of entry.via ?? []) {
      if (typeof via === 'string' || (via.severity !== 'high' && via.severity !== 'critical'))
        continue;
      const id = via.url?.split('/').pop() ?? `unknown advisory in ${via.name}`;
      (ALLOWED.some((a) => a.id === id) ? allowed : blocked).add(`${id} (${via.name})`);
    }
  }
  return { blocked: [...blocked], allowed: [...allowed] };
}

if (process.argv[1] === import.meta.filename) {
  const run = spawnSync('npm', ['audit', '--json'], {
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  });
  try {
    const { blocked, allowed } = evaluate(run.stdout);
    for (const a of allowed) console.log(`allowed, no fix in range: ${a}`);
    for (const b of blocked) console.error(`blocked: ${b}`);
    process.exitCode = blocked.length ? 1 : 0;
  } catch (error) {
    console.error(`audit output unreadable: ${(error as Error).message}`);
    process.exitCode = 1;
  }
}
