import { describe, expect, it } from 'vitest';
import {
  APP_MODULES,
  getMobileGroupForModule,
  INITIAL_WEEKLY_WORKOUT_STRUCTURE,
  PHILOSOPHICAL_QUOTATIONS,
  selectDailyQuotation,
  selectSurfaceQuotation
} from './index.js';

const EMOJI_REGEX = /\p{Extended_Pictographic}/u;

describe('@yggdrasil/domain foundation', () => {
  it('defines all 6 streamlined application modules without emojis and maps each to a mobile thumb group', () => {
    expect(APP_MODULES).toHaveLength(6);
    for (const mod of APP_MODULES) {
      expect(EMOJI_REGEX.test(mod.label)).toBe(false);
      expect(EMOJI_REGEX.test(mod.subtitle)).toBe(false);
      const group = getMobileGroupForModule(mod.id);
      expect(group.modules).toContain(mod.id);
    }
  });

  it('selects deterministic daily quotations, contains zero emojis, and respects the disable setting', () => {
    for (const quote of PHILOSOPHICAL_QUOTATIONS) {
      expect(EMOJI_REGEX.test(quote.text)).toBe(false);
      expect(quote.text.length).toBeGreaterThan(25);
    }

    const q1 = selectDailyQuotation('2026-12-20', true);
    const q2 = selectDailyQuotation('2026-12-20', true);
    expect(q1).not.toBeNull();
    expect(q1?.id).toBe(q2?.id);

    expect(selectDailyQuotation('2026-12-20', false)).toBeNull();
    expect(selectSurfaceQuotation('empty_state', 'tasks', false)).toBeNull();
  });

  it('provides the exact 7-day initial weekly workout structure from Directive Part 6.4', () => {
    expect(INITIAL_WEEKLY_WORKOUT_STRUCTURE).toHaveLength(7);
    expect(INITIAL_WEEKLY_WORKOUT_STRUCTURE[0]?.focus).toBe('Push');
    expect(INITIAL_WEEKLY_WORKOUT_STRUCTURE[2]?.focus).toBe('Legs + Abs');
    expect(INITIAL_WEEKLY_WORKOUT_STRUCTURE[6]?.focus).toBe('Mandatory one-hour run');
  });
});
