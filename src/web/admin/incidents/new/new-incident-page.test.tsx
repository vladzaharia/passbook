import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { NOTICE_COPY } from '@/shared/copy/notices.ts';
import { json, problem, renderApp } from '@/web/lib/test-utils.tsx';
import { PreviewStage } from './preview-stage.tsx';
import { draftSurfaces, StepReview, surfaceRows } from './step-review.tsx';
import type { IncidentDraft } from './use-incident-form.ts';

const NEW = '/admin/platform/incidents/new';
const API = '/api/v1/status/incidents';
const NOW = 1_800_000_000_000;

const org = (id: string, name: string) => ({
  id,
  name,
  slug: id,
  status: 'active',
  createdAt: 1,
  counts: { passes: 0, templates: 0, connections: 0, apiKeys: 0 },
  countsCapped: false,
});
const ORGS = [org('o1', 'Rain City Fit'), org('o2', 'Northwind Climbing'), org('o3', 'Harbor Gym')];

const created = {
  id: 'inc1',
  title: 'T',
  note: 'N',
  component: null,
  impact: 'degraded',
  status: 'investigating',
  startedAt: NOW,
  updatedAt: NOW,
  resolvedAt: null,
  titleEditedAt: null,
  withdrawnAt: null,
  audience: 'all',
  orgs: [],
  updates: [],
};

function setup(post?: (body: unknown) => Response) {
  const bodies: unknown[] = [];
  const open = renderApp(NEW, {
    session: 'admin',
    handlers: {
      '/api/v1/orgs': () => json({ items: ORGS, nextCursor: null }),
      [API]: (_url, init) => {
        const body = JSON.parse(String(init?.body ?? '{}'));
        bodies.push(body);
        return post ? post(body) : json(created, 201);
      },
    },
  });
  return { bodies, open };
}

const next = (user: ReturnType<typeof userEvent.setup>) =>
  user.click(screen.getByRole('button', { name: /^(Next|Review)$/ }));

async function fill(
  user: ReturnType<typeof userEvent.setup>,
  title = 'Scanning slow',
  note = 'Looking.',
) {
  await user.clear(await screen.findByLabelText(/^Title/));
  await user.type(screen.getByLabelText(/^Title/), title);
  await user.clear(screen.getByLabelText(/^First update/));
  await user.type(screen.getByLabelText(/^First update/), note);
}

describe('new incident wizard', () => {
  it('a preset fills the title, component, impact and first update', async () => {
    const user = userEvent.setup();
    const { open } = setup();
    await open;
    await user.click(await screen.findByRole('radio', { name: /Wallet pass updates delayed/ }));
    await next(user);
    expect(await screen.findByLabelText(/^Title/)).toHaveValue('Wallet pass updates delayed');
    expect(screen.getByLabelText(/^First update/)).toHaveValue(
      'Updates to Apple Wallet passes are reaching devices late. We are investigating.',
    );
    expect(screen.getByRole('combobox', { name: /Component/ })).toHaveTextContent('Apple push');
    expect(screen.getByRole('radio', { name: /Degraded/ })).toBeChecked();
    expect(screen.getByText(/\d+ \/ 120/)).toBeInTheDocument();
  });

  it('blocks the Incident step until there is a title and an update', async () => {
    const user = userEvent.setup();
    await setup().open;
    await user.click(await screen.findByRole('radio', { name: /Start blank/ }));
    await next(user);
    await screen.findByLabelText(/^Title/);
    await next(user);
    expect(await screen.findByText('Add a title.')).toBeInTheDocument();
    expect(screen.getByText('Add the first update.')).toBeInTheDocument();
    expect(screen.getByLabelText(/^Title/)).toBeInTheDocument();
  });

  it('blocks Audience on specific organizations until one is picked', async () => {
    const user = userEvent.setup();
    await setup().open;
    await user.click(await screen.findByRole('radio', { name: /Start blank/ }));
    await next(user);
    await fill(user);
    await next(user);
    await user.click(await screen.findByRole('radio', { name: /Specific organizations/ }));
    await next(user);
    expect((await screen.findAllByText('Pick an organization.')).length).toBeGreaterThan(0);
    await user.click(await screen.findByRole('checkbox', { name: 'Harbor Gym' }));
    expect(screen.getByText('1 / 50')).toBeInTheDocument();
    await next(user);
    expect(await screen.findByRole('heading', { name: 'Review' })).toBeInTheDocument();
  });

  it('sends Everyone as audience all and submits once, then opens the incident', async () => {
    const user = userEvent.setup();
    const { bodies, open } = setup();
    const { router } = await open;
    await user.click(await screen.findByRole('radio', { name: /Start blank/ }));
    await next(user);
    await fill(user);
    await next(user);
    await next(user);
    await screen.findByText('Opens now and shows on 3 surfaces.');
    await user.dblClick(screen.getByRole('button', { name: 'Open incident' }));
    await waitFor(() =>
      expect(router.state.location.pathname).toBe('/admin/platform/incidents/inc1'),
    );
    expect(bodies).toEqual([
      {
        title: 'Scanning slow',
        note: 'Looking.',
        component: null,
        impact: 'degraded',
        status: 'investigating',
        audience: { kind: 'all' },
      },
    ]);
  });

  it('sends the picked organizations', async () => {
    const user = userEvent.setup();
    const { bodies, open } = setup();
    await open;
    await user.click(await screen.findByRole('radio', { name: /Start blank/ }));
    await next(user);
    await fill(user);
    await next(user);
    await user.click(await screen.findByRole('radio', { name: /Specific organizations/ }));
    await user.click(await screen.findByRole('checkbox', { name: 'Rain City Fit' }));
    await user.click(screen.getByRole('checkbox', { name: 'Harbor Gym' }));
    await next(user);
    await user.click(await screen.findByRole('button', { name: 'Open incident' }));
    await waitFor(() => expect(bodies).toHaveLength(1));
    expect(bodies[0]).toMatchObject({ audience: { kind: 'orgs', orgIds: ['o1', 'o3'] } });
  });

  it('shows INCIDENT_NAMES_ORG on Review and holds Open incident until the text changes', async () => {
    const user = userEvent.setup();
    const { open } = setup(() =>
      problem(422, 'INCIDENT_NAMES_ORG', 'A note cannot name an organization.', [
        { path: 'note', message: 'Names the organization "Northwind Climbing". Remove it.' },
      ]),
    );
    await open;
    await user.click(await screen.findByRole('radio', { name: /Start blank/ }));
    await next(user);
    await fill(user, 'Slow', 'Northwind Climbing is affected.');
    await next(user);
    await user.click(await screen.findByRole('radio', { name: /Specific organizations/ }));
    await user.click(await screen.findByRole('checkbox', { name: 'Rain City Fit' }));
    await next(user);
    await user.click(await screen.findByRole('button', { name: 'Open incident' }));
    expect(
      await screen.findByText('Names the organization "Northwind Climbing". Remove it.'),
    ).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Review' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Open incident' })).toHaveAttribute(
      'aria-disabled',
      'true',
    );
    expect(screen.getByText(/Fix the update text/)).toBeInTheDocument();
  });
});

const draft = (over: Partial<IncidentDraft>): IncidentDraft => ({
  start: 'blank',
  title: 'T',
  note: 'N',
  component: 'all',
  impact: 'degraded',
  status: 'investigating',
  audience: 'all',
  orgs: [],
  ...over,
});

describe('review surfaces', () => {
  const verdicts = (d: IncidentDraft) => {
    render(<StepReview draft={d} refusal={null} now={NOW} onEdit={() => {}} />);
    const where = screen.getByRole('region', { name: 'Where it will show' });
    const verdict = (surface: string) =>
      within(within(where).getByText(surface).closest('li') as HTMLElement).getByText(/^(Yes|No)$/)
        .textContent;
    return {
      public: verdict('Public status page'),
      banner: verdict('Console banner'),
      scanners: verdict('Scanners'),
    };
  };

  it('a platform-wide outage on the API shows on all three, pinned', () => {
    const d = draft({ component: 'api', impact: 'outage' });
    expect(verdicts(d)).toEqual({ public: 'Yes', banner: 'Yes', scanners: 'Yes' });
    expect(surfaceRows(d, NOW).count).toBe(3);
    expect(draftSurfaces(d, NOW).dismissible).toBe(false);
  });

  it('a targeted incident is not on the public page', () => {
    const d = draft({
      component: 'scanning',
      impact: 'degraded',
      audience: 'orgs',
      orgs: [{ id: 'o1', name: 'Rain City Fit' }],
    });
    expect(verdicts(d)).toEqual({ public: 'No', banner: 'Yes', scanners: 'Yes' });
  });

  it('a Notice on Email is not on scanners, and the reason is the rule', () => {
    const d = draft({ component: 'email', impact: 'notice' });
    expect(verdicts(d)).toEqual({ public: 'Yes', banner: 'Yes', scanners: 'No' });
    expect(
      screen.getByText('Needs Scanning, or Whole service or API at Degraded or Outage'),
    ).toBeInTheDocument();
  });

  it('an open Outage has no dismiss control in the banner preview', () => {
    const open = draft({ component: 'api', impact: 'outage' });
    const props = { title: 'T', status: 'investigating', updatedAt: NOW, text: 'N' } as const;
    const { rerender } = render(
      <PreviewStage
        {...props}
        impact="outage"
        surfaces={draftSurfaces(open, NOW)}
        dismissible={draftSurfaces(open, NOW).dismissible}
      />,
    );
    expect(screen.queryByRole('button', { name: NOTICE_COPY.dismiss, hidden: true })).toBeNull();
    const degraded = draft({ component: 'api', impact: 'degraded' });
    rerender(
      <PreviewStage
        {...props}
        impact="degraded"
        surfaces={draftSurfaces(degraded, NOW)}
        dismissible={draftSurfaces(degraded, NOW).dismissible}
      />,
    );
    expect(
      screen.getByRole('button', { name: NOTICE_COPY.dismiss, hidden: true }),
    ).toBeInTheDocument();
  });
});
