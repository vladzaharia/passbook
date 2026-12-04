import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import { STEP_UP_ACTIONS } from '@/shared/copy/step-up-actions.ts';
import { dismissStepUp, runStepUpRetry, setStepUpPhase, stepUpState } from '@/web/lib/step-up.ts';
import { json, membershipFixture, problem, renderApp } from '@/web/lib/test-utils.tsx';
import { planFixture } from '../plan/plan-fixtures.ts';
import { brandFixture, listFixture, orgBrand } from './fixtures.ts';

afterEach(dismissStepUp);

const stepUp = () => problem(403, 'STEP_UP_REQUIRED', 'Confirm.');

describe('Brand step-up', () => {
  it('names the create, then retries it once without making the brand again', async () => {
    const calls: string[] = [];
    const user = userEvent.setup();
    await renderApp('/admin/o/o1/brand?tab=brands', {
      session: 'user',
      memberships: [membershipFixture('o1', { orgName: 'Northside Climbing' })],
      handlers: {
        '/api/v1/orgs/o1/brands': (_u, init) => {
          if (init?.method === 'POST') {
            calls.push('brand');
            return json(brandFixture({ id: 'b9', name: 'Summit', apple: null }), 201);
          }
          return json(listFixture([orgBrand()], { limit: 5 }));
        },
        '/api/v1/orgs/o1/plan': () => json(planFixture({ preset: 'premium' })),
        '/api/v1/orgs/o1/identities/apple': () => {
          calls.push('apple');
          return calls.filter((c) => c === 'apple').length === 1 ? stepUp() : json({}, 202);
        },
      },
    });
    await user.click(await screen.findByRole('button', { name: 'New brand' }));
    const dialog = await screen.findByRole('dialog', { name: 'New brand' });
    await user.type(within(dialog).getByLabelText(/Brand name/), 'Summit');
    await user.click(within(dialog).getByRole('button', { name: /Next/ }));
    await user.click(within(dialog).getByRole('button', { name: /Next/ }));
    await user.click(within(dialog).getByRole('button', { name: 'Create brand' }));
    await waitFor(() => expect(stepUpState().phase).toBe('asked'));
    expect(stepUpState().label).toBe(STEP_UP_ACTIONS.createBrand.label);
    expect(stepUpState().retry?.label).toBe(STEP_UP_ACTIONS.createBrand.retry);
    setStepUpPhase('confirmed');
    await runStepUpRetry();
    await waitFor(() => expect(calls).toEqual(['brand', 'apple', 'apple']));
  });

  it('names the retire and retries it from the dialog', async () => {
    const posts: unknown[] = [];
    const user = userEvent.setup();
    await renderApp('/admin/o/o1/brand/brands/b1', {
      session: 'user',
      memberships: [membershipFixture('o1')],
      handlers: {
        '/api/v1/orgs/o1/brands/b1': () => json(brandFixture()),
        '/api/v1/identities/i1/retire': (_u, init) => {
          posts.push(JSON.parse(String(init?.body)));
          return posts.length === 1 ? stepUp() : json({}, 200);
        },
      },
    });
    await user.click(await screen.findByRole('button', { name: /More/ }));
    await user.click(await screen.findByRole('menuitem', { name: 'Retire Apple ID' }));
    const dialog = await screen.findByRole('dialog', { name: 'Retire this Apple ID?' });
    await user.type(within(dialog).getByRole('textbox'), 'Northside Kids');
    await user.click(within(dialog).getByRole('button', { name: 'Retire' }));
    await waitFor(() => expect(stepUpState().phase).toBe('asked'));
    expect(stepUpState().label).toBe(STEP_UP_ACTIONS.retireApple.label);
    expect(stepUpState().retry?.label).toBe(STEP_UP_ACTIONS.retireApple.retry);
    setStepUpPhase('confirmed');
    await runStepUpRetry();
    await waitFor(() => expect(posts).toHaveLength(2));
    expect(posts[1]).toEqual({ confirm: 'Northside Kids' });
  });
});
