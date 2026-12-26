/// <reference types="vite/client" />
import { describe, expect, test } from 'vitest';
import { accessProblems, agentMayRun, type Declared } from './lib/access';
import { COMMANDS, TOOLS } from './tools/registry';

test('every command in the registry declares its module and what agents may do with it', () => {
  expect(accessProblems(COMMANDS)).toEqual([]);
});

test('agents keep exactly the tools they had before access was declared', () => {
  const peopleOnly = COMMANDS.filter((c) => !agentMayRun(c)).map((c) => c.name);
  expect(peopleOnly.sort()).toEqual([
    'accept_partner_code',
    'add_transaction',
    'answer_partner_invite',
    'approve_connection',
    'cancel_partner_invite',
    'capture_alerts',
    'confirm_money_provider',
    'confirm_statement',
    'connect_money_provider',
    'create_alert_key',
    'create_api_token',
    'create_partner_display',
    'create_partner_link',
    'delete_account',
    'delete_note',
    'delete_transaction',
    'deny_connection',
    'discard_statement',
    'disconnect_app',
    'disconnect_money_provider',
    'ensure_profile',
    'export_my_data',
    'finish_onboarding',
    'get_account_data',
    'get_activity_feed',
    'get_agent_marks',
    'get_money_links',
    'get_partner_invite',
    'get_provider_snapshot',
    'get_sign_in_methods',
    'get_spotify_sdk_token',
    'get_training_weeks',
    'get_whoop_week',
    'get_whoop_workout_records',
    'import_statement',
    'keep_statement_original',
    'list_notes_part',
    'mark_self_transfer',
    'note_from_inbox_item',
    'pin_note',
    'remove_partner',
    'restore_note',
    'revoke_partner_display',
    'schedule_inbox_item',
    'set_alert_capture',
    'set_budget',
    'set_partner_sharing',
    'set_statement_line',
    'split_transaction',
    'triage_inbox_item',
    'undo_activity',
    'unschedule_inbox_item',
    'update_note',
    'update_transaction',
    'write_journal',
  ]);
  expect(TOOLS.length).toBe(COMMANDS.length - peopleOnly.length);
});

describe('the check fails', () => {
  const query = (access?: unknown): Declared => ({ name: 'list_things', kind: 'query', access });
  const mutation = (access?: unknown): Declared => ({ name: 'add_thing', kind: 'mutation', access });

  test('on a command with no access declaration', () => {
    expect(accessProblems([query()])).toEqual([
      "command list_things declares no access: add access(module, 'read' | 'write' | 'none')",
    ]);
  });

  test('on an unknown module or agent level', () => {
    expect(accessProblems([query({ module: 'crypto', agent: 'read' })])[0]).toMatch(/names module "crypto"/);
    expect(accessProblems([query({ module: 'plan', agent: 'admin' })])[0]).toMatch(/gives agents "admin"/);
  });

  test('on a money or email command that lets agents write without an opt-in', () => {
    for (const module of ['money', 'email', 'inbox', 'notes']) {
      expect(accessProblems([mutation({ module, agent: 'write' })])).toEqual([
        `command add_thing lets agents write ${module}, a sensitive module: declare 'read', or say why in agentWriteOptIn`,
      ]);
    }
    expect(accessProblems([mutation({ module: 'money', agent: 'write', agentWriteOptIn: ' ' })])).toHaveLength(1);
  });

  test('on a query that claims write access, or an opt-in where none is needed', () => {
    expect(accessProblems([query({ module: 'plan', agent: 'write' })])[0]).toMatch(/only reads/);
    expect(accessProblems([mutation({ module: 'plan', agent: 'write', agentWriteOptIn: 'why' })])[0]).toMatch(
      /remove it/,
    );
  });
});

describe('the check passes, and agents get what the declaration says', () => {
  test('a sensitive module is read-only for agents by default', () => {
    const read = { module: 'money', agent: 'read' };
    const list: Declared = { name: 'list_transactions', kind: 'query', access: read };
    const add: Declared = { name: 'add_transaction', kind: 'mutation', access: read };
    expect(accessProblems([list, add])).toEqual([]);
    expect(agentMayRun(list)).toBe(true);
    expect(agentMayRun(add)).toBe(false);
  });

  test('an explicit opt-in lets agents write a sensitive module', () => {
    const tag: Declared = {
      name: 'tag_transaction',
      kind: 'mutation',
      access: { module: 'money', agent: 'write', agentWriteOptIn: 'categorising is reversible and logged' },
    };
    expect(accessProblems([tag])).toEqual([]);
    expect(agentMayRun(tag)).toBe(true);
  });
});
