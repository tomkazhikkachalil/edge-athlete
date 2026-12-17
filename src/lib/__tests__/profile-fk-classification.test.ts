import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { DEPARTED_EDITOR_STAMPS, PROFILE_FK_POLICY } from '../account-departure';
import { inlineProfileKeys, profileForeignKeys } from './helpers/live-schema';

/**
 * Departed accounts (migration 238): when the deletion engine KEEPS a profile
 * row as a tombstone, the 73 `ON DELETE CASCADE` foreign keys onto
 * profiles(id) stop cleaning up after the person. Every one of them must be
 * classified in PROFILE_FK_POLICY — the result survives, the engine deletes
 * it, or the engine decides row by row — so a table added later cannot leave
 * personal data behind a tombstone unseen. Read from the baseline plus every
 * migration above its head (the live state, from files).
 */
describe('every cascading FK onto profiles is classified for a departed row', () => {
  const fks = profileForeignKeys();
  const cascading = [...fks].filter(([, action]) => action === 'CASCADE').map(([k]) => k).sort();

  it('reads a plausible set (the parser found the baseline)', () => {
    expect(cascading.length).toBeGreaterThan(60);
    expect(cascading).toContain('posts.profile_id');
  });

  it('reads a key declared on its column (CREATE TABLE, ADD COLUMN), not only a named constraint', () => {
    const sql = [
      'CREATE TABLE IF NOT EXISTS public.a_table (',
      '  profile_id uuid PRIMARY KEY REFERENCES public.profiles(id) ON DELETE CASCADE,',
      '  updated_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,',
      '  other_id uuid REFERENCES public.posts(id) ON DELETE CASCADE',
      ');',
      'ALTER TABLE public.b_table',
      '  ADD COLUMN IF NOT EXISTS created_by uuid REFERENCES profiles(id);',
    ].join('\n');
    expect(inlineProfileKeys(sql).map(k => `${k.table}.${k.column} ${k.action}`)).toEqual([
      'a_table.profile_id CASCADE',
      'a_table.updated_by SET NULL',
      'b_table.created_by NO ACTION',
    ]);
    // the two tables this was missed on (336, 339)
    expect(fks.get('training_settings.profile_id')).toBe('CASCADE');
    expect(fks.get('guardian_profile_switches.profile_id')).toBe('CASCADE');
    expect(fks.get('guardian_profile_switches.updated_by')).toBe('SET NULL');
  });

  it('every cascading FK has a policy', () => {
    const missing = cascading.filter(k => !(k in PROFILE_FK_POLICY));
    expect(missing).toEqual([]);
  });

  it('no policy names an FK that no longer cascades (the list stays true)', () => {
    const stale = Object.keys(PROFILE_FK_POLICY).filter(k => !cascading.includes(k));
    expect(stale).toEqual([]);
  });

  it('238 made athlete_performances SET NULL (the dataset outlives the person)', () => {
    expect(fks.get('athlete_performances.profile_id')).toBe('SET NULL');
  });

  it('a family\'s editor stamps are SET NULL keys the engine clears on a kept row', () => {
    const engine = fs.readFileSync(path.join(process.cwd(), 'src/lib/account-deletion.ts'), 'utf8');
    expect([...DEPARTED_EDITOR_STAMPS].sort()).toEqual([
      'athlete_controls.updated_by',
      'athlete_family_settings.updated_by',
      'control_agreements.decided_by',
      'control_asks.decided_by',
      'guardian_profile_switches.updated_by',
    ]);
    // Three are SET NULL keys; the two from 327 carry no key at all. None cascades, and each is nullable.
    const keyless = ['athlete_family_settings.updated_by', 'control_agreements.decided_by'];
    for (const stamp of DEPARTED_EDITOR_STAMPS) expect(fks.get(stamp), stamp).toBe(keyless.includes(stamp) ? undefined : 'SET NULL');
    const m327 = fs.readFileSync(path.join(process.cwd(), 'database/migrations/327_family_managers.sql'), 'utf8');
    expect(m327).toMatch(/CREATE TABLE IF NOT EXISTS public\.athlete_family_settings \([\s\S]*?\n  updated_by uuid,/);
    expect(m327).toMatch(/CREATE TABLE IF NOT EXISTS public\.control_agreements \([\s\S]*?\n  decided_by uuid,/);
    expect(engine).toMatch(/for \(const stamp of DEPARTED_EDITOR_STAMPS\) \{\s*const \[table, column\] = stamp\.split\('\.'\);\s*await check\(`clear \$\{stamp\}`, admin\.from\(table\)\.update\(\{ \[column\]: null \}\)\.eq\(column, userId\)\);/);
  });

  it('the results Tom named survive', () => {
    for (const k of [
      'competition_entries.profile_id',
      'contest_stat_lines.profile_id',
      'sport_event_participants.profile_id',
      'sport_event_stat_lines.profile_id',
      'sport_events.host_profile_id',
    ]) expect(PROFILE_FK_POLICY[k], k).toBe('survives');
  });

  it('the engine deletes every "goes" entry by name, and handles every "engine" table', () => {
    const engine = fs.readFileSync(path.join(process.cwd(), 'src/lib/account-deletion.ts'), 'utf8');
    const missing: string[] = [];
    for (const [key, policy] of Object.entries(PROFILE_FK_POLICY)) {
      const [table, column] = key.split('.');
      if (policy === 'goes' && !engine.includes(`mustDelete('${table}', '${column}')`)) missing.push(key);
      if (policy === 'engine' && !engine.includes(`'${table}'`)) missing.push(key);
    }
    expect(missing).toEqual([]);
  });
});
