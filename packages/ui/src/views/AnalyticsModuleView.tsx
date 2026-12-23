import React, { useCallback, useEffect, useState } from 'react';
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
import type { AnalyticsSnapshot } from '@yggdrasil/database';
import type { AppError } from '@yggdrasil/shared';
import { Badge } from '../components/Badge.js';
import { ErrorBanner } from '../components/ErrorBoundary.js';
import { SurfaceCard } from '../components/SurfaceCard.js';
import { useDatabaseRuntime } from '../context/DatabaseContext.js';

const TOOLTIP_STYLE: React.CSSProperties = {
  backgroundColor: '#141418',
  border: '1px solid rgba(198,161,91,0.35)',
  borderRadius: '6px',
  color: '#EDE7DB',
  fontSize: '12px'
};

function HonestEmptyChart({ message }: { readonly message: string }): React.JSX.Element {
  return (
    <div className="h-[210px] rounded-[var(--radius-sm)] bg-[var(--surface-void)] border border-[var(--border-hairline)] flex items-center justify-center p-5 text-center">
      <p className="max-w-[40ch] text-[13px] text-[var(--ink-pewter)] leading-relaxed">{message}</p>
    </div>
  );
}

export function AnalyticsModuleView(): React.JSX.Element {
  const { runtime, revision } = useDatabaseRuntime();
  const [data, setData] = useState<AnalyticsSnapshot | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<AppError | null>(null);

  const loadAnalytics = useCallback(async () => {
    if (!runtime) return;
    setLoading(true);
    const res = await runtime.growthAndAnalytics.getAnalyticsSnapshot();
    if (!res.ok) {
      setError(res.error);
      setLoading(false);
      return;
    }
    setData(res.value);
    setError(null);
    setLoading(false);
  }, [runtime]);

  useEffect(() => {
    void loadAnalytics();
  }, [loadAnalytics, revision]);

  const totalXp = data ? data.xpByDomain.reduce((acc, d) => acc + d.xp, 0) : 0;

  return (
    <div className="space-y-6">
      {error && <ErrorBanner error={error} onRetry={() => void loadAnalytics()} />}

      <SurfaceCard variant="alchemical">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-[0.12em] text-[var(--gold-antique)]">
              Empirical Telemetry
            </p>
            <h2 className="mt-1 font-display text-[26px] text-[var(--ink-ivory)] leading-tight">
              Real-Data Personal Analytics
            </h2>
          </div>
          <Badge tone="verdigris" mono>
            {loading ? 'Querying SQLite...' : '100% Local SQLite Derived'}
          </Badge>
        </div>
      </SurfaceCard>

      <div className="grid grid-cols-1 xl:grid-cols-2 gap-5">
        {/* 1. Task Completion Over Time */}
        <SurfaceCard
          variant="graphite"
          romanIndex="I"
          eyebrow="Execution"
          title="Task Completion Over Time"
        >
          {data && data.taskCompletionByDate.length > 0 ? (
            <div className="h-[220px] w-full" data-testid="chart-task-completion">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={[...data.taskCompletionByDate]}>
                  <CartesianGrid stroke="rgba(237,231,219,0.06)" vertical={false} />
                  <XAxis dataKey="date" stroke="#8C867B" fontSize={11} />
                  <YAxis allowDecimals={false} stroke="#8C867B" fontSize={11} />
                  <Tooltip contentStyle={TOOLTIP_STYLE} />
                  <Bar dataKey="completed" name="Completed Tasks" fill="#C6A15B" radius={[3, 3, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          ) : (
            <HonestEmptyChart message="No completed tasks recorded yet. Complete tasks to plot real completion volume over time." />
          )}
        </SurfaceCard>

        {/* 2. DSA Mastery Distribution */}
        <SurfaceCard
          variant="graphite"
          romanIndex="II"
          eyebrow="Placement & DSA"
          title="Problem Mastery Breakdown"
        >
          {data && data.dsaMasteryBreakdown.length > 0 ? (
            <div className="h-[220px] w-full" data-testid="chart-dsa-mastery">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={[...data.dsaMasteryBreakdown]}>
                  <CartesianGrid stroke="rgba(237,231,219,0.06)" vertical={false} />
                  <XAxis dataKey="label" stroke="#8C867B" fontSize={11} />
                  <YAxis allowDecimals={false} stroke="#8C867B" fontSize={11} />
                  <Tooltip contentStyle={TOOLTIP_STYLE} />
                  <Bar dataKey="count" name="Problems" fill="#C2A268" radius={[4, 4, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          ) : (
            <HonestEmptyChart message="No coding problems logged yet. Record problems in Placement & DSA to compare independent vs assisted mastery." />
          )}
        </SurfaceCard>

        {/* 3. Coding Session Duration */}
        <SurfaceCard
          variant="graphite"
          romanIndex="III"
          eyebrow="Deep Work"
          title="Coding Practice Minutes"
        >
          {data && data.codingActivityByDate.length > 0 ? (
            <div className="h-[220px] w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={[...data.codingActivityByDate]}>
                  <CartesianGrid stroke="rgba(237,231,219,0.06)" vertical={false} />
                  <XAxis dataKey="date" stroke="#8C867B" fontSize={11} />
                  <YAxis stroke="#8C867B" fontSize={11} />
                  <Tooltip contentStyle={TOOLTIP_STYLE} />
                  <Bar dataKey="minutes" name="Minutes" fill="#E0C98D" radius={[3, 3, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          ) : (
            <HonestEmptyChart message="No coding sessions logged yet. Log sessions to track daily practice duration." />
          )}
        </SurfaceCard>

        {/* 4. Academic Task Distribution */}
        <SurfaceCard
          variant="graphite"
          romanIndex="IV"
          eyebrow="Academics"
          title="Academic Deliverable Status"
        >
          {data && data.academicStatusDistribution.length > 0 ? (
            <div className="h-[220px] w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={[...data.academicStatusDistribution]}>
                  <CartesianGrid stroke="rgba(237,231,219,0.06)" vertical={false} />
                  <XAxis dataKey="label" stroke="#8C867B" fontSize={11} />
                  <YAxis allowDecimals={false} stroke="#8C867B" fontSize={11} />
                  <Tooltip contentStyle={TOOLTIP_STYLE} />
                  <Bar dataKey="count" name="Deliverables" fill="#B89558" radius={[3, 3, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          ) : (
            <HonestEmptyChart message="No academic deliverables recorded yet. Add assignments or exams in Academics to inspect distribution." />
          )}
        </SurfaceCard>

        {/* 5. Running Distance & Pace Trend */}
        <SurfaceCard
          variant="graphite"
          romanIndex="V"
          eyebrow="Endurance"
          title="Running Distance (km) & Pace (min/km)"
        >
          {data && data.runningTrend.length > 0 ? (
            <div className="h-[220px] w-full" data-testid="chart-running-trend">
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={[...data.runningTrend]}>
                  <CartesianGrid stroke="rgba(237,231,219,0.06)" vertical={false} />
                  <XAxis dataKey="date" stroke="#8C867B" fontSize={11} />
                  <YAxis stroke="#8C867B" fontSize={11} />
                  <Tooltip contentStyle={TOOLTIP_STYLE} />
                  <Line
                    type="monotone"
                    dataKey="distanceKm"
                    name="Distance (km)"
                    stroke="#C6A15B"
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
            <HonestEmptyChart message="No running sessions logged yet. Log runs in Fitness & Running to plot real distance and derived pace trends." />
          )}
        </SurfaceCard>

        {/* 6. Personal Growth XP by Domain */}
        <SurfaceCard
          variant="graphite"
          romanIndex="VI"
          eyebrow="Personal Growth"
          title="Empirical XP by Domain"
        >
          {data && totalXp > 0 ? (
            <div className="h-[220px] w-full" data-testid="chart-xp-by-domain">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={[...data.xpByDomain]}>
                  <CartesianGrid stroke="rgba(237,231,219,0.06)" vertical={false} />
                  <XAxis dataKey="label" stroke="#8C867B" fontSize={11} />
                  <YAxis stroke="#8C867B" fontSize={11} />
                  <Tooltip contentStyle={TOOLTIP_STYLE} />
                  <Bar dataKey="xp" name="Earned XP" fill="#C6A15B" radius={[3, 3, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          ) : (
            <HonestEmptyChart message="No XP earned yet. Complete real activities across any module to chart your cross-domain growth." />
          )}
        </SurfaceCard>
      </div>
    </div>
  );
}
