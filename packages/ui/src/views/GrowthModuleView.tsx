import React, { useCallback, useEffect, useState } from 'react';
import type { GrowthSummarySnapshot } from '@yggdrasil/database';
import {
  ACHIEVEMENT_CATALOG,
  GROWTH_XP_SCHEDULE,
  selectSurfaceQuotation,
  type AppModuleId
} from '@yggdrasil/domain';
import type { AppError } from '@yggdrasil/shared';
import type { GrowthDomainArea, GrowthEventRecord } from '@yggdrasil/validation';
import { Badge } from '../components/Badge.js';
import { Button } from '../components/Button.js';
import { EmptyState } from '../components/EmptyState.js';
import { ErrorBanner } from '../components/ErrorBoundary.js';
import { Award, Check } from '../components/Icons.js';
import { InfiniteScrollSentinel } from '../components/InfiniteScrollSentinel.js';
import { QuotationEpigraph } from '../components/QuotationEpigraph.js';
import { SurfaceCard } from '../components/SurfaceCard.js';
import { computeTreeGrowthStage, YggdrasilTree3D } from '../components/YggdrasilTree3D.js';
import { useDatabaseRuntime } from '../context/DatabaseContext.js';
import { useShellPreferences } from '../context/ShellPreferencesContext.js';

const DOMAIN_LABELS: Readonly<Record<GrowthDomainArea, string>> = {
  tasks: 'Tasks',
  academics: 'Academics',
  placement_dsa: 'Placement & DSA',
  fitness: 'Strength & Gym',
  running: 'Running'
};

export function GrowthModuleView({
  onNavigate
}: {
  readonly onNavigate: (moduleId: AppModuleId) => void;
}): React.JSX.Element {
  const { preferences } = useShellPreferences();
  const { runtime, revision } = useDatabaseRuntime();
  const quote = selectSurfaceQuotation('growth', 'observatory', preferences.quotationsEnabled);

  const [summary, setSummary] = useState<GrowthSummarySnapshot | null>(null);
  const [events, setEvents] = useState<readonly GrowthEventRecord[]>([]);
  const [nextCursor, setNextCursor] = useState<{
    readonly sortValue: string;
    readonly id: string;
  } | null>(null);
  const [loadingMore, setLoadingMore] = useState<boolean>(false);
  const [error, setError] = useState<AppError | null>(null);

  const loadInitial = useCallback(async () => {
    if (!runtime) return;
    const sumRes = await runtime.growthAndAnalytics.getGrowthSummary();
    if (!sumRes.ok) {
      setError(sumRes.error);
      return;
    }
    setSummary(sumRes.value);

    const pageRes = await runtime.growthAndAnalytics.listGrowthEventsPage({ limit: 15 });
    if (!pageRes.ok) {
      setError(pageRes.error);
      return;
    }
    setEvents(pageRes.value.items);
    setNextCursor(pageRes.value.nextCursor);
    setError(null);
  }, [runtime]);

  useEffect(() => {
    void loadInitial();
  }, [loadInitial, revision]);

  const loadMoreEvents = useCallback(async () => {
    if (!runtime || !nextCursor || loadingMore) return;
    setLoadingMore(true);
    const pageRes = await runtime.growthAndAnalytics.listGrowthEventsPage({
      cursor: nextCursor,
      limit: 15
    });
    setLoadingMore(false);
    if (!pageRes.ok) {
      setError(pageRes.error);
      return;
    }
    setEvents((prev) => {
      const seen = new Set(prev.map((e) => e.id));
      const fresh = pageRes.value.items.filter((e) => !seen.has(e.id));
      return [...prev, ...fresh];
    });
    setNextCursor(pageRes.value.nextCursor);
  }, [runtime, nextCursor, loadingMore]);

  if (!preferences.gamificationEnabled) {
    return (
      <EmptyState
        eyebrow="Growth & Progression Disabled"
        title="Progression indicators are currently turned off"
        description="Your completed tasks, problems, workouts, and runs continue to be preserved without XP or level displays. You can re-enable Growth indicators at any time in Settings."
        action={
          <Button variant="secondary" onClick={() => onNavigate('settings')}>
            Open Settings
          </Button>
        }
      />
    );
  }

  const levelProg = summary?.levelProgress;
  const unlockedCodes = new Set((summary?.unlockedAchievements ?? []).map((a) => a.achievementCode));
  const treeStage = computeTreeGrowthStage(
    levelProg?.currentLevel ?? 1,
    levelProg?.totalXp ?? 0,
    levelProg?.progressPercent ?? 0,
    summary?.totalCompletedActivities ?? 0
  );

  return (
    <div className="space-y-6">
      {error && <ErrorBanner error={error} onRetry={() => void loadInitial()} />}

      {/* Progression Header */}
      <SurfaceCard variant="alchemical">
        <div className="flex flex-col md:flex-row md:items-center gap-6">
          <div className="flex flex-col items-center shrink-0 w-full md:w-[300px]">
            <YggdrasilTree3D
              level={levelProg?.currentLevel ?? 1}
              totalXp={levelProg?.totalXp ?? 0}
              progressPercent={levelProg?.progressPercent ?? 0}
              totalCompletedActivities={summary?.totalCompletedActivities ?? 0}
              maxSize={300}
            />
            <span className="mt-1 text-[10.5px] uppercase tracking-[0.14em] text-[var(--ink-pewter)]">
              Stage {treeStage.roman} &middot; {treeStage.name} ({treeStage.canopyScalePercent}%)
            </span>
          </div>
          <div className="flex-1 min-w-0 space-y-3">
            <div className="flex flex-wrap items-center gap-2">
              <Badge tone="gold" mono>
                Level {levelProg?.currentLevel ?? 1}
              </Badge>
              <Badge tone="neutral">{levelProg?.tierTitle ?? 'Initiate'}</Badge>
              <Badge tone="verdigris" mono>
                {summary?.activeDaysCount ?? 0} Active Days
              </Badge>
            </div>
            <h2 className="font-display text-[28px] sm:text-[34px] text-[var(--ink-ivory)] leading-tight">
              Empirical Progression Ledger
            </h2>
            <p className="text-[13.5px] text-[var(--ink-parchment)] leading-relaxed">
              XP is awarded exclusively for completed work—never for creating tasks, and never
              penalised for missed days.
            </p>
            <div className="space-y-1.5 max-w-[520px]">
              <div className="flex items-center justify-between font-mono-telemetry text-[12px]">
                <span className="text-[var(--gold-champagne)]" data-testid="growth-total-xp">
                  {levelProg?.totalXp ?? 0} XP Total
                </span>
                <span className="text-[var(--ink-pewter)]">
                  {levelProg?.xpIntoCurrentLevel ?? 0} / {levelProg?.xpRequiredForNextLevel ?? 100} XP
                  to Level {(levelProg?.currentLevel ?? 1) + 1}
                </span>
              </div>
              <div className="h-2 rounded-full bg-[var(--surface-void)] border border-[var(--border-hairline)] overflow-hidden">
                <div
                  className="h-full bg-[var(--gold-antique)] transition-all duration-300"
                  style={{ width: `${levelProg?.progressPercent ?? 0}%` }}
                />
              </div>
            </div>
          </div>
          <div className="grid grid-cols-2 md:grid-cols-1 gap-3 shrink-0">
            <div className="rounded-[var(--radius-sm)] bg-[var(--surface-void)] border border-[var(--border-hairline)] px-4 py-2.5">
              <p className="text-[11px] uppercase tracking-[0.08em] text-[var(--ink-pewter)]">
                XP Today
              </p>
              <p className="mt-0.5 font-mono-telemetry text-[18px] text-[var(--gold-champagne)]">
                +{summary?.xpToday ?? 0}
              </p>
            </div>
            <div className="rounded-[var(--radius-sm)] bg-[var(--surface-void)] border border-[var(--border-hairline)] px-4 py-2.5">
              <p className="text-[11px] uppercase tracking-[0.08em] text-[var(--ink-pewter)]">
                XP Last 7 Days
              </p>
              <p className="mt-0.5 font-mono-telemetry text-[18px] text-[var(--ink-ivory)]">
                +{summary?.xpLast7Days ?? 0}
              </p>
            </div>
          </div>
        </div>

        {quote && (
          <div className="mt-6 pt-5 border-t border-[var(--border-hairline)]">
            <QuotationEpigraph quotation={quote} />
          </div>
        )}
      </SurfaceCard>

      {/* XP by Domain + Milestones */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
        <SurfaceCard
          variant="graphite"
          romanIndex="I"
          eyebrow="Domain Contributions"
          title="XP Distribution"
          className="xl:col-span-5"
        >
          <div className="space-y-3">
            {(Object.keys(DOMAIN_LABELS) as GrowthDomainArea[]).map((domain) => {
              const xp = summary?.xpByDomain[domain] ?? 0;
              const total = Math.max(1, summary?.levelProgress.totalXp ?? 0);
              const pct = summary?.levelProgress.totalXp ? Math.round((xp / total) * 100) : 0;
              return (
                <div key={domain} className="space-y-1">
                  <div className="flex items-center justify-between text-[13px]">
                    <span className="text-[var(--ink-ivory)]">{DOMAIN_LABELS[domain]}</span>
                    <span className="font-mono-telemetry text-[12px] text-[var(--gold-champagne)]">
                      {xp} XP ({pct}%)
                    </span>
                  </div>
                  <div className="h-1.5 rounded-full bg-[var(--surface-void)] overflow-hidden">
                    <div
                      className="h-full bg-[var(--gold-antique)]"
                      style={{ width: `${pct}%` }}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        </SurfaceCard>

        <SurfaceCard
          variant="graphite"
          romanIndex="II"
          eyebrow="Empirical Milestones"
          title="Achievements"
          headerAction={
            <Badge tone="gold" mono>
              {unlockedCodes.size} / {ACHIEVEMENT_CATALOG.length} Unlocked
            </Badge>
          }
          className="xl:col-span-7"
        >
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3" data-testid="achievements-grid">
            {ACHIEVEMENT_CATALOG.map((spec) => {
              const unlocked = unlockedCodes.has(spec.code);
              return (
                <div
                  key={spec.code}
                  className={`rounded-[var(--radius-sm)] border p-3 flex items-start gap-2.5 ${
                    unlocked
                      ? 'bg-[rgba(198,161,91,0.08)] border-[var(--border-alchemical)]'
                      : 'bg-[var(--surface-void)] border-[var(--border-hairline)] opacity-75'
                  }`}
                >
                  {unlocked ? (
                    <Check size={16} className="mt-0.5 shrink-0 text-[var(--gold-champagne)]" />
                  ) : (
                    <Award size={16} className="mt-0.5 shrink-0 text-[var(--ink-pewter)]" />
                  )}
                  <div className="min-w-0">
                    <p className="text-[13.5px] font-medium text-[var(--ink-ivory)]">
                      {spec.title}
                    </p>
                    <p className="mt-0.5 text-[12px] text-[var(--ink-parchment)] leading-snug">
                      {spec.description}
                    </p>
                  </div>
                </div>
              );
            })}
          </div>
        </SurfaceCard>
      </div>

      {/* Infinite-Scrolling Chronological Activity History */}
      <SurfaceCard
        variant="graphite"
        romanIndex="III"
        eyebrow="Chronological Ledger"
        title="Completed Activity History"
        headerAction={
          <Badge tone="neutral" mono>
            {summary?.totalCompletedActivities ?? 0} Recorded Events
          </Badge>
        }
      >
        {events.length === 0 ? (
          <div className="rounded-[var(--radius-sm)] bg-[var(--surface-void)] border border-[var(--border-hairline)] p-4 text-[13.5px] text-[var(--ink-parchment)]">
            No completed activities have been recorded yet. Complete a task, solve a DSA problem, or
            finish a workout or run to populate your empirical activity ledger.
          </div>
        ) : (
          <div className="space-y-2" data-testid="growth-activity-history">
            {events.map((ev) => {
              const rule = GROWTH_XP_SCHEDULE[ev.eventType];
              return (
                <div
                  key={ev.id}
                  className="rounded-[var(--radius-sm)] bg-[var(--surface-void)] border border-[var(--border-hairline)] px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2"
                >
                  <div className="min-w-0">
                    <p className="text-[13.5px] text-[var(--ink-ivory)]">{ev.summary}</p>
                    <p className="mt-0.5 font-mono-telemetry text-[11px] text-[var(--ink-pewter)]">
                      {ev.occurredAt.slice(0, 10)} &middot; {rule.label}
                    </p>
                  </div>
                  <Badge tone="gold" mono>
                    +{rule.xpAmount} XP
                  </Badge>
                </div>
              );
            })}

            <InfiniteScrollSentinel
              hasMore={nextCursor !== null}
              isLoading={loadingMore}
              onLoadMore={() => void loadMoreEvents()}
              loadMoreLabel="Load Older Activity"
              endLabel="End of recorded activity history."
            />
          </div>
        )}
      </SurfaceCard>
    </div>
  );
}
