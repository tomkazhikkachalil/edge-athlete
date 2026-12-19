import { describe, expect, it } from 'vitest';
import { NAV_MORE_AFTER, splitNavForMore } from '../nav-more';

const links = (n: number) => [{ key: 'home' }, ...Array.from({ length: n }, (_, i) => ({ key: `m:${i + 1}` }))];

describe('splitNavForMore', () => {
  it('folds after six', () => {
    expect(NAV_MORE_AFTER).toBe(6);
  });

  it('shows every link when there are six or fewer besides Home', () => {
    const { main, more } = splitNavForMore(links(6));
    expect(main).toHaveLength(7);
    expect(more).toEqual([]);
  });

  it('never folds one link alone: seven show as seven', () => {
    const { main, more } = splitNavForMore(links(7));
    expect(main).toHaveLength(8);
    expect(more).toEqual([]);
  });

  it('keeps Home and the first six, and folds the rest in order', () => {
    const { main, more } = splitNavForMore(links(9));
    expect(main.map(l => l.key)).toEqual(['home', 'm:1', 'm:2', 'm:3', 'm:4', 'm:5', 'm:6']);
    expect(more.map(l => l.key)).toEqual(['m:7', 'm:8', 'm:9']);
  });

  it('handles a list with no Home', () => {
    const { main, more } = splitNavForMore(links(8).slice(1));
    expect(main).toHaveLength(6);
    expect(more).toHaveLength(2);
  });
});
