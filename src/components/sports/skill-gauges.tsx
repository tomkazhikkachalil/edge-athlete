import type { ReactNode } from 'react';
import HandicapDial from '@/components/golf/HandicapDial';
import type { SportSkillCard } from '@/lib/sports/server/types';

/**
 * A sport's GAUGE on its skill card (after-the-round spec, Dec 10 2026 — D7).
 * The card on the Sports tab is one layout for every sport; a sport that has
 * an instrument for its headline number registers it here, keyed by sport,
 * and the card draws it in its gauge slot. A sport with no entry shows its
 * headline as a large readout. The card itself never names a sport.
 *
 * Golf: the handicap dial. The card's headline value is the formatted index
 * ("7.4", or "+1.2" for a plus handicap, which is a NEGATIVE index).
 */
type Gauge = (card: SportSkillCard) => ReactNode;

function golfGauge(card: SportSkillCard): ReactNode {
  if (!card.headline) return null;
  const text = card.headline.value.trim();
  const n = Number.parseFloat(text.replace(/^\+/, ''));
  if (!Number.isFinite(n)) return null;
  // The dial's own short label ("HCP EST"): the card's lamp beside it says where the number comes from.
  return <HandicapDial index={text.startsWith('+') ? -n : n} />;
}

const SKILL_GAUGES: Partial<Record<SportSkillCard['sportKey'], Gauge>> = {
  golf: golfGauge,
};

/** The sport's gauge for this card, or null when it has none (or nothing to show on it yet). */
export function skillGauge(card: SportSkillCard): ReactNode {
  return SKILL_GAUGES[card.sportKey]?.(card) ?? null;
}
