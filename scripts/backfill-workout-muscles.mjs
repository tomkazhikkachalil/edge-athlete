#!/usr/bin/env node
/**
 * Fill in the muscles of older workout posts (Tom, Dec 18 2026).
 *
 * A workout post has carried `stats_data.muscles` only since Dec 9 2026 (336);
 * an older one reads "No muscle data". This adds that ONE key to each such
 * post, counted from the post's saved workout by the app's own rule
 * (`src/lib/workouts/muscle-backfill.ts`, which this script bundles and runs —
 * the rule is never restated here). A workout with no muscles to count
 * (cardio, mobility, an exercise the catalog cannot place) is left alone.
 *
 *   node scripts/backfill-workout-muscles.mjs                    # COUNT ONLY (the default): reads, writes nothing
 *   node scripts/backfill-workout-muscles.mjs --write --undo F   # writes; F (a new file) gets every post's old value first
 *   node scripts/backfill-workout-muscles.mjs --restore F        # takes back what a run wrote, where the post is unchanged since
 *
 * Target: `.env.local` (STAGING) unless `TARGET_ENV=prod`. Writing to
 * production also needs `BACKFILL_ALLOW_PROD=1`: it runs there only after
 * Tom's backup and his go. Reads and writes go through PostgREST with the
 * service key (the workout tables are service-role only since 346).
 * It never deletes a row and never touches a column but `posts.stats_data`.
 */
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join, resolve } from 'path';
import { pathToFileURL } from 'url';
import { ENV_FILE, TARGET_ENV, loadEnvFile } from './env-file.mjs';

const args = process.argv.slice(2).filter(a => a !== '--');
const write = args.includes('--write');
const valueOf = flag => (args.includes(flag) ? args[args.indexOf(flag) + 1] : undefined);
const undoPath = valueOf('--undo');
const restorePath = valueOf('--restore');
const fail = (message, code = 2) => {
  console.error(`backfill-workout-muscles: ${message}`);
  process.exit(code);
};

if (restorePath && write) fail('--restore and --write are two different runs');
if (write && (!undoPath || undoPath.startsWith('--'))) fail('--write needs --undo <file>: every old value is saved there before anything is written');
if (write && existsSync(undoPath)) fail(`${undoPath} exists already — an undo file is never overwritten; name a new one`);
if (restorePath && !existsSync(restorePath)) fail(`${restorePath} does not exist`);
if (TARGET_ENV === 'prod' && write && process.env.BACKFILL_ALLOW_PROD !== '1') fail('writing to PRODUCTION needs BACKFILL_ALLOW_PROD=1 (after the backup and the go)');
if (TARGET_ENV === 'prod' && restorePath && process.env.BACKFILL_ALLOW_PROD !== '1') fail('restoring on PRODUCTION needs BACKFILL_ALLOW_PROD=1');

const envFile = loadEnvFile(['NEXT_PUBLIC_SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY']);
const base = (process.env.NEXT_PUBLIC_SUPABASE_URL ?? '').replace(/\/$/, '');
const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!base || !key) fail(`NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are required (env or ${ENV_FILE})`);
const mode = restorePath ? 'RESTORE' : write ? 'WRITE' : 'COUNT ONLY';
console.error(`backfill-workout-muscles: target ${TARGET_ENV}${envFile ? ` (${envFile})` : ' (environment only)'} — ${mode}`);

const headers = { apikey: key, Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' };
async function rest(path, init = {}) {
  const res = await fetch(`${base}/rest/v1/${path}`, { ...init, headers: { ...headers, ...(init.headers ?? {}) } });
  const text = await res.text();
  if (!res.ok) fail(`PostgREST answered ${res.status} on ${path.split('?')[0]}: ${text.slice(0, 300)}`, 1);
  return text ? JSON.parse(text) : null;
}
const inList = ids => `in.(${ids.map(id => `"${id}"`).join(',')})`;

// The app's own rule, bundled from the TypeScript source (the `@/` alias resolved), then imported.
async function loadRule() {
  const { rolldown } = await import('rolldown');
  const out = join(mkdtempSync(join(tmpdir(), 'ea-muscle-backfill-')), 'rule.mjs');
  const bundle = await rolldown({ input: resolve('src/lib/workouts/muscle-backfill.ts'), resolve: { alias: { '@': resolve('src') } }, logLevel: 'silent' });
  await bundle.write({ file: out, format: 'esm' });
  await bundle.close();
  return import(pathToFileURL(out).href);
}
const { muscleBackfillFor, muscleBackfillUndo } = await loadRule();

// ── Restore: take back what a run wrote. ──
if (restorePath) {
  const undo = JSON.parse(readFileSync(restorePath, 'utf8'));
  if (undo.target !== TARGET_ENV) fail(`${restorePath} was written for target "${undo.target}", this run's target is "${TARGET_ENV}"`);
  let restored = 0;
  let left = 0;
  for (const row of undo.posts) {
    const [post] = await rest(`posts?select=id,profile_id,stats_data&id=eq.${row.post_id}`);
    const next = post ? muscleBackfillUndo(post.stats_data, row.wrote) : null;
    if (!next) {
      left += 1;
      console.log(`left     ${row.post_id}  (gone, or changed since the fill-in)`);
      continue;
    }
    await rest(`posts?id=eq.${row.post_id}&profile_id=eq.${row.profile_id}`, { method: 'PATCH', headers: { Prefer: 'return=minimal' }, body: JSON.stringify({ stats_data: next }) });
    restored += 1;
    console.log(`restored ${row.post_id}`);
  }
  console.log(`\nrestored ${restored}, left alone ${left}, of ${undo.posts.length} in ${restorePath}`);
  process.exit(0);
}

// ── Read every finished workout that has a post, a page at a time (keyset on id). ──
const SESSION_SELECT = 'select=*,exercises:workout_exercises(*,sets:workout_sets(*))';
const PAGE = 100;
const counts = { sessions: 0, fill: 0, has_muscles: 0, no_muscles: 0, not_a_workout_post: 0, other_session: 0, not_completed: 0, post_missing: 0, other_owner: 0 };
const plan = [];
const seenPostIds = new Set();
let after = '00000000-0000-0000-0000-000000000000';
for (;;) {
  const sessions = await rest(`workout_sessions?${SESSION_SELECT}&status=eq.completed&post_id=not.is.null&id=gt.${after}&order=id.asc&limit=${PAGE}`);
  if (sessions.length === 0) break;
  after = sessions[sessions.length - 1].id;
  const posts = await rest(`posts?select=id,profile_id,created_at,stats_data&id=${inList(sessions.map(s => s.post_id))}`);
  const postById = new Map(posts.map(p => [p.id, p]));
  for (const session of sessions) {
    counts.sessions += 1;
    seenPostIds.add(session.post_id);
    const post = postById.get(session.post_id);
    if (!post) { counts.post_missing += 1; continue; }
    if (post.profile_id !== session.profile_id) { counts.other_owner += 1; continue; }
    const answer = muscleBackfillFor(session, post.stats_data);
    if (!answer.fill) { counts[answer.reason] += 1; continue; }
    counts.fill += 1;
    plan.push({ session, post });
  }
  if (sessions.length < PAGE) break;
}

console.log(`finished workouts with a post:        ${counts.sessions}`);
console.log(`  to fill in (no muscles, has some):  ${counts.fill}`);
console.log(`  already carry muscles:              ${counts.has_muscles}`);
console.log(`  stay "No muscle data":              ${counts.no_muscles}`);
console.log(`  left alone (post gone ${counts.post_missing}, another owner ${counts.other_owner}, not a workout post ${counts.not_a_workout_post}, another workout ${counts.other_session})`);
// Workout posts whose saved workout is gone (or is still open): nothing to count from, so they stay "No muscle data".
const workoutPosts = await rest('posts?select=id&stats_data->>type=eq.workout_session&stats_data->muscles=is.null&limit=10000');
const orphans = workoutPosts.filter(p => !seenPostIds.has(p.id)).length;
console.log(`workout posts with no saved workout:  ${orphans}  (stay "No muscle data")`);
for (const { post } of plan) console.log(`  fill ${post.id}  posted ${String(post.created_at).slice(0, 10)}`);

if (!write) {
  console.log('\nCOUNT ONLY: nothing was written. To write: --write --undo <new file>');
  process.exit(0);
}

// ── Write. The undo file is on disk before the first post is touched, and is rewritten after each one. ──
const undo = { target: TARGET_ENV, project: base, posts: [] };
const saveUndo = () => writeFileSync(undoPath, `${JSON.stringify(undo, null, 2)}\n`);
saveUndo();
let written = 0;
let skipped = 0;
for (const { session, post: seen } of plan) {
  // Read the post again: the athlete may have edited the workout since the plan was made.
  const [post] = await rest(`posts?select=id,profile_id,stats_data&id=eq.${seen.id}`);
  const answer = post && post.profile_id === session.profile_id ? muscleBackfillFor(session, post.stats_data) : null;
  if (!answer || !answer.fill) {
    skipped += 1;
    console.log(`skipped ${seen.id}  (changed since the count)`);
    continue;
  }
  undo.posts.push({ post_id: post.id, profile_id: post.profile_id, session_id: session.id, old_stats_data: post.stats_data, wrote: answer.muscles });
  saveUndo();
  // The write names the post, its owner, and "still has no muscles": a post that gained them meanwhile is not matched.
  const rows = await rest(`posts?id=eq.${post.id}&profile_id=eq.${post.profile_id}&stats_data->muscles=is.null`, { method: 'PATCH', headers: { Prefer: 'return=representation' }, body: JSON.stringify({ stats_data: answer.stats }) });
  if (!Array.isArray(rows) || rows.length !== 1) {
    undo.posts.pop();
    saveUndo();
    skipped += 1;
    console.log(`skipped ${post.id}  (the write matched no row)`);
    continue;
  }
  written += 1;
  console.log(`filled  ${post.id}  ${answer.muscles.length} muscles`);
}
console.log(`\nfilled ${written}, skipped ${skipped}, of ${plan.length} planned. Undo file: ${undoPath}`);
console.log(`To take it back: node scripts/backfill-workout-muscles.mjs --restore ${undoPath}`);
