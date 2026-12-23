import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis
} from 'recharts';
import type { AnalyticsSnapshot, CommandCentreSnapshot } from '@yggdrasil/database';
import {
  ACHIEVEMENT_CATALOG,
  GROWTH_XP_SCHEDULE,
  selectDailyQuotation,
  type AppModuleId
} from '@yggdrasil/domain';
import {
  formatHumanDateOnly,
  formatLocalDateOnly,
  type AppError
} from '@yggdrasil/shared';
import type { GrowthDomainArea, GrowthEventRecord, TaskPriority } from '@yggdrasil/validation';
import { Badge } from '../components/Badge.js';
import { Button } from '../components/Button.js';
import { DotMatrixMeter } from '../components/DotMatrixMeter.js';
import { ErrorBanner } from '../components/ErrorBoundary.js';
import { SegmentedControl, SelectInput, TextInput } from '../components/FormControls.js';
import { Award, Check, ChevronRight, Plus } from '../components/Icons.js';
import { InfiniteScrollSentinel } from '../components/InfiniteScrollSentinel.js';
import { QuotationEpigraph } from '../components/QuotationEpigraph.js';
import { RadialArcGauge } from '../components/RadialArcGauge.js';
import { ResponsiveModal } from '../components/ResponsiveModal.js';
import { ScrollReveal } from '../components/ScrollReveal.js';
import { SurfaceCard } from '../components/SurfaceCard.js';
import { computeTreeGrowthStage, YggdrasilTree3D } from '../components/YggdrasilTree3D.js';
import { useDatabaseRuntime } from '../context/DatabaseContext.js';
import { useShellPreferences } from '../context/ShellPreferencesContext.js';

type DashboardInsightTab = 'analytics' | 'milestones';

const DASHBOARD_DOMAIN_LABELS: Readonly<Record<GrowthDomainArea, string>> = {
  tasks: 'Tasks',
  academics: 'Academics',
  placement_dsa: 'DSA',
  fitness: 'Strength',
  running: 'Running'
};

const DASHBOARD_DOMAIN_ROUTES: Readonly<Record<GrowthDomainArea, AppModuleId>> = {
  tasks: 'tasks',
  academics: 'academics',
  placement_dsa: 'placement-dsa',
  fitness: 'fitness',
  running: 'fitness'
};

const DASHBOARD_TOOLTIP_STYLE: React.CSSProperties = {
  backgroundColor: 'rgba(14, 14, 15, 0.94)',
  border: '1px solid rgba(194, 162, 104, 0.28)',
  borderRadius: '8px',
  color: '#F4F2EE',
  fontSize: '12px'
};

function DashboardEmptyChart({ message }: { readonly message: string }): React.JSX.Element {
  return (
    <div className="h-[185px] rounded-[var(--radius-sm)] bg-[rgba(10,10,11,0.52)] border border-[var(--border-hairline)] flex items-center justify-center p-[21px] text-center">
      <p className="max-w-[36ch] text-[13px] text-[var(--ink-pewter)] leading-[1.618]">{message}</p>
    </div>
  );
}

function formatPace(secPerKm: number | null): string {
  if (secPerKm === null || !Number.isFinite(secPerKm) || secPerKm <= 0) return 'No runs yet';
  const mins = Math.floor(secPerKm / 60);
  const secs = Math.round(secPerKm % 60);
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')} /km`;
}

export function CommandCentreView({
  onNavigate
}: {
  readonly onNavigate: (moduleId: AppModuleId) => void;
}): React.JSX.Element {
  const { preferences } = useShellPreferences();
  const { runtime, revision } = useDatabaseRuntime();
  const todayLocal = formatLocalDateOnly();
  const dailyQuote = selectDailyQuotation(todayLocal, preferences.quotationsEnabled);
  const insightsRef = useRef<HTMLElement | null>(null);

  const [snapshot, setSnapshot] = useState<CommandCentreSnapshot | null>(null);
  const [analytics, setAnalytics] = useState<AnalyticsSnapshot | null>(null);
  const [insightTab, setInsightTab] = useState<DashboardInsightTab>('analytics');
  const [loading, setLoading] = useState<boolean>(true);
  const [loadError, setLoadError] = useState<AppError | null>(null);

  // Live infinite-scrolling chronological activity stream
  const [streamEvents, setStreamEvents] = useState<readonly GrowthEventRecord[]>([]);
  const [streamCursor, setStreamCursor] = useState<{
    readonly sortValue: string;
    readonly id: string;
  } | null>(null);
  const [loadingStreamMore, setLoadingStreamMore] = useState<boolean>(false);

  // Quick-Entry Task Modal
  const [quickTaskOpen, setQuickTaskOpen] = useState<boolean>(false);
  const [quickTitle, setQuickTitle] = useState<string>('');
  const [quickPriority, setQuickPriority] = useState<TaskPriority>('medium');
  const [quickDueDate, setQuickDueDate] = useState<string>(todayLocal);
  const [quickFocus, setQuickFocus] = useState<boolean>(true);
  const [quickError, setQuickError] = useState<string | null>(null);
  const [savingQuick, setSavingQuick] = useState<boolean>(false);

  const loadSnapshot = useCallback(async () => {
    if (!runtime) return;
    setLoading(true);
    // Reconcile once atomically BEFORE parallel reads so every dashboard card, chart,
    // milestone, and archive event reflects the exact same SQLite state with zero lag.
    await runtime.growthAndAnalytics.reconcileGrowthLedger();

    const [res, analyticsRes, streamRes] = await Promise.all([
      runtime.growthAndAnalytics.getCommandCentreSnapshot(todayLocal, { skipReconcile: true }),
      runtime.growthAndAnalytics.getAnalyticsSnapshot({ skipReconcile: true }),
      runtime.growthAndAnalytics.listGrowthEventsPage({ limit: 12 })
    ]);
    if (!res.ok) {
      setLoadError(res.error);
      setLoading(false);
      return;
    }
    setSnapshot(res.value);
    if (analyticsRes.ok) {
      setAnalytics(analyticsRes.value);
    }
    if (streamRes.ok) {
      setStreamEvents(streamRes.value.items);
      setStreamCursor(streamRes.value.nextCursor);
    }
    setLoadError(null);
    setLoading(false);
  }, [runtime, todayLocal]);

  useEffect(() => {
    void loadSnapshot();
  }, [loadSnapshot, revision]);

  const loadMoreStream = useCallback(async () => {
    if (!runtime || !streamCursor || loadingStreamMore) return;
    setLoadingStreamMore(true);
    const more = await runtime.growthAndAnalytics.listGrowthEventsPage({
      cursor: streamCursor,
      limit: 12
    });
    setLoadingStreamMore(false);
    if (more.ok) {
      setStreamEvents((prev) => {
        const seen = new Set(prev.map((e) => e.id));
        return [...prev, ...more.value.items.filter((e) => !seen.has(e.id))];
      });
      setStreamCursor(more.value.nextCursor);
    }
  }, [runtime, streamCursor, loadingStreamMore]);

  const handleQuickComplete = async (
    itemId: string,
    source: 'task' | 'academic'
  ): Promise<void> => {
    if (!runtime) return;
    if (source === 'task') {
      await runtime.tasks.setTaskStatus(itemId, 'completed');
    } else {
      await runtime.academics.updateAcademicTaskStatus(itemId, 'completed');
    }
    // TransactionManager subscription bumps `revision` automatically.
  };

  const handleCreateQuickTask = async (e: React.FormEvent): Promise<void> => {
    e.preventDefault();
    if (!runtime) return;
    setQuickError(null);
    if (!quickTitle.trim()) {
      setQuickError('Task title is required.');
      return;
    }
    setSavingQuick(true);
    const res = await runtime.tasks.createTask({
      title: quickTitle.trim(),
      category: 'general',
      dueDate: quickDueDate || null,
      priority: quickPriority,
      status: 'todo',
      isDailyFocus: quickFocus,
      dailyFocusDate: quickFocus ? todayLocal : null,
      notes: ''
    });
    setSavingQuick(false);
    if (!res.ok) {
      setQuickError(res.error.userMessage);
      return;
    }
    setQuickTitle('');
    setQuickTaskOpen(false);
  };

  const scrollToInsights = (tab: DashboardInsightTab): void => {
    setInsightTab(tab);
    insightsRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  const todayCombined = [
    ...(snapshot?.dailyFocusTasks ?? []),
    ...(snapshot?.tasksDueToday.filter(
      (t) => !(snapshot?.dailyFocusTasks ?? []).some((f) => f.id === t.id)
    ) ?? [])
  ];

  const maxWeeklyCount = snapshot
    ? Math.max(1, ...snapshot.weeklyActivity.map((d) => d.completedCount))
    : 1;

  const activeDaysLast7 = snapshot
    ? snapshot.weeklyActivity.filter((d) => d.completedCount > 0).length
    : 0;
  const weeklyConsistencyPct = Math.round((activeDaysLast7 / 7) * 100);
  const levelProgress = snapshot?.growth.levelProgress;
  const totalXp = levelProgress?.totalXp ?? 0;
  const progressPercent = levelProgress?.progressPercent ?? 0;
  const unlockedCodes = new Set(
    (snapshot?.growth.unlockedAchievements ?? []).map((a) => a.achievementCode)
  );
  const unlockedMilestones = unlockedCodes.size;
  const dsaRatio =
    snapshot && snapshot.codingSummary.totalProblems > 0
      ? snapshot.codingSummary.independentlySolved / snapshot.codingSummary.totalProblems
      : 0;
  const weeklyRatio = activeDaysLast7 / 7;
  const milestoneRatio = unlockedMilestones / ACHIEVEMENT_CATALOG.length;
  const treeStage = computeTreeGrowthStage(
    levelProgress?.currentLevel ?? 1,
    totalXp,
    progressPercent,
    snapshot?.growth.totalCompletedActivities ?? 0
  );

  return (
    <div className="space-y-[55px]">
      {loadError && <ErrorBanner error={loadError} onRetry={() => void loadSnapshot()} />}

      {/* Editorial Quote Sanctuary */}
      <ScrollReveal>
        <section className="min-h-[28dvh] flex flex-col justify-between py-[13px] sm:py-[21px] space-y-[21px]">
          <div className="flex flex-wrap items-center justify-between gap-[13px]">
            <div className="flex flex-wrap items-center gap-[13px] text-[12px] tracking-[0.12em] uppercase">
              <span className="font-mono-telemetry text-[var(--gold-antique)]">
                {formatHumanDateOnly(todayLocal)}
              </span>
              {preferences.gamificationEnabled && snapshot && (
                <>
                  <span className="text-[var(--ink-disabled)]">&middot;</span>
                  <span
                    className="font-mono-telemetry text-[var(--ink-pewter)]"
                    data-testid="growth-total-xp"
                  >
                    Level {snapshot.growth.levelProgress.currentLevel}{' '}
                    {snapshot.growth.levelProgress.tierTitle} (
                    {snapshot.growth.levelProgress.totalXp} XP)
                  </span>
                </>
              )}
            </div>

            <Button
              variant="primary"
              magnetic
              onClick={() => {
                setQuickError(null);
                setQuickTaskOpen(true);
              }}
              leftIcon={<Plus size={15} />}
            >
              Quick Add Task
            </Button>
          </div>

          <div className="my-auto py-[13px]">
            {dailyQuote ? (
              <QuotationEpigraph quotation={dailyQuote} />
            ) : (
              <h1 className="font-display text-[36px] sm:text-[52px] font-medium text-[var(--ink-ivory)] leading-[1.1]">
                Dashboard
              </h1>
            )}
          </div>
        </section>
      </ScrollReveal>

      {/* Flagship Yggdrasil World-Tree & Unified Growth Bento */}
      <ScrollReveal delayMs={55}>
        <section
          className="grid grid-cols-1 xl:grid-cols-12 gap-[21px] items-stretch"
          data-testid="dashboard-growth-section"
        >
          {/* Left Hero Stage: Sculpted 3D Organic Yggdrasil World-Tree */}
          <SurfaceCard
            variant="alchemical"
            className="xl:col-span-7 flex flex-col justify-between"
            eyebrow={`Yggdrasil · Stage ${treeStage.roman}`}
            title={treeStage.name}
            headerAction={
              <div className="flex flex-wrap items-center gap-[8px]">
                <Badge tone="gold" mono>
                  {treeStage.canopyScalePercent}% Growth
                </Badge>
                {preferences.gamificationEnabled && (
                  <Badge tone="neutral" mono>
                    Lv {levelProgress?.currentLevel ?? 1}
                  </Badge>
                )}
              </div>
            }
          >
            <div className="flex flex-col items-center justify-between gap-[21px]">
              <div className="w-full flex flex-col items-center justify-center py-[4px]">
                <YggdrasilTree3D
                  level={levelProgress?.currentLevel ?? 1}
                  totalXp={totalXp}
                  progressPercent={progressPercent}
                  totalCompletedActivities={snapshot?.growth.totalCompletedActivities ?? 0}
                  maxSize={420}
                  className="mx-auto"
                />
                <div className="mt-[13px] flex flex-wrap items-center justify-center gap-x-[21px] gap-y-[6px] text-[11px] uppercase tracking-[0.14em] text-[var(--ink-pewter)]">
                  <span className="font-mono-telemetry text-[var(--gold-champagne)]">
                    {treeStage.branchCount} Boughs
                  </span>
                  <span className="text-[var(--ink-disabled)]">&middot;</span>
                  <span className="font-mono-telemetry">{treeStage.rootCount} Roots</span>
                  <span className="text-[var(--ink-disabled)]">&middot;</span>
                  <span className="font-mono-telemetry">{treeStage.canopyScalePercent}% Canopy</span>
                </div>
              </div>

              {/* Connected Growth Pillar Nodes */}
              <div className="w-full pt-[18px] border-t border-[var(--border-hairline)]">
                <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-[8px]">
                  {(Object.keys(DASHBOARD_DOMAIN_LABELS) as GrowthDomainArea[]).map((domain) => {
                    const xp = snapshot?.growth.xpByDomain[domain] ?? 0;
                    const active = xp > 0;
                    return (
                      <button
                        key={domain}
                        type="button"
                        onClick={() => onNavigate(DASHBOARD_DOMAIN_ROUTES[domain])}
                        className="group flex items-center justify-between gap-[6px] h-[36px] px-[12px] rounded-full border border-[rgba(244,242,238,0.13)] bg-[rgba(12,12,15,0.68)] hover:border-[var(--border-alchemical)] hover:bg-[rgba(194,162,104,0.10)] transition-all duration-200 cursor-pointer"
                      >
                        <span className="flex items-center gap-[6px] min-w-0">
                          <span
                            className="w-[5px] h-[5px] rounded-full shrink-0"
                            style={{
                              backgroundColor: active ? '#E5CF9F' : 'rgba(244, 242, 238, 0.22)',
                              boxShadow: active ? '0 0 6px rgba(229, 207, 159, 0.55)' : 'none'
                            }}
                          />
                          <span className="text-[12px] font-medium text-[var(--ink-ivory)] group-hover:text-[var(--gold-champagne)] truncate">
                            {DASHBOARD_DOMAIN_LABELS[domain]}
                          </span>
                        </span>
                        {preferences.gamificationEnabled && (
                          <span className="font-mono-telemetry text-[10.5px] text-[var(--gold-antique)] shrink-0">
                            {xp}
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
          </SurfaceCard>

          {/* Right Progress Bento Column */}
          <div className="xl:col-span-5 flex flex-col gap-[21px]">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-[21px]">
              <SurfaceCard variant="graphite" className="flex flex-col justify-between">
                <p className="text-[11px] uppercase tracking-[0.14em] text-[var(--ink-pewter)]">
                  {preferences.gamificationEnabled ? 'Empirical Score' : 'Completed Work'}
                </p>
                <div className="mt-[13px] flex items-center justify-between gap-[13px]">
                  <p className="font-mono-telemetry text-[34px] font-semibold leading-none tracking-[-0.03em] text-[var(--ink-ivory)]">
                    {preferences.gamificationEnabled
                      ? totalXp
                      : (snapshot?.growth.totalCompletedActivities ?? 0)}
                  </p>
                  <DotMatrixMeter
                    columns={5}
                    rows={3}
                    ratio={preferences.gamificationEnabled ? progressPercent / 100 : weeklyRatio}
                    ariaLabel="Empirical score progress matrix"
                  />
                </div>
                <p className="mt-[13px] font-mono-telemetry text-[11.5px] text-[var(--gold-antique)]">
                  {preferences.gamificationEnabled
                    ? `+${snapshot?.growth.xpToday ?? 0} today · +${snapshot?.growth.xpLast7Days ?? 0} (7d)`
                    : `${snapshot?.growth.activeDaysCount ?? 0} active days`}
                </p>
              </SurfaceCard>

              <SurfaceCard variant="graphite" className="flex flex-col justify-between">
                <div className="flex items-center justify-between gap-[8px]">
                  <p className="text-[11px] uppercase tracking-[0.14em] text-[var(--ink-pewter)]">
                    Active Pulse
                  </p>
                  <Badge tone="gold" mono>
                    {activeDaysLast7}/7d
                  </Badge>
                </div>
                <div className="mt-[10px] flex items-baseline gap-[6px]">
                  <span className="font-mono-telemetry text-[34px] font-semibold leading-none tracking-[-0.03em] text-[var(--ink-ivory)]">
                    {weeklyConsistencyPct}%
                  </span>
                  <span className="text-[12px] text-[var(--ink-pewter)]">this week</span>
                </div>
                <div className="mt-[13px] flex items-center justify-between gap-[6px]">
                  <DotMatrixMeter
                    columns={4}
                    rows={3}
                    ratio={weeklyRatio}
                    ariaLabel="Weekly activity dot cluster"
                  />
                  <DotMatrixMeter
                    columns={4}
                    rows={3}
                    ratio={dsaRatio}
                    ariaLabel="DSA mastery dot cluster"
                  />
                  <DotMatrixMeter
                    columns={4}
                    rows={3}
                    ratio={milestoneRatio}
                    ariaLabel="Milestone progress dot cluster"
                  />
                </div>
              </SurfaceCard>
            </div>

            {/* Hero Sweeping 270° Radial Arc Gauge */}
            <SurfaceCard
              variant="alchemical"
              className="flex-1 flex flex-col justify-between"
              eyebrow={preferences.gamificationEnabled ? 'Level Progression' : 'Weekly Momentum'}
              title={
                preferences.gamificationEnabled
                  ? `Level ${levelProgress?.currentLevel ?? 1} · ${levelProgress?.tierTitle ?? 'Initiate'}`
                  : '7-Day Rhythm'
              }
              headerAction={
                preferences.gamificationEnabled ? (
                  <Badge tone="neutral" mono>
                    {unlockedMilestones} / {ACHIEVEMENT_CATALOG.length} Unlocked
                  </Badge>
                ) : undefined
              }
            >
              <div className="flex flex-col items-center justify-between gap-[18px] py-[4px]">
                <RadialArcGauge
                  percent={preferences.gamificationEnabled ? progressPercent : weeklyConsistencyPct}
                  value={`${preferences.gamificationEnabled ? progressPercent : weeklyConsistencyPct}%`}
                  subtitle={
                    preferences.gamificationEnabled
                      ? `${levelProgress?.xpIntoCurrentLevel ?? 0} / ${levelProgress?.xpRequiredForNextLevel ?? 100} XP`
                      : `${activeDaysLast7} / 7 active days`
                  }
                  size={190}
                />

                <div className="w-full pt-[13px] border-t border-[var(--border-hairline)]">
                  <div className="grid grid-cols-7 gap-[8px] items-end">
                    {(snapshot?.weeklyActivity ?? []).map((day) => {
                      const heightPx =
                        day.completedCount === 0
                          ? 4
                          : Math.max(10, Math.round((day.completedCount / maxWeeklyCount) * 34));
                      return (
                        <div key={day.date} className="flex flex-col items-center gap-[5px]">
                          <div className="h-[36px] flex items-end justify-center">
                            <div
                              className={`w-[3px] rounded-full transition-all duration-500 ${
                                day.completedCount > 0
                                  ? 'bg-[var(--gold-antique)]'
                                  : 'bg-[rgba(244,242,238,0.12)]'
                              }`}
                              style={{ height: `${heightPx}px` }}
                            />
                          </div>
                          <span className="font-mono-telemetry text-[10px] text-[var(--ink-pewter)]">
                            {day.label.slice(0, 2)}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                </div>

                <Button
                  variant="primary"
                  magnetic
                  className="w-full"
                  onClick={() =>
                    scrollToInsights(preferences.gamificationEnabled ? 'milestones' : 'analytics')
                  }
                >
                  {preferences.gamificationEnabled ? 'View Milestones & History' : 'View Analytics'}
                </Button>
              </div>
            </SurfaceCard>
          </div>
        </section>
      </ScrollReveal>

      {/* Golden-Ratio Split: Today's Focus & Life Pillars */}
      <div className="fib-golden-grid items-start">
        <ScrollReveal delayMs={55} className="space-y-[21px]">
          <SurfaceCard
            variant="graphite"
            eyebrow="Today"
            title="Focus & Deadlines"
            headerAction={
              <Button size="sm" variant="ghost" onClick={() => onNavigate('tasks')}>
                All Tasks
              </Button>
            }
          >
            {loading && !snapshot ? (
              <p className="text-[13.5px] text-[var(--ink-pewter)]">Loading...</p>
            ) : todayCombined.length === 0 ? (
              <p className="py-[13px] text-[14px] text-[var(--ink-pewter)] leading-[1.618]">
                Your slate for today is clear. Add a focus item when you are ready.
              </p>
            ) : (
              <div
                className="divide-y divide-[var(--border-hairline)]"
                data-testid="command-centre-today-list"
              >
                {todayCombined.map((item) => (
                  <div
                    key={`${item.source}-${item.id}`}
                    className="py-[13px] first:pt-0 last:pb-0 flex items-center justify-between gap-[21px]"
                  >
                    <div className="min-w-0">
                      <p className="text-[15px] font-medium text-[var(--ink-ivory)] truncate">
                        {item.title}
                      </p>
                      <p className="mt-[3px] text-[12px] text-[var(--ink-pewter)] truncate">
                        {item.subtitle} &middot; {item.priority}
                      </p>
                    </div>
                    <div className="flex items-center gap-[8px] shrink-0">
                      {item.source === 'academic' && <Badge tone="gold">Academic</Badge>}
                      <Button
                        size="sm"
                        variant="ghost"
                        aria-label={`Complete ${item.title}`}
                        onClick={() => void handleQuickComplete(item.id, item.source)}
                        leftIcon={<Check size={14} />}
                      >
                        Done
                      </Button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </SurfaceCard>

          {snapshot &&
            (snapshot.overdueItems.length > 0 || snapshot.upcomingDeadlines.length > 0) && (
              <SurfaceCard
                variant="graphite"
                eyebrow="Horizon"
                title="Upcoming & Overdue"
                headerAction={
                  snapshot.overdueItems.length > 0 ? (
                    <Badge tone="cinnabar" mono>
                      {snapshot.overdueItems.length} Overdue
                    </Badge>
                  ) : undefined
                }
              >
                <div className="divide-y divide-[var(--border-hairline)]">
                  {snapshot.overdueItems.map((item) => (
                    <div
                      key={`overdue-${item.id}`}
                      className="py-[13px] first:pt-0 last:pb-0 flex items-center justify-between gap-[13px]"
                    >
                      <div className="min-w-0">
                        <p className="text-[14px] text-[#C9857E] truncate">{item.title}</p>
                        <p className="text-[12px] text-[var(--ink-pewter)]">{item.subtitle}</p>
                      </div>
                      <span className="font-mono-telemetry text-[11.5px] text-[#C9857E] shrink-0">
                        {item.dueDate}
                      </span>
                    </div>
                  ))}
                  {snapshot.upcomingDeadlines.map((item) => (
                    <div
                      key={`upcoming-${item.id}`}
                      className="py-[13px] first:pt-0 last:pb-0 flex items-center justify-between gap-[13px]"
                    >
                      <div className="min-w-0">
                        <p className="text-[14px] text-[var(--ink-ivory)] truncate">{item.title}</p>
                        <p className="text-[12px] text-[var(--ink-pewter)]">{item.subtitle}</p>
                      </div>
                      <span className="font-mono-telemetry text-[11.5px] text-[var(--gold-champagne)] shrink-0">
                        {item.dueDate}
                      </span>
                    </div>
                  ))}
                </div>
              </SurfaceCard>
            )}
        </ScrollReveal>

        <ScrollReveal delayMs={89}>
          <SurfaceCard variant="alchemical" eyebrow="Overview" title="Life Pillars">
            <div className="divide-y divide-[var(--border-hairline)]">
              <button
                type="button"
                onClick={() => onNavigate('academics')}
                className="w-full py-[13px] first:pt-0 flex items-center justify-between gap-[13px] text-left group cursor-pointer"
              >
                <div className="min-w-0">
                  <p className="text-[11px] uppercase tracking-[0.12em] text-[var(--ink-pewter)]">
                    Academics
                  </p>
                  <p className="mt-[3px] font-mono-telemetry text-[18px] text-[var(--ink-ivory)] group-hover:text-[var(--gold-champagne)] transition-colors">
                    {snapshot ? snapshot.academicSummary.pendingTasks : 0} pending
                  </p>
                </div>
                <ChevronRight
                  size={16}
                  className="nudge-on-hover text-[var(--ink-pewter)] group-hover:text-[var(--gold-antique)] transition-colors shrink-0"
                />
              </button>

              <button
                type="button"
                onClick={() => onNavigate('placement-dsa')}
                className="w-full py-[13px] flex items-center justify-between gap-[13px] text-left group cursor-pointer"
              >
                <div className="min-w-0">
                  <p className="text-[11px] uppercase tracking-[0.12em] text-[var(--ink-pewter)]">
                    Placement &amp; DSA
                  </p>
                  <p className="mt-[3px] font-mono-telemetry text-[18px] text-[var(--ink-ivory)] group-hover:text-[var(--gold-champagne)] transition-colors">
                    {snapshot ? snapshot.codingSummary.independentlySolved : 0} /{' '}
                    {snapshot ? snapshot.codingSummary.totalProblems : 0}
                  </p>
                  <p className="text-[11.5px] text-[var(--ink-pewter)]">Independently solved</p>
                </div>
                <ChevronRight
                  size={16}
                  className="nudge-on-hover text-[var(--ink-pewter)] group-hover:text-[var(--gold-antique)] transition-colors shrink-0"
                />
              </button>

              <button
                type="button"
                onClick={() => onNavigate('fitness')}
                className="w-full py-[13px] flex items-center justify-between gap-[13px] text-left group cursor-pointer"
              >
                <div className="min-w-0">
                  <p className="text-[11px] uppercase tracking-[0.12em] text-[var(--ink-pewter)]">
                    Strength &amp; Gym
                  </p>
                  <p className="mt-[3px] font-mono-telemetry text-[18px] text-[var(--ink-ivory)] group-hover:text-[var(--gold-champagne)] transition-colors">
                    {snapshot ? snapshot.fitnessSummary.workoutsLast7Days : 0} this week
                  </p>
                </div>
                <ChevronRight
                  size={16}
                  className="nudge-on-hover text-[var(--ink-pewter)] group-hover:text-[var(--gold-antique)] transition-colors shrink-0"
                />
              </button>

              <button
                type="button"
                onClick={() => onNavigate('fitness')}
                className="w-full pt-[13px] pb-0 flex items-center justify-between gap-[13px] text-left group cursor-pointer"
              >
                <div className="min-w-0">
                  <p className="text-[11px] uppercase tracking-[0.12em] text-[var(--ink-pewter)]">
                    Running
                  </p>
                  <p className="mt-[3px] font-mono-telemetry text-[18px] text-[var(--ink-ivory)] group-hover:text-[var(--gold-champagne)] transition-colors">
                    {snapshot ? snapshot.runningSummary.distanceKmLast7Days.toFixed(1) : '0.0'} km (7d)
                  </p>
                  <p className="text-[11.5px] text-[var(--ink-pewter)]">
                    {formatPace(snapshot?.runningSummary.averagePaceSecPerKm ?? null)}
                  </p>
                </div>
                <ChevronRight
                  size={16}
                  className="nudge-on-hover text-[var(--ink-pewter)] group-hover:text-[var(--gold-antique)] transition-colors shrink-0"
                />
              </button>
            </div>
          </SurfaceCard>
        </ScrollReveal>
      </div>

      {/* Unified Insights: Switch cleanly between Analytics Charts and Milestones & Activity */}
      <ScrollReveal delayMs={89}>
        <section
          ref={insightsRef}
          className="pt-[34px] border-t border-[var(--border-hairline)] space-y-[21px]"
          data-testid="dashboard-analytics-section"
        >
          <div className="flex flex-wrap items-center justify-between gap-[13px]">
            <p className="text-[11px] uppercase tracking-[0.14em] text-[var(--gold-muted)]">
              Insights &amp; History
            </p>
            <SegmentedControl<DashboardInsightTab>
              ariaLabel="Dashboard insights view"
              value={insightTab}
              options={[
                { value: 'analytics', label: 'Analytics' },
                { value: 'milestones', label: 'Milestones & History' }
              ]}
              onChange={setInsightTab}
            />
          </div>

          {insightTab === 'analytics' ? (
            <div className="grid grid-cols-1 xl:grid-cols-2 gap-[21px]">
              <SurfaceCard variant="graphite" eyebrow="Execution" title="Task Completion Over Time">
                {analytics && analytics.taskCompletionByDate.length > 0 ? (
                  <div className="h-[185px] w-full" data-testid="chart-task-completion">
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart data={[...analytics.taskCompletionByDate]}>
                        <CartesianGrid stroke="rgba(244,242,238,0.06)" vertical={false} />
                        <XAxis dataKey="date" stroke="#76736D" fontSize={11} />
                        <YAxis allowDecimals={false} stroke="#76736D" fontSize={11} />
                        <Tooltip contentStyle={DASHBOARD_TOOLTIP_STYLE} />
                        <Bar
                          dataKey="completed"
                          name="Completed Tasks"
                          fill="#C2A268"
                          radius={[4, 4, 0, 0]}
                        />
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                ) : (
                  <DashboardEmptyChart message="Complete tasks to plot real completion volume over time." />
                )}
              </SurfaceCard>

              <SurfaceCard variant="graphite" eyebrow="Placement & DSA" title="Problem Mastery">
                {analytics && analytics.dsaMasteryBreakdown.length > 0 ? (
                  <div className="h-[185px] w-full" data-testid="chart-dsa-mastery">
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart data={[...analytics.dsaMasteryBreakdown]}>
                        <CartesianGrid stroke="rgba(244,242,238,0.06)" vertical={false} />
                        <XAxis dataKey="label" stroke="#76736D" fontSize={11} />
                        <YAxis allowDecimals={false} stroke="#76736D" fontSize={11} />
                        <Tooltip contentStyle={DASHBOARD_TOOLTIP_STYLE} />
                        <Bar dataKey="count" name="Problems" fill="#D8C297" radius={[4, 4, 0, 0]} />
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                ) : (
                  <DashboardEmptyChart message="Log problems in Placement & DSA to compare independent vs assisted mastery." />
                )}
              </SurfaceCard>

              <SurfaceCard variant="graphite" eyebrow="Endurance" title="Running Distance & Pace">
                {analytics && analytics.runningTrend.length > 0 ? (
                  <div className="h-[185px] w-full" data-testid="chart-running-trend">
                    <ResponsiveContainer width="100%" height="100%">
                      <LineChart data={[...analytics.runningTrend]}>
                        <CartesianGrid stroke="rgba(244,242,238,0.06)" vertical={false} />
                        <XAxis dataKey="date" stroke="#76736D" fontSize={11} />
                        <YAxis stroke="#76736D" fontSize={11} />
                        <Tooltip contentStyle={DASHBOARD_TOOLTIP_STYLE} />
                        <Line
                          type="monotone"
                          dataKey="distanceKm"
                          name="Distance (km)"
                          stroke="#C2A268"
                          strokeWidth={2}
                          dot={{ r: 3 }}
                        />
                        <Line
                          type="monotone"
                          dataKey="paceMinPerKm"
                          name="Pace (min/km)"
                          stroke="#A6A29A"
                          strokeWidth={1.75}
                          dot={{ r: 3 }}
                        />
                      </LineChart>
                    </ResponsiveContainer>
                  </div>
                ) : (
                  <DashboardEmptyChart message="No running sessions logged yet." />
                )}
              </SurfaceCard>

              <SurfaceCard variant="graphite" eyebrow="Personal Growth" title="Earned XP by Domain">
                {analytics && analytics.xpByDomain.some((d) => d.xp > 0) ? (
                  <div className="h-[185px] w-full" data-testid="chart-xp-by-domain">
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart data={[...analytics.xpByDomain]}>
                        <CartesianGrid stroke="rgba(244,242,238,0.06)" vertical={false} />
                        <XAxis dataKey="label" stroke="#76736D" fontSize={11} />
                        <YAxis stroke="#76736D" fontSize={11} />
                        <Tooltip contentStyle={DASHBOARD_TOOLTIP_STYLE} />
                        <Bar dataKey="xp" name="Earned XP" fill="#C2A268" radius={[4, 4, 0, 0]} />
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                ) : (
                  <DashboardEmptyChart message="Complete activities across any module to chart your cross-domain XP." />
                )}
              </SurfaceCard>
            </div>
          ) : (
            <div className="space-y-[21px]">
              {preferences.gamificationEnabled ? (
                <SurfaceCard
                  variant="graphite"
                  eyebrow="Empirical Milestones"
                  title="Achievements"
                  headerAction={
                    <Badge tone="gold" mono>
                      {unlockedMilestones} / {ACHIEVEMENT_CATALOG.length} Unlocked
                    </Badge>
                  }
                >
                  <div
                    className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-[13px]"
                    data-testid="achievements-grid"
                  >
                    {ACHIEVEMENT_CATALOG.map((spec) => {
                      const unlocked = unlockedCodes.has(spec.code);
                      return (
                        <div
                          key={spec.code}
                          className={`rounded-[var(--radius-sm)] border p-[13px] flex items-start gap-[10px] ${
                            unlocked
                              ? 'bg-[rgba(194,162,104,0.10)] border-[var(--border-alchemical)]'
                              : 'bg-[rgba(10,10,11,0.45)] border-[var(--border-hairline)] opacity-65'
                          }`}
                        >
                          {unlocked ? (
                            <Check size={15} className="mt-0.5 shrink-0 text-[var(--gold-champagne)]" />
                          ) : (
                            <Award size={15} className="mt-0.5 shrink-0 text-[var(--ink-pewter)]" />
                          )}
                          <div className="min-w-0">
                            <p className="text-[13px] font-medium text-[var(--ink-ivory)]">
                              {spec.title}
                            </p>
                            <p className="mt-[2px] text-[11.5px] text-[var(--ink-parchment)] leading-snug">
                              {spec.description}
                            </p>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </SurfaceCard>
              ) : (
                <SurfaceCard variant="graphite">
                  <p className="text-[13.5px] text-[var(--ink-parchment)]">
                    Progression indicators are currently turned off in Settings. Your completed
                    activity history below continues to be preserved.
                  </p>
                </SurfaceCard>
              )}

              <SurfaceCard
                variant="graphite"
                eyebrow="Chronological Ledger"
                title="Completed Activity History"
                headerAction={
                  <Badge tone="neutral" mono>
                    {snapshot?.growth.totalCompletedActivities ?? 0} Recorded
                  </Badge>
                }
              >
                {streamEvents.length === 0 ? (
                  <p className="text-[14px] text-[var(--ink-pewter)] leading-[1.618]">
                    Completed tasks, solved problems, workouts, and runs appear here automatically.
                  </p>
                ) : (
                  <div
                    className="divide-y divide-[var(--border-hairline)]"
                    data-testid="growth-activity-history"
                  >
                    {streamEvents.map((ev) => {
                      const rule = GROWTH_XP_SCHEDULE[ev.eventType];
                      return (
                        <div
                          key={ev.id}
                          className="py-[13px] first:pt-0 last:pb-0 flex flex-wrap items-baseline justify-between gap-[13px]"
                        >
                          <div className="min-w-0">
                            <p className="text-[14px] text-[var(--ink-ivory)]">{ev.summary}</p>
                            <p className="mt-[2px] text-[11.5px] text-[var(--ink-pewter)]">
                              {ev.occurredAt.slice(0, 10)} &middot; {rule.label}
                            </p>
                          </div>
                          {preferences.gamificationEnabled && (
                            <span className="font-mono-telemetry text-[12px] text-[var(--gold-antique)] shrink-0">
                              +{rule.xpAmount} XP
                            </span>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}

                <InfiniteScrollSentinel
                  hasMore={streamCursor !== null}
                  isLoading={loadingStreamMore}
                  onLoadMore={() => void loadMoreStream()}
                  loadMoreLabel="Load older activity"
                  endLabel="End of recorded activity history."
                />
              </SurfaceCard>
            </div>
          )}
        </section>
      </ScrollReveal>

      {/* Quick Add Task Modal */}
      <ResponsiveModal
        isOpen={quickTaskOpen}
        eyebrow="Quick Entry"
        title="New Task"
        onClose={() => setQuickTaskOpen(false)}
        footer={
          <div className="flex items-center justify-end gap-[13px]">
            <Button variant="ghost" onClick={() => setQuickTaskOpen(false)}>
              Cancel
            </Button>
            <Button
              variant="primary"
              disabled={savingQuick}
              onClick={(e) => void handleCreateQuickTask(e)}
            >
              {savingQuick ? 'Saving...' : 'Save Quick Task'}
            </Button>
          </div>
        }
      >
        <form onSubmit={(e) => void handleCreateQuickTask(e)} className="space-y-[21px]">
          {quickError && (
            <div
              role="alert"
              className="rounded-[var(--radius-sm)] border border-[#7D3A3A] bg-[rgba(176,74,74,0.12)] px-[13px] py-[10px] text-[13px] text-[var(--ink-ivory)]"
            >
              {quickError}
            </div>
          )}
          <div>
            <label
              htmlFor="quick-task-title"
              className="block mb-[8px] text-[11px] font-medium uppercase tracking-[0.12em] text-[var(--ink-pewter)]"
            >
              Task Title
            </label>
            <TextInput
              id="quick-task-title"
              value={quickTitle}
              onChange={(e) => setQuickTitle(e.target.value)}
              placeholder="What requires your focus?"
              autoFocus
            />
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-[13px]">
            <div>
              <label
                htmlFor="quick-task-due"
                className="block mb-[8px] text-[11px] font-medium uppercase tracking-[0.12em] text-[var(--ink-pewter)]"
              >
                Due Date
              </label>
              <TextInput
                id="quick-task-due"
                type="date"
                value={quickDueDate}
                onChange={(e) => setQuickDueDate(e.target.value)}
              />
            </div>
            <div>
              <label
                htmlFor="quick-task-priority"
                className="block mb-[8px] text-[11px] font-medium uppercase tracking-[0.12em] text-[var(--ink-pewter)]"
              >
                Priority
              </label>
              <SelectInput
                id="quick-task-priority"
                value={quickPriority}
                onChange={(e) => setQuickPriority(e.target.value as TaskPriority)}
              >
                <option value="low">Low</option>
                <option value="medium">Medium</option>
                <option value="high">High</option>
                <option value="critical">Critical</option>
              </SelectInput>
            </div>
          </div>
          <label className="flex items-center gap-[10px] text-[13.5px] text-[var(--ink-ivory)] cursor-pointer">
            <input
              type="checkbox"
              checked={quickFocus}
              onChange={(e) => setQuickFocus(e.target.checked)}
              className="w-4 h-4 accent-[var(--gold-antique)]"
            />
            Pin to Today&apos;s Daily Focus
          </label>
        </form>
      </ResponsiveModal>
    </div>
  );
}
