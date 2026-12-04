import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';

// Migration 325: the chat tables are written by the server only. The routes
// are where blocks, a guardian's hold, a frozen thread and rate limits are
// checked; a browser write would skip all of them. This pins both halves:
// the database refuses, and no browser code tries.

const ROOT = process.cwd();
const sql = readFileSync(path.join(ROOT, 'database/migrations/325_chat_tables_server_only.sql'), 'utf8');
const TABLES = ['conversation_participants', 'conversations', 'messages'];

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) walk(full, out);
    else if (/\.(ts|tsx)$/.test(name)) out.push(full);
  }
  return out;
}

describe('chat tables are server-written (325)', () => {
  it('drops the four browser write policies', () => {
    for (const name of [
      'Users can update own participant row',
      'Participants can update group settings',
      'Participants can insert messages',
      'Sender can soft-delete own message',
    ]) {
      expect(sql).toContain(`DROP POLICY IF EXISTS "${name}"`);
    }
    expect(sql).not.toMatch(/DROP POLICY IF EXISTS "Participants can view/);
  });

  it('revokes every write from anon and authenticated, and never SELECT', () => {
    for (const table of TABLES) {
      expect(sql).toContain(`REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON TABLE public.${table} FROM anon, authenticated;`);
    }
    expect(sql).not.toMatch(/REVOKE[^;]*SELECT/);
  });

  it('no client component or hook touches these tables directly', () => {
    const offenders = [...walk(path.join(ROOT, 'src/components')), ...walk(path.join(ROOT, 'src/hooks')), ...walk(path.join(ROOT, 'src/app/(app)'))]
      .filter(file => new RegExp(`\\.from\\('(${TABLES.join('|')})'\\)`).test(readFileSync(file, 'utf8')))
      .map(file => path.relative(ROOT, file));
    expect(offenders).toEqual([]);
  });
});
