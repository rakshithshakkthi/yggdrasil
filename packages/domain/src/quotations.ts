export type QuotationTheme =
  | 'ambition'
  | 'discipline'
  | 'failure'
  | 'time'
  | 'growth'
  | 'knowledge'
  | 'becoming'
  | 'mastery'
  | 'persistence';

export type QuotationSurface = 'dashboard' | 'empty_state' | 'growth' | 'milestone';

export interface PhilosophicalQuotation {
  readonly id: string;
  readonly text: string;
  readonly theme: QuotationTheme;
  readonly surfaces: readonly QuotationSurface[];
}

/**
 * Original philosophical and mythological reflections authored specifically
 * for Yggdrasil. Never attributed falsely to historical authors, free of
 * emojis, and user-disableable via Settings.
 */
export const PHILOSOPHICAL_QUOTATIONS: readonly PhilosophicalQuotation[] = [
  {
    id: 'q-icarus-soared',
    text: 'Icarus laughed as he fell, for he knew to fall means to once have soared.',
    theme: 'ambition',
    surfaces: ['dashboard', 'growth', 'milestone']
  },
  {
    id: 'q-stone-chisel',
    text: 'Stone does not yield to the violence of a single blow, only to the patience of the chisel that returns at dawn.',
    theme: 'discipline',
    surfaces: ['dashboard', 'empty_state', 'growth']
  },
  {
    id: 'q-empty-ledger',
    text: 'An empty ledger is neither failure nor virtue; it is merely unshaped iron waiting for the furnace.',
    theme: 'becoming',
    surfaces: ['empty_state', 'dashboard']
  },
  {
    id: 'q-quiet-hours',
    text: 'Mastery keeps no witnesses; what is forged in quiet hours announces itself only when tested by weight.',
    theme: 'mastery',
    surfaces: ['dashboard', 'growth', 'milestone']
  },
  {
    id: 'q-time-compounds',
    text: 'Time confiscates everything that is merely wished for, and compounds everything that is deliberately practised.',
    theme: 'time',
    surfaces: ['dashboard', 'growth']
  },
  {
    id: 'q-failure-instrument',
    text: 'Failure recorded honestly becomes an instrument; failure concealed becomes a labyrinth.',
    theme: 'failure',
    surfaces: ['empty_state', 'dashboard', 'growth']
  },
  {
    id: 'q-uncharted-sky',
    text: 'To chart an unknown sky, an astronomer must first record every night the stars refused to appear.',
    theme: 'knowledge',
    surfaces: ['empty_state', 'dashboard']
  },
  {
    id: 'q-roots-darkness',
    text: 'No crown reaches high air without first driving silent roots through cold and unlit ground.',
    theme: 'growth',
    surfaces: ['growth', 'milestone', 'dashboard']
  },
  {
    id: 'q-ember-wind',
    text: 'A small ember tended through winter outlives a bonfire built to impress the dusk.',
    theme: 'persistence',
    surfaces: ['dashboard', 'growth']
  },
  {
    id: 'q-first-line',
    text: 'Every archive of consequence began as a blank folio and one deliberate inscription.',
    theme: 'becoming',
    surfaces: ['empty_state']
  },
  {
    id: 'q-blade-temper',
    text: 'Steel does not resent the quench; without the shock of cold water, fire leaves only soft metal.',
    theme: 'failure',
    surfaces: ['dashboard', 'milestone']
  },
  {
    id: 'q-measure-horizon',
    text: 'Measure yourself not against yesterday’s comfort, but against the horizon you swore to cross.',
    theme: 'ambition',
    surfaces: ['dashboard', 'growth']
  }
] as const;

function deterministicHash(seed: string): number {
  let hash = 2166136261;
  for (let i = 0; i < seed.length; i += 1) {
    hash ^= seed.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

export function selectDailyQuotation(
  localDateOnly: string,
  quotationsEnabled: boolean
): PhilosophicalQuotation | null {
  if (!quotationsEnabled) {
    return null;
  }
  const candidates = PHILOSOPHICAL_QUOTATIONS.filter((q) =>
    q.surfaces.includes('dashboard')
  );
  if (candidates.length === 0) {
    return null;
  }
  const index = deterministicHash(`daily:${localDateOnly}`) % candidates.length;
  return candidates[index] ?? candidates[0] ?? null;
}

export function selectSurfaceQuotation(
  surface: QuotationSurface,
  contextKey: string,
  quotationsEnabled: boolean
): PhilosophicalQuotation | null {
  if (!quotationsEnabled) {
    return null;
  }
  const candidates = PHILOSOPHICAL_QUOTATIONS.filter((q) => q.surfaces.includes(surface));
  if (candidates.length === 0) {
    return null;
  }
  const index = deterministicHash(`${surface}:${contextKey}`) % candidates.length;
  return candidates[index] ?? candidates[0] ?? null;
}
