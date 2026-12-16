import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'fs';
import { join } from 'path';

// Training tab redesign, Task F2 (migration 346, Dec 16 2026): the workout and body tables are server
// only. The database refuses the two browser roles; this file keeps the code from growing a reader that
// would need them back.

const ROOT = process.cwd();
const TABLES = ['workout_sessions', 'workout_exercises', 'workout_sets', 'athlete_vitals'] as const;
const read = (path: string) => readFileSync(join(ROOT, path), 'utf8');

function sources(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(join(ROOT, dir))) {
    const path = `${dir}/${name}`;
    if (statSync(join(ROOT, path)).isDirectory()) {
      if (name !== '__tests__' && name !== 'node_modules') sources(path, out);
    } else if (/\.tsx?$/.test(name)) out.push(path);
  }
  return out;
}

/** A query on one of the four tables: `.from('<table>')`, or the table embedded in another select. */
const QUERY = new RegExp(`from\\('(${TABLES.join('|')})'\\)|\\b(${TABLES.join('|')})\\s*(![a-z_]+)?\\s*\\(`);

describe('the workout and body tables are server only (346)', () => {
  const readers = sources('src').filter(path => QUERY.test(read(path)));

  it('the migration takes every privilege from the browser roles and keeps the service role', () => {
    const sql = read('database/migrations/346_workout_tables_server_only.sql');
    for (const table of TABLES) {
      expect(sql, table).toMatch(new RegExp(`REVOKE ALL ON TABLE public\\.${table}\\s+FROM PUBLIC, anon, authenticated;`));
      expect(sql, table).toMatch(new RegExp(`GRANT ALL ON TABLE public\\.${table}\\s+TO service_role;`));
    }
    // No row is touched and no row rule is dropped: the reversal is a grant.
    expect(sql).not.toMatch(/^\s*(DROP POLICY|DELETE FROM|UPDATE |ALTER TABLE)/im);
    expect(sql).not.toMatch(/^\s*GRANT [^;]*\b(anon|authenticated)\b/im);
    expect(sql).toContain("VALUES (346, '346_workout_tables_server_only.sql')");
  });

  it('the tables have readers, and none of them runs in a browser', () => {
    expect(readers.length).toBeGreaterThan(20);
    for (const path of readers) {
      const text = read(path);
      expect(/^['"]use client['"]/m.test(text), `${path} is a client file`).toBe(false);
      expect(/^src\/(components|hooks)\//.test(path), `${path} is under components or hooks`).toBe(false);
      expect(/\/page\.tsx$|\/layout\.tsx$/.test(path), `${path} is a page`).toBe(false);
    }
  });

  it('no reader holds the browser database client', () => {
    for (const path of readers) {
      const text = read(path);
      expect(text, path).not.toMatch(/createBrowserClient|from '@\/lib\/supabase'|from '@\/lib\/supabase-browser'/);
    }
  });
});
