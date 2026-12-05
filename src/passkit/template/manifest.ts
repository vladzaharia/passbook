import { Validator } from '@cfworker/json-schema';
import { schemaFor } from '../../shared/safe-pattern.ts';
import { artIssues } from '../art/issues.ts';
import type { BehaviorRegistry } from '../behaviors/registry.ts';
import type { PrintDesign } from '../print/schema.ts';
import type {
  Binding,
  Condition,
  Expr,
  IssueParams,
  Json,
  PassJson,
  Personalization,
  TemplateManifest,
  ValidationIssue,
} from '../types.ts';
import { brandManifestIssues } from './brand.ts';
import { channelsManifestIssues } from './channels.ts';
import { countersIssues, derivedPassScope } from './counters.ts';
import { emailManifestIssues } from './email.ts';
import { checkExpr, conditionInputs, evaluate, exprReferences, isEmpty } from './expr.ts';
import { liveCodeIssues } from './live-code.ts';
import { isRecord, scanSchema } from './manifest-schema.ts';
import { messagingIssues } from './messaging.ts';
import { paperManifestIssues } from './paper-static.ts';
import { BINDING_STYLE_GROUPS, isAllowedPointer } from './pointer.ts';
import { validateRequires } from './requires.ts';
import { reservedInputIssues, unknownPassValues } from './reserved.ts';
import { scanManifestIssues } from './scan.ts';
import { stampsIssues } from './stamps.ts';
import { walletsManifestIssues } from './wallets/validate.ts';

/** Image target: drops the slot's files from the bundle when the binding's condition says so. */
export interface ImageTarget {
  image: string;
}

export interface ValidateManifestOptions {
  /** Baked templates may use `pattern`; uploaded ones may not. */
  allowPattern?: boolean;
  passJson?: PassJson;
  behaviors?: BehaviorRegistry;
  /** Asset names in the package, to check previewOnlyAssets. */
  assetNames?: string[];
  /** The org's site for `link: org-site` codes: undefined skips the check, null means none. */
  orgSite?: string | null;
  /** The print designs a `paper.design` can name; required when the manifest has a print block. */
  designs?: readonly PrintDesign[];
}

function targetOf(binding: Binding): Record<string, unknown> {
  return binding.to as unknown as Record<string, unknown>;
}

/** Static checks for a manifest. Errors block upload; warnings are shown to the author. */
export function validateManifest(
  manifest: TemplateManifest,
  options: ValidateManifestOptions = {},
): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  const add =
    (severity: 'error' | 'warning') =>
    (code: string, message: string, path?: string, params?: IssueParams) =>
      issues.push({
        severity,
        code,
        message,
        ...(path ? { path } : {}),
        ...(params ? { params } : {}),
      });
  const error = add('error');
  const warn = add('warning');

  if ((manifest as { schema?: unknown }).schema !== 1)
    error('MANIFEST_SCHEMA', 'schema must be 1.', 'schema');
  if (typeof manifest.name !== 'string' || !manifest.name.trim())
    error('MANIFEST_NAME', 'name is required.', 'name');
  if (!isRecord(manifest.inputs) || manifest.inputs.type !== 'object') {
    error('MANIFEST_INPUTS', 'inputs must be a JSON Schema object.', 'inputs');
    return issues;
  }
  issues.push(...validateRequires(manifest, options.passJson));
  scanSchema(manifest.inputs, 'inputs', options, { nodes: 0 }, error);
  const properties = isRecord(manifest.inputs.properties) ? manifest.inputs.properties : {};
  const inputNames = new Set(Object.keys(properties));
  issues.push(...reservedInputIssues(manifest));
  const extId = (manifest as { externalId?: unknown }).externalId;
  if (extId !== undefined && !(isRecord(extId) && typeof extId.unique === 'boolean'))
    error('EXTERNAL_ID_SHAPE', 'externalId must be { "unique": true | false }.', 'externalId');

  const sample = manifest.sample ?? {};
  try {
    const result = new Validator(
      schemaFor(manifest.inputs, applyDefaults(manifest, sample)),
      '2020-12',
      false,
    ).validate(applyDefaults(manifest, sample));
    for (const e of leafErrors(result.errors))
      error('SAMPLE_INVALID', `sample: ${e.error}`, `sample${e.instanceLocation.slice(1)}`);
  } catch (e) {
    error('MANIFEST_INPUTS', `inputs schema cannot be compiled: ${(e as Error).message}`, 'inputs');
  }

  const lookupTables = new Set(Object.keys(manifest.lookups ?? {}));
  const checkExprRefs = (expr: Expr | undefined, path: string) => {
    if (expr === undefined) return;
    const problem = checkExpr(expr);
    if (problem) {
      error('EXPR', problem, path);
      return;
    }
    for (const name of unknownPassValues(typeof expr === 'string' ? expr : '', manifest))
      warn('EXPR_PASS', `Unknown pass value "${name}".`, path, { name });
    const refs = exprReferences(expr);
    for (const name of refs.inputs)
      if (!inputNames.has(name)) warn('EXPR_INPUT', `Unknown input "${name}".`, path, { name });
    for (const name of refs.lookups)
      if (!lookupTables.has(name)) error('EXPR_LOOKUP', `Unknown lookup table "${name}".`, path);
  };
  const checkCondition = (condition: Condition | undefined, path: string) => {
    if (!condition) return;
    for (const name of conditionInputs(condition))
      if (!inputNames.has(name)) warn('COND_INPUT', `Unknown input "${name}".`, path, { name });
  };

  const fieldKeys = new Set<string>();
  const actionIds = new Set<string>();
  const imageSlots = new Set<string>();
  if (options.passJson) {
    for (const style of BINDING_STYLE_GROUPS.styles) {
      const dict = options.passJson[style];
      if (!isRecord(dict)) continue;
      for (const group of BINDING_STYLE_GROUPS.groups) {
        const fields = (dict as Record<string, unknown>)[group];
        if (Array.isArray(fields))
          for (const f of fields) fieldKeys.add(String((f as { key?: string }).key));
      }
    }
    for (const a of options.passJson.featuredActions ?? [])
      actionIds.add(String((a as { identifier?: string }).identifier));
  }
  for (const name of options.assetNames ?? []) {
    const slot = /^(?:[\w-]+\.lproj\/)?([A-Za-z]+)(?:@[23]x)?\.png$/.exec(name)?.[1];
    if (slot) imageSlots.add(slot);
  }

  (manifest.bindings ?? []).forEach((binding, i) => {
    const path = `bindings/${i}`;
    const to = targetOf(binding);
    checkExprRefs(binding.value, `${path}/value`);
    checkCondition(binding.when, `${path}/when`);
    checkCondition(binding.remove, `${path}/remove`);
    if ('field' in to) {
      const keys = Array.isArray(to.field) ? (to.field as string[]) : [String(to.field)];
      if (options.passJson)
        for (const key of keys)
          if (!fieldKeys.has(key))
            warn('BINDING_TARGET', `No field with key "${key}".`, path, { name: key });
    } else if ('action' in to) {
      if (options.passJson && !actionIds.has(String(to.action)))
        warn('BINDING_TARGET', `No featured action "${String(to.action)}".`, path, {
          name: String(to.action),
        });
    } else if ('barcode' in to) {
      if (to.barcode !== '*' && !Number.isInteger(to.barcode))
        error('BINDING_TARGET', 'barcode must be an index or "*".', path);
    } else if ('pointer' in to) {
      const problem = isAllowedPointer(String(to.pointer));
      if (problem) error('BINDING_POINTER', problem, path);
    } else if ('image' in to) {
      if (options.assetNames && !imageSlots.has(String(to.image)))
        warn('BINDING_TARGET', `No image for slot "${String(to.image)}".`, path);
    } else error('BINDING_TARGET', 'Unknown binding target.', path);
    if (binding.value === undefined && binding.remove === undefined && !('image' in to))
      warn('BINDING_EMPTY', 'Binding has neither value nor remove.', path);
  });

  const display = manifest.display;
  if (!display || display.title === undefined)
    error('DISPLAY', 'display.title is required.', 'display');
  else {
    checkExprRefs(display.title, 'display/title');
    checkExprRefs(display.subtitle, 'display/subtitle');
    checkExprRefs(display.status, 'display/status');
    for (const name of display.search ?? [])
      if (!inputNames.has(name))
        warn('DISPLAY_SEARCH', `Unknown input "${name}".`, 'display/search', { name });
  }

  for (const [i, use] of (manifest.behaviors ?? []).entries()) {
    const path = `behaviors/${i}`;
    if (!options.behaviors) continue;
    const plugin = options.behaviors.get(use.use);
    if (!plugin) {
      error('BEHAVIOR', `Unknown behavior "${use.use}".`, path);
      continue;
    }
    if (plugin.version !== use.version)
      warn(
        'BEHAVIOR_VERSION',
        `${use.use} is version ${plugin.version}, template wants ${use.version}.`,
        path,
        { name: use.use, found: String(plugin.version), wanted: String(use.version) },
      );
    const result = new Validator(plugin.configSchema as never, '2020-12', false).validate(
      use.config,
    );
    for (const e of result.errors)
      error(
        'BEHAVIOR_CONFIG',
        `${use.use}: ${e.error}`,
        `${path}/config${e.instanceLocation.slice(1)}`,
      );
  }

  issues.push(...messagingIssues(manifest, options.passJson));
  issues.push(...emailManifestIssues(manifest));
  issues.push(...scanManifestIssues(manifest, options));
  issues.push(...artIssues(manifest, options.passJson));
  issues.push(...liveCodeIssues(manifest));
  issues.push(...stampsIssues(manifest, options.passJson, options.assetNames));
  issues.push(...countersIssues(manifest, options.passJson, options.assetNames));
  issues.push(...walletsManifestIssues(manifest, options));
  issues.push(...paperManifestIssues(manifest, options));
  issues.push(...channelsManifestIssues(manifest));
  issues.push(...brandManifestIssues(manifest));

  if (manifest.previewOnlyAssets && options.assetNames) {
    for (const name of manifest.previewOnlyAssets)
      if (!options.assetNames.includes(name))
        warn(
          'PREVIEW_ASSET',
          `previewOnlyAssets lists missing file "${name}".`,
          'previewOnlyAssets',
          { name },
        );
  }
  return issues;
}

/** cfworker also reports every ancestor of a failing value; keep the innermost errors. */
function leafErrors<T extends { instanceLocation: string }>(errors: T[]): T[] {
  return errors.filter(
    (e) => !errors.some((o) => o !== e && o.instanceLocation.startsWith(`${e.instanceLocation}/`)),
  );
}

/** Fills top-level `default`s from the inputs schema. Does not mutate `input`. */
export function applyDefaults(manifest: TemplateManifest, input: Personalization): Personalization {
  const out: Personalization = { ...input };
  const properties = isRecord(manifest.inputs.properties) ? manifest.inputs.properties : {};
  for (const [name, schema] of Object.entries(properties)) {
    if (out[name] !== undefined && out[name] !== null) continue;
    if (isRecord(schema) && schema.default !== undefined) out[name] = schema.default;
  }
  return out;
}

const PATTERN_MESSAGE = 'Does not match the expected format.';

/** A checker for many inputs (a bulk import); patterns run on RE2 per input. Issues name the failed keyword; `x-pattern-message` words a failed pattern. */
export function inputChecker(manifest: TemplateManifest) {
  return (input: Personalization) => {
    const full = applyDefaults(manifest, input);
    // Patterns are decided on RE2 first; the validator never runs a backtracking regex.
    const validator = new Validator(schemaFor(manifest.inputs, full), '2020-12', false);
    return leafErrors(validator.validate(full).errors).map((e) => {
      const path = e.instanceLocation.replace(/^#\/?/, '');
      const own = (manifest.inputs.properties as Record<string, unknown> | undefined)?.[path];
      const said = isRecord(own) && e.keyword === 'pattern' ? own['x-pattern-message'] : undefined;
      return {
        severity: 'error' as const,
        code: 'INPUT',
        message:
          typeof said === 'string' ? said : e.keyword === 'pattern' ? PATTERN_MESSAGE : e.error,
        path,
        keyword: e.keyword,
      };
    });
  };
}

/** Validates against the inputs schema after defaults. Returns the problems (empty when valid). */
export function checkInput(manifest: TemplateManifest, input: Personalization): ValidationIssue[] {
  return inputChecker(manifest)(input).map(({ keyword: _keyword, ...issue }) => issue);
}

export interface DisplayProjection {
  title: string;
  subtitle: string | null;
  status: string | null;
  /** Lowercased, joined search terms. */
  search: string;
}

function text(value: Json | undefined): string | null {
  if (isEmpty(value)) return null;
  return typeof value === 'object' ? JSON.stringify(value) : String(value);
}

/** List-row projection stored on the pass row. */
export function projectDisplay(
  manifest: TemplateManifest,
  input: Personalization,
): DisplayProjection {
  const full = applyDefaults(manifest, input);
  const pass = derivedPassScope(manifest, full);
  const scope = { input: full, lookups: manifest.lookups ?? {}, pass };
  const ev = (expr: Expr | undefined) => (expr === undefined ? null : text(evaluate(expr, scope)));
  const search = (manifest.display.search ?? [])
    .map((name) => text(full[name]))
    .filter((v): v is string => v !== null)
    .join(' ')
    .toLowerCase();
  return {
    title: ev(manifest.display.title) ?? '',
    subtitle: ev(manifest.display.subtitle),
    status: ev(manifest.display.status),
    search,
  };
}
