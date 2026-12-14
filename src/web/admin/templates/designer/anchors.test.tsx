import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { DesignDoc } from '@/shared/designer-ops/doc.ts';
import { lesson } from '../../../../shared/tours/lessons/design-a-pass/lesson.ts';
import { json, membershipFixture, renderApp } from '../../../lib/test-utils.tsx';
import { ORG, templateDetail } from '../../passes/test-fixtures.ts';
import { sampleDoc } from './fixtures.ts';

const VERSION = 'a1b2c3d4e5f6a7b8';

/** The kit's shape: a strip card with a stamps goal of 10. */
function stampCard(): DesignDoc {
  const doc = sampleDoc();
  const { generic, ...rest } = doc.passJson;
  doc.passJson = { ...rest, storeCard: generic };
  doc.manifest.stamps = { input: 'stamps', goal: 10 };
  return doc;
}

function handlers(doc: DesignDoc) {
  return {
    '/api/v1/templates/tpl1': () => json(templateDetail({ activeVersion: VERSION })),
    [`/api/v1/templates/tpl1/versions/${VERSION}`]: () =>
      json({
        version: VERSION,
        createdAt: 1,
        createdBy: null,
        assets: [],
        report: { ok: true, issues: [] },
        active: true,
        displayOnly: false,
        passCount: 0,
        manifest: doc.manifest,
        passJson: doc.passJson,
      }),
    '/api/v1/templates/tpl1/versions': async (_url: URL, init?: RequestInit) =>
      json({
        saved: false,
        version: 'feedfacefeedface',
        created: true,
        displayOnly: false,
        report: { ok: true, issues: [] },
        assets: [],
        passJson: { ...JSON.parse(String(init?.body)).passJson, serialNumber: 'x' },
        template: null,
      }),
  };
}

const anchor = (id: string) => document.querySelector(`[data-tour="${id}"]`);
const seen = new Set<string>();
const find = async (id: string) => {
  await waitFor(() => expect(anchor(id), id).not.toBeNull(), { timeout: 45_000 });
  seen.add(id);
  return anchor(id) as HTMLElement;
};

afterEach(() => {
  vi.unstubAllGlobals();
  try {
    localStorage.clear();
  } catch {
    // Storage is blocked in this runtime.
  }
});

describe('design-a-pass anchors', () => {
  it('renders every designer anchor the lesson points at', async () => {
    const user = userEvent.setup();
    await renderApp('/admin/templates/tpl1/design', {
      session: 'admin',
      memberships: [membershipFixture(ORG.id, { orgName: ORG.name, orgSlug: ORG.slug })],
      selectedOrg: ORG.id,
      handlers: handlers(stampCard()),
    });
    await screen.findByRole('navigation', { name: 'Structure' });
    await find('dz-issues');

    await user.click(await find('dz-section-colors'));
    await find('dz-color-background');
    const text = await find('dz-color-text');
    await user.clear(text);
    await user.type(text, '#2b1d0e');
    await find('dz-save');

    await user.click(await find('dz-section-inputs'));
    await user.click(await find('dz-input-add'));
    await find('dz-input-label');
    await find('dz-input-required');
    await find('dz-input-sample');

    await user.click(await find('dz-section-secondary'));
    await user.click(await find('dz-field-add'));
    await find('dz-field-label');
    await find('dz-field-source');

    await user.click(await find('dz-section-images'));
    await find('dz-image-logo-slot');
    await find('dz-undo');
    await find('dz-redo');

    await user.click(await find('dz-section-stamps'));
    await find('dz-stamps-fewer');
    await find('dz-stamps-more');
    await find('dz-stamp-art-slot');

    await user.click(await find('dz-section-barcode'));
    await find('dz-barcode-alt');
    await user.click(await find('dz-section-stamps'));

    await user.click(await find('dz-section-relevance'));
    await find('dz-expiry');

    const targets = lesson.chapters
      .flatMap((c) => c.steps)
      .map((s) => s.target)
      // The Design button is on the template page, which has its own render check.
      .filter((t) => t !== 'dz-design');
    expect(targets.filter((t) => !seen.has(t))).toEqual([]);
  }, 120_000);
});
