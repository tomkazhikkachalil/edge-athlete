import { describe, it, expect } from 'vitest';
import fs from 'fs';
import path from 'path';

// Dec 11 2026: the activity page's feed switch sends { postId, onFeed } alone. The post
// update route defaulted the caption to '' and the hashtags to [] and wrote both, so every
// flip erased the post's words. Words that are not sent stay. e2e: activities-api.spec.ts.

const route = fs.readFileSync(path.join(process.cwd(), 'src/app/api/posts/route.ts'), 'utf8');
const put = route.slice(route.indexOf('export async function PUT'), route.indexOf('export async function DELETE'));

describe('PUT /api/posts keeps the words it was not sent', () => {
  it('no default stands in for a caption or hashtags that were not sent', () => {
    expect(put).not.toMatch(/caption = ''/);
    expect(put).not.toMatch(/hashtags = \[\]/);
    expect(put).toContain('const wordsSent = sentCaption !== undefined || sentHashtags !== undefined;');
    expect(put).toContain("const caption = wordsSent ? (sentCaption ?? '') : (existingPost.caption ?? '');");
    expect(put).toContain('const hashtags = wordsSent ? (sentHashtags ?? []) : (existingPost.hashtags ?? []);');
  });

  it('the stored words are read before they are compared or written', () => {
    const readAt = put.indexOf(".select('profile_id, sport_key, status, tags, caption, hashtags')");
    const keptAt = put.indexOf('const wordsSent');
    const comparedAt = put.indexOf('const contentChanged');
    const writtenAt = put.indexOf('caption: caption,');
    expect(readAt).toBeGreaterThan(-1);
    expect(keptAt).toBeGreaterThan(readAt);
    expect(comparedAt).toBeGreaterThan(keptAt);
    expect(writtenAt).toBeGreaterThan(comparedAt);
  });

  it('the activity page sends the switch alone', () => {
    const screen = fs.readFileSync(path.join(process.cwd(), 'src/components/activities/ActivityScreen.tsx'), 'utf8');
    expect(screen).toContain('body: JSON.stringify({ postId: a.postId, onFeed: on })');
  });
});
