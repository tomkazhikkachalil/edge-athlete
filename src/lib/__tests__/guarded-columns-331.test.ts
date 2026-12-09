import { readFileSync } from 'fs';
import { join } from 'path';
import { describe, it, expect } from 'vitest';

// Migration 331: a browser session cannot write the columns a route decides.
// The behaviour is proven against the database in e2e/guarded-columns.spec.ts;
// this pins the file's shape so an edit cannot quietly drop a column.
const sql = readFileSync(join(process.cwd(), 'database/migrations/331_browser_cannot_write_guarded_columns.sql'), 'utf8');

describe('331: the database holds what a route decides', () => {
  it('holds supervision, the date-of-birth lock and moderation for every account', () => {
    for (const col of ['supervision_state', 'dob_locked', 'moderation_state', 'moderation_until']) {
      expect(sql).toContain(`NEW.${col} := OLD.${col};`);
    }
  });
  it('holds a managed athlete\'s safety settings and identity facts: the list PUT /api/profile strips', () => {
    const route = readFileSync(join(process.cwd(), 'src/app/api/profile/route.ts'), 'utf8');
    const list = route.match(/SUPERVISED_LOCKED_FIELDS = \[([\s\S]*?)\]/)?.[1].match(/'([a-z_]+)'/g)?.map(s => s.slice(1, -1)) ?? [];
    expect(list.length).toBeGreaterThanOrEqual(6);
    for (const col of list) expect(sql, col).toContain(`NEW.${col} := OLD.${col};`);
  });
  it('only a browser is held; the trigger runs first', () => {
    expect(sql.match(/caller NOT IN \('authenticated', 'anon'\)/g)).toHaveLength(2);
    expect(sql).toContain('CREATE TRIGGER a_guard_profile_columns BEFORE UPDATE ON public.profiles');
    expect(sql).toContain('CREATE TRIGGER a_guard_post_status BEFORE INSERT OR UPDATE ON public.posts');
  });
  it('a managed athlete\'s post: new rows wait, status only moves to waiting or draft, a post taken down stays down', () => {
    expect(sql).toContain("NEW.status := 'pending_approval';");
    expect(sql).toContain("NEW.status NOT IN ('pending_approval', 'draft')");
    expect(sql).toContain("OLD.status IN ('hidden', 'profile_hidden')");
    expect(sql).toMatch(/guard_post_status\(\)[\s\S]*?SECURITY DEFINER\s+SET search_path TO ''/);
  });
});
