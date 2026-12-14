// Lints tours and lessons. Tours: every step's target, narrow target and fallback is declared by some
// `data-tour="..."` (or a quoted literal inside `data-tour={...}`) under src/web. Lessons add the rules
// of docs plan 1.7, in `lintLesson`: retired words, targets, point density, chapter ends, adapters,
// kit pieces, minutes against paths.ts, id collisions.
import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { OrgCapabilitySchema } from '../src/shared/contracts/org-membership.ts';
import { PENDING_SCANNER_TARGETS, SCANNER_TARGETS } from '../src/shared/scanner-targets.ts';
import type { Check, LessonDefinition } from '../src/shared/tours/lesson-types.ts';
import { PLANNED_MINUTES, pathsOfLesson } from '../src/shared/tours/paths.ts';
import type { TourStep } from '../src/shared/tours/types.ts';
import { discover, loadLessons, loadTours } from './gen-tours.ts';

const root = resolve(import.meta.dirname, '..');

/** The `data-tour` ids a source file declares. */
export function declaredIds(source: string): string[] {
  const ids: string[] = [];
  for (const m of source.matchAll(/data-tour="([\w-]+)"/g)) ids.push(m[1] as string);
  for (const m of source.matchAll(/data-tour=\{([^}]*)\}/g))
    for (const q of (m[1] as string).matchAll(/'([\w-]+)'/g)) ids.push(q[1] as string);
  return ids;
}

function walk(dir: string, out: string[] = []): string[] {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) walk(p, out);
    else if (/\.tsx?$/.test(e.name) && !/\.test\.tsx?$/.test(e.name)) out.push(p);
  }
  return out;
}

/** Words a lesson never types: retired names, and strings that live in the copy files. */
const RETIRED = [/\bLearn\b/, /kiosk/i, /Ask a manager/, /QuadCode/];

/** What the lint needs to know about the repo. */
export interface LessonEnv {
  declared: ReadonlySet<string>;
  /** The scanner's own test ids: only an `in: 'outside'` step may point at one. */
  scanner?: ReadonlySet<string>;
  /** Scanner ids for work not landed: only a chapter with `blockedUntil` may point at one. */
  pending?: ReadonlySet<string>;
  /** Web entity adapters (`ui/lesson/entities/<kind>.ts`). */
  adapters: ReadonlySet<string>;
  /** Worker practice kinds (`modules/rehearsal/kinds/<kind>.ts`). */
  kinds: ReadonlySet<string>;
  /** Worker kit builders (`modules/rehearsal/kit/<piece>.ts`). */
  kit: ReadonlySet<string>;
  tourIds: ReadonlySet<string>;
  plannedMinutes: Readonly<Record<string, number>>;
}

/** The `title`, `body`, `hint` and `result` string literals of a lesson's source. */
export function proseLiterals(source: string): string[] {
  const out: string[] = [];
  for (const m of source.matchAll(
    /\b(?:title|body|hint|result)\s*:\s*(['"`])((?:\\.|(?!\1)[^\\])*)\1/g,
  ))
    out.push(m[2] as string);
  return out;
}

type Walked = {
  targets: string[];
  entities: { kind: string; mark: boolean }[];
  hasNext: boolean;
  onlyNext: boolean;
};

function walkCheck(check: Check, acc: Walked): void {
  if ('all' in check) for (const c of check.all) walkCheck(c, acc);
  else if ('any' in check) for (const c of check.any) walkCheck(c, acc);
  else if ('next' in check) acc.hasNext = true;
  else if ('clicked' in check) acc.targets.push(check.clicked);
  else if ('field' in check) acc.targets.push(check.field);
  else if ('open' in check) {
    if (check.target) acc.targets.push(check.target);
  } else if ('entity' in check)
    acc.entities.push({ kind: check.entity, mark: check.mark !== undefined });
}

function inspect(check: Check): Walked {
  const acc: Walked = { targets: [], entities: [], hasNext: false, onlyNext: 'next' in check };
  walkCheck(check, acc);
  return acc;
}

/** Problems with one lesson; empty when it passes. `source` is the text of its lesson.ts. */
export function lintLesson(lesson: LessonDefinition, source: string, env: LessonEnv): string[] {
  const out: string[] = [];
  const at = `${lesson.id}`;
  for (const text of proseLiterals(source))
    for (const re of RETIRED)
      if (re.test(text))
        out.push(`${at}: retired word ${re} typed in "${text}"; import it from the copy files`);
  const resolved = [
    lesson.title,
    ...lesson.chapters.flatMap((c) => [
      c.title,
      c.result,
      ...c.steps.flatMap((s) => [s.title, s.body, s.hint ?? '']),
    ]),
  ];
  for (const text of resolved)
    for (const re of RETIRED)
      if (re.test(text))
        out.push(`${at}: retired word ${re} in imported copy "${text}"; fix it in the copy file`);
  if (env.tourIds.has(lesson.id)) out.push(`${at}: id collides with a tour`);
  for (const cap of lesson.needs.caps)
    if (!OrgCapabilitySchema.safeParse(cap).success)
      out.push(`${at}: needs "${cap}", which is not a capability`);
  const minutes = lesson.chapters.reduce((n, c) => n + c.minutes, 0);
  if (minutes !== lesson.minutes)
    out.push(`${at}: minutes ${lesson.minutes} is not the chapters' sum ${minutes}`);
  const planned = env.plannedMinutes[lesson.id];
  if (planned !== undefined && Math.abs(lesson.minutes - planned) > planned * 0.2)
    out.push(`${at}: ${lesson.minutes} min is not within 20 % of ${planned} min in paths.ts`);
  const inPaths = pathsOfLesson(lesson.id);
  if ([...lesson.paths].sort().join() !== inPaths.sort().join())
    out.push(`${at}: paths [${lesson.paths}] differ from paths.ts [${inPaths}]`);
  const kinds: string[] = [];
  let n = 0;
  for (const [ci, chapter] of lesson.chapters.entries()) {
    for (const piece of chapter.needs ?? [])
      if (!env.kit.has(piece.split(':')[0] as string))
        out.push(`${at}: chapter ${ci + 1} needs kit piece "${piece}", which has no builder`);
    for (const [si, step] of chapter.steps.entries()) {
      n++;
      kinds.push(step.kind);
      const where = `${at} ${ci + 1}.${si + 1}`;
      const c = step.check ? inspect(step.check) : null;
      for (const id of [step.target, ...(c?.targets ?? [])]) {
        const ok =
          env.declared.has(id) ||
          (step.in === 'outside' && env.scanner?.has(id)) ||
          (chapter.blockedUntil !== undefined && env.pending?.has(id));
        if (!ok) out.push(`${where}: data-tour="${id}" is declared nowhere`);
      }
      if (c?.hasNext && step.kind !== 'point')
        out.push(`${where}: \`next\` is only for point steps`);
      for (const e of c?.entities ?? []) {
        if (!env.adapters.has(e.kind)) out.push(`${where}: entity "${e.kind}" has no web adapter`);
        if (e.mark && !env.kinds.has(e.kind))
          out.push(`${where}: mark on "${e.kind}", which has no server kind`);
      }
    }
    const last = chapter.steps.at(-1);
    const lc = last?.check ? inspect(last.check) : null;
    if (!last || !lc || lc.onlyNext)
      out.push(`${at}: chapter ${ci + 1} does not end on a checked step`);
  }
  for (let i = 0; i + 2 < kinds.length; i++)
    if (kinds.slice(i, i + 3).filter((k) => k === 'point').length > 1)
      out.push(`${at}: more than one point step in steps ${i + 1} to ${i + 3} of ${n}`);
  return out;
}

if (import.meta.main) {
  const declared = new Set([
    ...walk(resolve(root, 'src/web')).flatMap((f) => declaredIds(readFileSync(f, 'utf8'))),
  ]);
  const missing = new Set<string>();
  const tours = await loadTours();
  for (const tour of tours) {
    const mod = (await import(
      pathToFileURL(resolve(root, `src/shared/tours/${tour.id}.ts`)).href
    )) as {
      fallbacks?: Record<string, TourStep>;
    };
    const steps = [...tour.steps, ...Object.values(mod.fallbacks ?? {})];
    for (const s of steps)
      for (const id of [s.target, s.narrowTarget])
        if (id && !declared.has(id)) missing.add(`${tour.id}: data-tour="${id}"`);
  }
  if (missing.size) {
    console.error(`Tour targets no element declares:\n  ${[...missing].join('\n  ')}`);
    process.exit(1);
  }
  const found = discover();
  const env: LessonEnv = {
    declared,
    scanner: new Set<string>(SCANNER_TARGETS),
    pending: new Set<string>(PENDING_SCANNER_TARGETS),
    adapters: new Set(found.adapters),
    kinds: new Set(found.kinds),
    kit: new Set(found.kit),
    tourIds: new Set(tours.map((t) => t.id)),
    plannedMinutes: PLANNED_MINUTES,
  };
  const lessons = await loadLessons();
  const problems = lessons.flatMap((l) =>
    lintLesson(
      l,
      readFileSync(resolve(root, `src/shared/tours/lessons/${l.id}/lesson.ts`), 'utf8'),
      env,
    ),
  );
  if (problems.length) {
    console.error(`Lesson problems:\n  ${problems.join('\n  ')}`);
    process.exit(1);
  }
  console.log(`check-tours: ${declared.size} targets declared, ${lessons.length} lessons`);
}
