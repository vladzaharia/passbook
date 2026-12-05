import { render, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { SetupItem } from '@/shared/contracts/idp-setup.ts';
import { planText, reasonText, SetupRow } from './setup-rows.tsx';

const groups = (rows: NonNullable<SetupItem['rows']>, status: SetupItem['status'] = 'needed') =>
  ({ key: 'groups', status, rows }) as SetupItem;

const MIXED = groups([
  {
    key: 'platform_admin',
    state: 'needed',
    name: 'passbook_platform_admins',
    action: 'rename',
    from: 'wallet_admins',
  },
  { key: 'console', state: 'needed', name: 'passbook_console', action: 'create' },
  { key: 'developer', state: 'needed', name: 'passbook_developer', action: 'create' },
  { key: 'personal', state: 'needed', name: 'passbook_personal', action: 'use' },
  { key: 'users', state: 'placed', name: 'passbook_users', action: 'done' },
]);

const chips = () => within(screen.getByRole('list', { name: /detail/i })).getAllByRole('listitem');

describe('groups item', () => {
  it('words a blocked protected rename on the item in a few words', () => {
    const item = {
      key: 'groups',
      status: 'blocked',
      owner: true,
      reason: 'rename_shared:2',
    } as SetupItem;
    expect(reasonText(item)).toBe('Used by 2 other apps.');
  });

  it('shows each group name with its action word', () => {
    render(
      <ul>
        <SetupRow item={MIXED} n={4} origin={null} />
      </ul>,
    );
    expect(chips().map((c) => c.textContent)).toEqual([
      'passbook_platform_adminsRename from wallet_admins',
      'passbook_consoleCreate',
      'passbook_developerCreate',
      'passbook_personalUse existing',
      'passbook_usersDone',
    ]);
  });

  it('counts actions in a fixed order and omits zeros', () => {
    expect(planText(MIXED)).toBe('Create 2 · Use 1 · Rename 1');
    expect(planText(groups([{ key: 'users', state: 'needed', name: 'u', action: 'use' }]))).toBe(
      'Use 1',
    );
  });

  it('words a blocked rename by its reason', () => {
    const item = groups([
      {
        key: 'console',
        state: 'needed',
        name: 'passbook_console',
        action: 'blocked',
        from: 'wallet_org_admins',
        reason: 'rename_shared:2',
      },
      {
        key: 'users',
        state: 'needed',
        name: 'passbook_users',
        action: 'blocked',
        reason: 'rename_ldap',
      },
      {
        key: 'developer',
        state: 'needed',
        name: 'passbook_developer',
        action: 'blocked',
        reason: 'rename_recorded',
      },
    ]);
    render(
      <ul>
        <SetupRow item={item} n={4} origin={null} />
      </ul>,
    );
    expect(chips().map((c) => c.textContent)).toEqual([
      'passbook_consoleUsed by 2 other apps',
      'passbook_usersSynced from LDAP',
      'passbook_developerAlready linked',
    ]);
    expect(planText(item)).toBe('Blocked 3');
  });

  it('words a create past a blocked rename with its reason', () => {
    const item = groups([
      {
        key: 'console',
        state: 'needed',
        name: 'passbook_console',
        action: 'create',
        from: 'wallet_org_admins',
        reason: 'rename_shared:1',
      },
    ]);
    render(
      <ul>
        <SetupRow item={item} n={4} origin={null} />
      </ul>,
    );
    expect(chips().map((c) => c.textContent)).toEqual([
      'passbook_consoleCreate · Used by 1 other app',
    ]);
    expect(planText(item)).toBe('Create 1');
  });

  it('never offers to create the platform admin group, with or without a plan', () => {
    expect(planText(MIXED)).not.toMatch(/Create 3/);
    const old = groups([
      { key: 'platform_admin', state: 'needed' },
      { key: 'users', state: 'needed' },
    ]);
    expect(planText(old)).toBe('Create 1 group');
    render(
      <ul>
        <SetupRow item={old} n={4} origin={null} />
      </ul>,
    );
    expect(chips().map((c) => c.textContent)).toEqual(['platform_adminNeeded', 'usersNeeded']);
  });
});

describe('owner step', () => {
  const owner = {
    key: 'client',
    status: 'blocked',
    owner: true,
    reason: 'client_not_found',
  } as SetupItem;

  it('shows the Polaris ID link and an open check as instructions', () => {
    render(
      <ul>
        <SetupRow item={owner} n={3} origin="https://id.example.com" />
      </ul>,
    );
    expect(screen.getByText('In Polaris ID')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Open Polaris ID/ })).toHaveAttribute(
      'href',
      'https://id.example.com',
    );
    expect(screen.getByText('Not done yet. Use Check now after.')).toBeInTheDocument();
  });

  it('keeps the runbook link on an owner step that is not blocked', () => {
    render(
      <ul>
        <SetupRow item={{ ...owner, status: 'needed' }} n={3} origin="https://id.example.com" />
      </ul>,
    );
    expect(screen.queryByText('Finish in Polaris ID')).toBeNull();
    expect(screen.getByRole('link', { name: /Runbook/ })).toBeInTheDocument();
  });

  it('has no link when Polaris ID has no origin', () => {
    render(
      <ul>
        <SetupRow item={owner} n={3} origin={null} />
      </ul>,
    );
    expect(screen.queryByRole('link', { name: /Open Polaris ID/ })).toBeNull();
    expect(screen.getByText('Not done yet. Use Check now after.')).toBeInTheDocument();
  });

  it('shows no instructions for a step the owner is not blocking', () => {
    render(
      <ul>
        <SetupRow item={{ ...owner, owner: false }} n={3} origin="https://id.example.com" />
      </ul>,
    );
    expect(screen.queryByText('Not done yet. Use Check now after.')).toBeNull();
  });
});
