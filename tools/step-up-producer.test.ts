import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = join(import.meta.dirname, '..', 'src', 'worker');
// The producer itself, and the sign-in flow that receives the request (its pages link to it).
const ALLOWED = [/^platform\/sign-in-guard\.ts$/, /^modules\/auth\//];
const BY_HAND = /max_age=0|\/auth\/breakglass\?/;
const CONSTRUCTS = /new\s+StepUpRequiredError\b/;

function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const path = join(dir, e.name);
    if (e.isDirectory()) return sources(path);
    return /\.tsx?$/.test(e.name) && !/\.test\.tsx?$/.test(e.name) ? [path] : [];
  });
}

/** Files that build a step-up start URL by hand instead of calling `stepUpStartFor`. */
function handBuiltStepUpUrls(files: Record<string, string>): string[] {
  return Object.entries(files)
    .filter(([rel, text]) => !ALLOWED.some((a) => a.test(rel)) && BY_HAND.test(text))
    .map(([rel]) => rel);
}

/** Files that construct the refusal themselves instead of calling `stepUpRequired`. */
function constructedByHand(files: Record<string, string>): string[] {
  return Object.entries(files)
    .filter(
      ([rel, text]) =>
        !/^platform\/(sign-in-guard|errors-denial)\.ts$/.test(rel) && CONSTRUCTS.test(text),
    )
    .map(([rel]) => rel);
}

describe('one producer for step-up start URLs', () => {
  it('no worker file builds the URL by hand', () => {
    const files = Object.fromEntries(
      sources(ROOT).map((p) => [relative(ROOT, p).replaceAll('\\', '/'), readFileSync(p, 'utf8')]),
    );
    expect(handBuiltStepUpUrls(files)).toEqual([]);
  });

  it('no worker file constructs StepUpRequiredError outside the producer', () => {
    const files = Object.fromEntries(
      sources(ROOT).map((p) => [relative(ROOT, p).replaceAll('\\', '/'), readFileSync(p, 'utf8')]),
    );
    expect(constructedByHand(files)).toEqual([]);
    expect(constructedByHand({ 'modules/x/a.ts': 'throw new StepUpRequiredError(u);' })).toEqual([
      'modules/x/a.ts',
    ]);
  });

  it('finds a planted hand-built URL', () => {
    const planted = {
      'modules/x/routes.ts': "throw new E('/auth/oidc/start?prompt=login&max_age=0');",
    };
    expect(handBuiltStepUpUrls(planted)).toEqual(['modules/x/routes.ts']);
    expect(handBuiltStepUpUrls({ 'modules/y/a.ts': "'/auth/breakglass?next=/'" })).toHaveLength(1);
    expect(
      handBuiltStepUpUrls({ 'platform/sign-in-guard.ts': planted['modules/x/routes.ts'] }),
    ).toEqual([]);
  });
});
