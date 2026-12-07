import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    // EPERM: the process exists but belongs to someone else.
    return (error as NodeJS.ErrnoException).code === 'EPERM';
  }
}

function holderOf(file: string): number {
  try {
    return Number(readFileSync(file, 'utf8').trim());
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return 0;
    throw error;
  }
}

/**
 * Claims the e2e state folder for this process, or exits when a live e2e server already holds it.
 * A second server (a Playwright webServer that timed out under load and was started again, or a parallel
 * run in the same checkout) would otherwise wipe the database under the first one mid-run.
 */
export function holdE2eStateLock(file: string): void {
  mkdirSync(dirname(file), { recursive: true });
  try {
    writeFileSync(file, String(process.pid), { flag: 'wx' });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
    const holder = holderOf(file);
    if (holder > 0 && holder !== process.pid && isAlive(holder)) {
      console.error(
        `e2e-server: another e2e server (pid ${holder}) is using .wrangler/e2e-state. Wait for it, or stop it and start again.`,
      );
      process.exit(1);
    }
    // The last holder is gone: take the folder over.
    writeFileSync(file, String(process.pid));
  }
  process.on('exit', () => {
    if (holderOf(file) === process.pid) rmSync(file, { force: true });
  });
}
