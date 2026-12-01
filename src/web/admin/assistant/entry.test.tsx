import { screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { AssistantStatus } from '@/shared/contracts/assistant.ts';
import { type OrgCapability, OrgCapabilitySchema } from '@/shared/contracts/org-membership.ts';
import { json, renderApp } from '../../lib/test-utils.tsx';
import { templateSummary } from '../passes/test-fixtures.ts';
import { member, previewsHandler, statusFixture, statusHandler } from './test-fixtures.ts';

async function open(caps: OrgCapability[] | undefined, status: AssistantStatus) {
  await renderApp('/admin/templates', {
    session: 'admin',
    memberships: [member(caps)],
    selectedOrg: 'org1',
    handlers: {
      '/api/v1/templates': () => json({ items: [templateSummary()], nextCursor: null }),
      '/api/v1/templates/previews': previewsHandler,
      '/api/v1/assistant/status': statusHandler(status),
    },
  });
  await screen.findByRole('link', { name: 'Copper card' });
}

describe('Describe it entry', () => {
  it('shows with templates:author while the assistant is available', async () => {
    await open(undefined, statusFixture());
    expect(await screen.findByRole('link', { name: 'Describe it' })).toBeInTheDocument();
  });

  it('stays hidden without templates:author', async () => {
    await open(
      OrgCapabilitySchema.options.filter((c) => c !== 'templates:author'),
      statusFixture(),
    );
    expect(screen.queryByRole('link', { name: 'Describe it' })).toBeNull();
  });

  it('stays hidden when the platform is off', async () => {
    await open(undefined, statusFixture({ available: false, reason: 'platform_off' }));
    expect(screen.queryByRole('link', { name: 'Describe it' })).toBeNull();
  });

  it('stays hidden when the org is off', async () => {
    await open(undefined, statusFixture({ available: false, reason: 'org_off' }));
    expect(screen.queryByRole('link', { name: 'Describe it' })).toBeNull();
  });

  it('stays visible while the budget is paused', async () => {
    await open(
      undefined,
      statusFixture({ available: false, reason: 'budget_paused', paused: true }),
    );
    expect(await screen.findByRole('link', { name: 'Describe it' })).toBeInTheDocument();
  });
});

describe('Describe it entry on Blueprints', () => {
  const blueprints = (caps: OrgCapability[] | undefined, status: AssistantStatus) =>
    renderApp('/admin/blueprints', {
      session: 'admin',
      memberships: [member(caps)],
      selectedOrg: 'org1',
      handlers: {
        '/api/v1/templates': () =>
          json({ items: [templateSummary({ blueprint: true })], nextCursor: null }),
        '/api/v1/templates/previews': previewsHandler,
        '/api/v1/assistant/status': statusHandler(status),
      },
    });

  it('links to the create flow', async () => {
    await blueprints(undefined, statusFixture());
    const link = await screen.findByRole('link', { name: 'Describe it' });
    expect(link.getAttribute('href')).toContain('/templates/describe');
  });

  it('stays hidden without templates:author', async () => {
    await blueprints(
      OrgCapabilitySchema.options.filter((c) => c !== 'templates:author'),
      statusFixture(),
    );
    await screen.findByRole('heading', { name: 'Blueprints' });
    expect(screen.queryByRole('link', { name: 'Describe it' })).toBeNull();
  });

  it('stays hidden when the org is off', async () => {
    await blueprints(undefined, statusFixture({ available: false, reason: 'org_off' }));
    await screen.findByRole('heading', { name: 'Blueprints' });
    expect(screen.queryByRole('link', { name: 'Describe it' })).toBeNull();
  });
});
