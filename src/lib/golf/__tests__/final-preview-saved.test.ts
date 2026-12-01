import { describe, expect, it } from 'vitest';
import { finalPreviewModel } from '../final-preview';
import { savedFormatLabel, savedRoundCover, savedRoundPreviewInput } from '../final-preview-saved';
import { roundMediaOrder } from '../round-media-order';
import { buildMirrorMedia } from '../round-mirror';
import type { CompleteGolfScorecard } from '@/types/group-posts';

type Round = Pick<CompleteGolfScorecard, 'group_post' | 'golf_data' | 'participants'>;

const hole = (n: number, strokes: number, more: Record<string, unknown> = {}) => ({ hole_number: n, strokes, putts: null, fairway_hit: null, green_in_regulation: null, ...more });
const player = (id: string, name: string, holes: unknown[]) => ({
  participant: { profile_id: id, profile: { id, full_name: name, avatar_url: `${id}.jpg` } },
  scores: { hole_scores: holes },
});

const round = (golf: Record<string, unknown> = {}, participants: unknown[] = [player('me', 'Tom K', [hole(1, 4), hole(2, 3)])]): Round => ({
  group_post: { id: 'gp1', date: '2026-11-28', status: 'completed' },
  golf_data: {
    course_name: 'Pine Hollow',
    course: { id: 'c1', name: 'Pine Hollow', club_name: null, section_name: null, city: 'Ottawa', region: 'ON', country: 'Canada', total_par: 72, website: 'https://pinehollow.example' },
    round_type: 'outdoor',
    game_format: 'stroke',
    holes_played: 18,
    tee_color: 'blue',
    course_rating: 69.9,
    slope_rating: 118,
    putting_rule: null,
    gimme_feet: null,
    weather_conditions: 'sunny',
    temperature: 52,
    wind_speed: 7,
    hole_data: Array.from({ length: 18 }, (_, i) => ({ hole: i + 1, par: i % 3 === 1 ? 3 : 4, yardage: 350 })),
    course_composition: null,
    ...golf,
  },
  participants,
}) as unknown as Round;

const model = (r: Round, units: 'metric' | 'imperial' = 'metric') => finalPreviewModel(savedRoundPreviewInput(r, { units }));

describe('a saved round draws the same plate', () => {
  it('course, round kind, par summed from the card, date, tee, conditions in one unit system', () => {
    const m = model(round());
    expect(m.course).toMatchObject({ title: 'Pine Hollow', sub: 'Ottawa, ON', initials: 'PH', logoUrl: null });
    expect(m.divider).toBe('Outdoor · Stroke Play');
    expect(m.par).toBe('Par 66'); // twelve 4s and six 3s on this card
    expect(m.date).toBe('Nov 28');
    expect(m.tee).toMatchObject({ name: 'Blue', yards: '6,300', rtgSlp: '69.9/118' });
    expect(m.tee?.colour).toBeTruthy();
    // The wind is stored as mph (7 = the light band) and worded in the viewer's units.
    expect(m.conditions).toMatchObject({ skyWord: 'Sunny', temperature: '11 °C', wind: '8 to 16 km/h' });
    expect(model(round(), 'imperial').conditions).toMatchObject({ temperature: '52 °F', wind: '5 to 10 mph' });
  });
  it('the logo is the caller\'s (the adapter makes no request and reads no token)', () => {
    expect(finalPreviewModel(savedRoundPreviewInput(round(), { units: 'metric', logoUrl: 'https://img/logo.png' })).course.logoUrl).toBe('https://img/logo.png');
  });
  it('a club with several courses: club first, the section before the place', () => {
    const m = model(round({ course_name: 'Marshes Blue', course: { id: 'c1', name: 'Marshes Blue', club_name: 'The Marshes', section_name: 'Blue', city: 'Kanata', region: 'ON' } }));
    expect(m.course).toMatchObject({ title: 'The Marshes', sub: 'Blue · Kanata, ON' });
  });
  it('a two-nine combination is named by the round, not by one section', () => {
    const m = model(round({ course_name: 'The Marshes (Blue & Red)', course: { id: 'c1', name: 'Marshes Blue', club_name: 'The Marshes', section_name: 'Blue', city: 'Kanata', region: 'ON' }, course_composition: [{ course_id: 'c1', section_name: 'Blue', holes: '1-9' }, { course_id: 'c2', section_name: 'Red', holes: '10-18' }] }));
    expect(m.course).toMatchObject({ title: 'The Marshes', sub: 'Blue & Red · Kanata, ON' });
  });
  it('a typed course has only its name', () => {
    const m = model(round({ course: null, tee_color: null, weather_conditions: null, temperature: null, wind_speed: null }));
    expect(m.course).toMatchObject({ title: 'Pine Hollow', sub: '' });
    expect(m.tee).toBeNull();
    expect(m.conditions).toBeNull();
  });
  it('indoor: the saved putting rule, never the weather', () => {
    const gimme = model(round({ round_type: 'indoor', putting_rule: 'gimme', gimme_feet: 9 }));
    expect(gimme.divider).toBe('Indoor · Stroke Play');
    expect(gimme.putting).toBe('Gimme inside 9 ft');
    expect(gimme.conditions).toBeNull();
    expect(model(round({ round_type: 'indoor', putting_rule: 'auto_2' })).putting).toBe('Auto 2 putt');
    expect(model(round({ round_type: 'indoor', putting_rule: null })).putting).toBe('Putt out');
  });
  it('the format in the format step\'s words', () => {
    expect(savedFormatLabel('stableford')).toBe('Stableford');
    expect(savedFormatLabel('match')).toBe('Match Play');
    expect(savedFormatLabel(undefined)).toBe('Stroke Play');
    expect(savedFormatLabel('made-up')).toBe('Stroke Play');
  });
});

describe('the round\'s holes and players', () => {
  it('an 18-hole live round finished early: both nines, Thru N, empty cells', () => {
    const [p] = model(round({}, [player('me', 'Tom K', Array.from({ length: 9 }, (_, i) => hole(i + 1, 4)))])).players;
    expect(p.nines.map(n => n.label)).toEqual(['Out', 'In']);
    expect(p.thru).toBe(9);
    expect(p.nines[1].cells.every(c => c.strokes === null)).toBe(true);
  });
  it('a nine names its nine: a back nine shows In alone', () => {
    const back = round({ holes_played: 9, hole_data: Array.from({ length: 9 }, (_, i) => ({ hole: i + 10, par: 4 })) }, [player('me', 'Tom K', Array.from({ length: 9 }, (_, i) => hole(i + 10, 4)))]);
    const [p] = model(back).players;
    expect(p.nines.map(n => n.label)).toEqual(['In']);
    expect(p.thru).toBeNull();
    expect(model(back).par).toBe('Par 36');
  });
  it('a round saved without a card: the grid by its size, the course\'s par', () => {
    const m = model(round({ hole_data: null, holes_played: 9 }));
    expect(m.players[0].nines.map(n => n.label)).toEqual(['Out']);
    expect(m.par).toBe('Par 72');
    expect(m.tee?.yards).toBe('–');
  });
  it('the players in the round\'s order, with their own stats', () => {
    const m = model(round({}, [
      player('me', 'Tom K', [hole(1, 5, { putts: 2, fairway_hit: true, green_in_regulation: false, penalties: ['drop'] })]),
      { participant: { profile_id: 'p2', profile: { id: 'p2', full_name: '', first_name: 'Sam', last_name: 'Lee', avatar_url: null } }, scores: { hole_scores: [hole(1, 4)] } },
      { participant: { profile_id: 'p3', profile: null }, scores: { hole_scores: [] } },
    ]));
    expect(m.solo).toBe(false);
    expect(m.players.map(p => [p.id, p.name])).toEqual([['me', 'Tom K'], ['p2', 'Sam Lee'], ['p3', 'Player']]);
    expect(m.players[0].stats).toEqual({ putts: 2, firHit: 1, firHoles: 1, girHit: 0, girHoles: 1, drops: 1 });
    // Scores with no stat recorded: no stats row. No hole at all: the line never opens.
    expect(m.players[1].stats).toBeNull();
    expect(m.players[2]).toMatchObject({ opens: false, toPar: null, avatarUrl: null });
  });
});

describe('the cover is the first item the post will show', () => {
  const media = [
    { id: 'h7', media_url: '/m/h7', media_type: 'video', segment_number: 7, created_at: '2026-11-28T10:00:00Z', thumbnail_url: '/m/h7.jpg', duration_seconds: 9 },
    { id: 'round', media_url: '/m/round', media_type: 'image', segment_number: null, created_at: '2026-11-28T12:00:00Z' },
    { id: 'h2', media_url: '/m/h2', media_type: 'image', segment_number: 2, created_at: '2026-11-28T09:00:00Z' },
  ] as unknown as NonNullable<CompleteGolfScorecard['media']>;
  it('round shots lead, then the holes in order', () => {
    expect(savedRoundCover(media)).toEqual([
      { id: 'round', url: '/m/round', type: 'image', posterUrl: null, durationSeconds: null },
      { id: 'h2', url: '/m/h2', type: 'image', posterUrl: null, durationSeconds: null },
      { id: 'h7', url: '/m/h7', type: 'video', posterUrl: '/m/h7.jpg', durationSeconds: 9 },
    ]);
    expect(savedRoundCover(undefined)).toEqual([]);
  });
  it('the same order the server gives the post', () => {
    const rows = media.map(m => ({ media_url: m.media_url, media_type: m.media_type, segment_number: m.segment_number, created_at: m.created_at ?? null }));
    expect(buildMirrorMedia(rows, [], 0).map(r => r.media_url)).toEqual(savedRoundCover(media).map(m => m.url));
    expect([...rows].sort(roundMediaOrder).map(r => r.media_url)).toEqual(['/m/round', '/m/h2', '/m/h7']);
  });
});
