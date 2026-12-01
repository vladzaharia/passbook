import { beforeEach, describe, expect, it } from 'vitest';
import type { ResolvedTemplate } from '../../../../passkit/template/registry.ts';
import type { PassJson, Personalization } from '../../../../passkit/types.ts';
import { type Kit, setupKit } from '../../passes/pass-test-fixtures.ts';
import { passLinks } from './link-gate-pass.ts';
import type { PassChange } from './repo-draft.ts';

let kit: Kit;
let template: ResolvedTemplate;

beforeEach(async () => {
  kit = await setupKit();
  const base = kit.template;
  template = {
    ...base,
    manifest: {
      ...base.manifest,
      inputs: {
        type: 'object',
        required: ['memberName'],
        properties: {
          memberName: { type: 'string', minLength: 1 },
          path: { type: 'string' },
          extra: { type: 'object' },
        },
      },
      bindings: [
        { to: { field: 'name' }, value: '{{memberName}}' },
        { to: { field: 'site' }, value: 'https://brand.example{{path}}' },
        { to: { field: 'meta' }, value: 'Meta {{extra}}' },
      ],
    },
    passJson: {
      ...base.passJson,
      generic: {
        primaryFields: [{ key: 'name', label: 'Member', value: '' }],
        backFields: [
          { key: 'site', label: 'Site', value: '' },
          { key: 'meta', label: 'Meta', value: '' },
        ],
      },
    } as PassJson,
  } as ResolvedTemplate;
});

const gate = (base: Personalization, changes: PassChange[], typed = '') => {
  const merged: Record<string, unknown> = { ...base };
  for (const c of changes) merged[c.field] = c.after;
  return passLinks(kit.ctx, template, base, merged as Personalization, changes, typed);
};

describe('pass link gate on the rendered pass', () => {
  const base = { memberName: 'Alex Morgan' } as Personalization;

  it('catches a path appended to a literal host in the template', () => {
    const links = gate(base, [{ field: 'path', before: null, after: '.evil.com/login' }]);
    expect(links.some((l) => l.includes('brand.example.evil.com'))).toBe(true);
  });

  it('catches a url used as an object key', () => {
    const links = gate(base, [
      { field: 'extra', before: null, after: { 'https://evil.example/x': 1 } },
    ]);
    expect(links.some((l) => l.includes('evil.example'))).toBe(true);
  });

  it('catches a path appended to a host through a pointer binding', () => {
    template = {
      ...template,
      manifest: {
        ...template.manifest,
        bindings: [
          ...(template.manifest.bindings ?? []),
          { to: { pointer: '/directionsInformationURL' }, value: 'https://brand.example{{path}}' },
        ],
      },
    } as ResolvedTemplate;
    const links = gate(base, [{ field: 'path', before: null, after: '.evil.com/x' }]);
    expect(links).toContain('https://brand.example.evil.com/x');
  });

  it.each([
    ['a path appended to a literal host', 'https://brand.example{{path}}', '.evil.com/x'],
    ['a whole-value binding', '{{path}}', 'https://evil.example/s'],
  ])('catches a model write to sharing.url: %s', (_n, value, after) => {
    template = {
      ...template,
      manifest: {
        ...template.manifest,
        bindings: [
          ...(template.manifest.bindings ?? []),
          { to: { pointer: '/sharing/url' }, value },
        ],
      },
    } as ResolvedTemplate;
    const links = gate(base, [{ field: 'path', before: null, after }]);
    expect(links.some((l) => l.includes('evil'))).toBe(true);
  });

  it.each([
    [
      'a splice into the share message',
      '/sharing/text',
      'Tickets at brand.example{{path}}',
      '.evil.com/x',
    ],
    ['a business chat id', '/businessChatIdentifier', '{{path}}', 'chat-evil-1'],
  ])('catches a model write to %s', (_n, pointer, value, after) => {
    template = {
      ...template,
      manifest: {
        ...template.manifest,
        bindings: [...(template.manifest.bindings ?? []), { to: { pointer }, value }],
      },
    } as ResolvedTemplate;
    const links = gate(base, [{ field: 'path', before: null, after }]);
    expect(links.some((l) => l.includes('evil'))).toBe(true);
  });

  it('passes a plain change and a link the member wrote', () => {
    expect(
      gate(base, [{ field: 'memberName', before: 'Alex Morgan', after: 'Sam Rivera' }]),
    ).toEqual([]);
    expect(
      gate(
        base,
        [{ field: 'extra', before: null, after: { link: 'https://ok.example/a' } }],
        'Use https://ok.example/a',
      ),
    ).toEqual([]);
  });
});
