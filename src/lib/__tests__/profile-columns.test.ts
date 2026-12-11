import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { BROWSER_PROFILE_COLUMNS, BROWSER_PROFILE_SELECT, PRIVATE_PROFILE_COLUMNS, privateFieldsOf, withPrivateFields } from '../profiles/columns';
import { tableColumns } from './helpers/live-schema';

// Which profile columns a browser may read (Dec 11 2026). The table is readable by ROW, and a public
// profile's row is readable by anyone holding the public key, so a private column must not be readable
// by a browser role at all.

const src = (p: string) => fs.readFileSync(path.join(process.cwd(), 'src', p), 'utf8');

function walk(dir: string, out: string[] = []): string[] {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) {
      if (e.name !== '__tests__' && e.name !== 'node_modules') walk(full, out);
    } else if (/\.tsx?$/.test(e.name)) out.push(full);
  }
  return out;
}

describe('every profiles column is either private or readable by a browser', () => {
  it('PRIVATE ∪ BROWSER is exactly the live column set, and no column is in both', () => {
    // A column added to profiles later must be put in one list here (and granted, or not, by its
    // migration). Unlisted, it would be readable by no browser and missing from every profile the app loads.
    const all = [...PRIVATE_PROFILE_COLUMNS, ...BROWSER_PROFILE_COLUMNS];
    expect(new Set(all).size).toBe(all.length);
    expect([...all].sort()).toEqual(tableColumns('profiles'));
  });

  it('the private ones are the personal ones; settings stay readable', () => {
    expect([...PRIVATE_PROFILE_COLUMNS].sort()).toEqual(['birthday', 'dob', 'email', 'gender', 'nickname', 'phone', 'postal_code', 'recruiting_profile']);
    for (const setting of ['unit_system', 'lift_unit', 'favourite_sports']) expect(BROWSER_PROFILE_COLUMNS as readonly string[]).toContain(setting);
    // What the row rules themselves read must stay readable, or no profile row could be selected at all.
    for (const needed of ['id', 'visibility', 'departed_at', 'supervision_state']) expect(BROWSER_PROFILE_COLUMNS as readonly string[]).toContain(needed);
  });

  it('the list a browser query names holds no private column', () => {
    const named = BROWSER_PROFILE_SELECT.split(', ');
    for (const c of PRIVATE_PROFILE_COLUMNS) expect(named).not.toContain(c);
    expect(named).not.toContain('search_vector');
    expect(named.length).toBe(BROWSER_PROFILE_COLUMNS.length - 1);
  });

  it('a visitor never gets a private column from the profile route either', () => {
    const route = src('app/api/profile/route.ts');
    const list = /const OWNER_ONLY_FIELDS = \[([^\]]+)\]/.exec(route)?.[1] ?? '';
    for (const c of PRIVATE_PROFILE_COLUMNS) expect(list, c).toContain(`'${c}'`);
  });
});

describe('migration 341 and every later one grant exactly the browser list', () => {
  const dir = path.join(process.cwd(), 'database', 'migrations');
  const files = fs.readdirSync(dir).filter(f => /^\d{3}_.*\.sql$/.test(f) && Number(f.slice(0, 3)) >= 341).sort();
  // SQL with its comments removed: the header explains the grant in words.
  const sqlOf = (f: string) => fs.readFileSync(path.join(dir, f), 'utf8').replace(/--[^\n]*/g, '');

  it('341 takes the whole-table read from both browser roles and gives back the browser columns, no private one', () => {
    const sql = sqlOf('341_profiles_private_columns.sql');
    expect(sql).toMatch(/REVOKE SELECT ON public\.profiles FROM PUBLIC, anon, authenticated;/);
    const granted = /GRANT SELECT \(([^)]+)\) ON public\.profiles TO anon, authenticated;/.exec(sql)?.[1].split(',').map(s => s.trim()) ?? [];
    expect(granted).toEqual([...BROWSER_PROFILE_COLUMNS]);
  });

  it('every browser column is granted by 341 or a later migration; the whole table is never handed back', () => {
    const granted = new Set<string>();
    for (const f of files) {
      const sql = sqlOf(f);
      for (const m of sql.matchAll(/GRANT SELECT \(([^)]+)\) ON public\.profiles TO ([^;]+);/g)) {
        if (/\b(anon|authenticated|PUBLIC)\b/.test(m[2])) for (const c of m[1].split(',')) granted.add(c.trim());
      }
      expect(/GRANT (SELECT|ALL)[^;(]* ON (TABLE )?public\.profiles TO [^;]*\b(anon|authenticated|PUBLIC)\b/.test(sql), f).toBe(false);
    }
    expect([...granted].sort()).toEqual([...BROWSER_PROFILE_COLUMNS].sort());
  });

  it('a locked birth date is kept against a browser write, supervised or not', () => {
    const sql = sqlOf('341_profiles_private_columns.sql');
    expect(sql).toMatch(/IF OLD\.supervision_state = 'supervised' OR OLD\.dob_locked THEN\s+NEW\.dob := OLD\.dob;\s+NEW\.birthday := OLD\.birthday;/);
    expect(sql).toMatch(/ledger_head_expect_341/);
  });
});

describe('no browser code asks the table for every column', () => {
  // The code that runs with the public key: everything that imports the browser client.
  const browserFiles = walk(path.join(process.cwd(), 'src')).filter(f => {
    const text = fs.readFileSync(f, 'utf8');
    return /from ['"](@\/lib\/supabase|\.\/supabase|\.\.\/supabase)['"]/.test(text) && /\b(supabase|createSupabaseBrowserClient|getSupabaseBrowserClient)\b/.test(text.replace(/import[^;]+;/g, ''));
  });

  it('finds the browser code (the sign-in state is in it)', () => {
    expect(browserFiles.map(f => path.relative(process.cwd(), f))).toContain('src/lib/auth.tsx');
  });

  it('a browser read of profiles names its columns: never `*`, never a private one', () => {
    for (const file of browserFiles) {
      const text = fs.readFileSync(file, 'utf8');
      const rel = path.relative(process.cwd(), file);
      // from('profiles') followed by a select: the select must not be '*' or empty.
      for (const m of text.matchAll(/\.from\('profiles'\)\s*\.select\(([^)]*)\)/g)) {
        expect(m[1].trim(), rel).not.toBe("'*'");
        expect(m[1].trim(), rel).not.toBe('');
      }
      // An embedded profiles row: `profiles(...)`, `profiles!fk(...)`, `alias:profile_id (...)` is named too.
      for (const m of text.matchAll(/profiles(?:![a-z_]+)?\s*\(\s*\*\s*\)/g)) expect(m[0], rel).toBe('');
      // update(...).select() on profiles returns the whole row.
      expect(/\.from\('profiles'\)\s*\.update\([^)]*\)[\s\S]{0,80}?\.select\(\s*\)/.test(text), rel).toBe(false);
    }
  });

  it('the sign-in state reads the browser list, for the account and for the athletes it manages', () => {
    const auth = src('lib/auth.tsx');
    expect(auth).toContain('.select(BROWSER_PROFILE_SELECT)');
    expect(auth).toContain('profiles!profile_access_profile_id_fkey(${BROWSER_PROFILE_SELECT})');
    expect(auth).not.toContain("select('*')");
  });
});

describe('the private part of a profile', () => {
  it('the route answers for the caller alone: no profile id is read from the request', () => {
    const route = src('app/api/profile/private/route.ts');
    expect(route).toContain(".eq('id', user.id)");
    expect(route).toContain('requireAuth(request)');
    expect(route).not.toContain('searchParams');
    expect(route).not.toContain('request.json');
    expect(route).toContain("'Cache-Control': 'private, no-store'");
  });

  it('is cut from a row, a missing column as null', () => {
    expect(privateFieldsOf({ id: 'x', email: 'a@b.c', dob: '2008-05-14', full_name: 'Nia' })).toEqual({
      email: 'a@b.c', phone: null, birthday: null, dob: '2008-05-14', gender: null, postal_code: null, nickname: null, recruiting_profile: null,
    });
    expect(Object.keys(privateFieldsOf(null)).sort()).toEqual([...PRIVATE_PROFILE_COLUMNS].sort());
  });

  it('is laid over the browser profile for an editor; a null field is left off', () => {
    const merged = withPrivateFields({ id: 'x', full_name: 'Nia', phone: 'stale' } as Record<string, unknown>, { ...privateFieldsOf(null), dob: '2008-05-14', nickname: 'Nee' });
    expect(merged).toEqual({ id: 'x', full_name: 'Nia', dob: '2008-05-14', nickname: 'Nee' });
  });

  it('the editor opens only once the private fields have arrived', () => {
    const editor = src('components/EditProfileTabs.tsx');
    expect(editor).toContain('const ownPrivate = useOwnPrivateProfile(wantedOpen && !actingAs);');
    expect(editor).toContain('const isOpen = wantedOpen && (actingAs || ownPrivate.ready);');
  });
});
