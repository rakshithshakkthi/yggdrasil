import React, { useCallback, useEffect, useState } from 'react';
import type {
  ExerciseHistorySummary,
  WorkoutSessionWithExercises
} from '@yggdrasil/database';
import {
  INITIAL_WEEKLY_WORKOUT_STRUCTURE,
  selectSurfaceQuotation,
  type DayWorkoutAllocation
} from '@yggdrasil/domain';
import {
  formatHumanDateOnly,
  formatLocalDateOnly,
  type AppError
} from '@yggdrasil/shared';
import {
  calculateDerivedPaceSecondsPerKm,
  type RunCompletionStatus,
  type RunningSessionRecord,
  type WorkoutCompletionStatus
} from '@yggdrasil/validation';
import { Badge } from '../components/Badge.js';
import { Button } from '../components/Button.js';
import { EmptyState } from '../components/EmptyState.js';
import { ErrorBanner } from '../components/ErrorBoundary.js';
import { ExpandableSearch } from '../components/ExpandableSearch.js';
import { InfiniteScrollSentinel } from '../components/InfiniteScrollSentinel.js';
import {
  FormField,
  SegmentedControl,
  SelectInput,
  TextArea,
  TextInput,
  ToggleSwitch
} from '../components/FormControls.js';
import { Award, Edit3, Plus, Trash2 } from '../components/Icons.js';
import { ResponsiveModal } from '../components/ResponsiveModal.js';
import { SkeletonHandoff } from '../components/SkeletonHandoff.js';
import { SurfaceCard } from '../components/SurfaceCard.js';
import { useDatabaseRuntime } from '../context/DatabaseContext.js';
import { useShellPreferences } from '../context/ShellPreferencesContext.js';

type FitnessSection = 'workouts' | 'running' | 'history' | 'structure';

export function formatPaceMmSs(paceSecondsPerKm: number | null): string {
  if (paceSecondsPerKm === null || !Number.isFinite(paceSecondsPerKm) || paceSecondsPerKm <= 0) {
    return '—';
  }
  const totalSec = Math.round(paceSecondsPerKm);
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return `${mins.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')} /km`;
}

export function formatDurationHms(durationSeconds: number): string {
  const hrs = Math.floor(durationSeconds / 3600);
  const mins = Math.floor((durationSeconds % 3600) / 60);
  const secs = durationSeconds % 60;
  if (hrs > 0) {
    return `${hrs}h ${mins.toString().padStart(2, '0')}m ${secs.toString().padStart(2, '0')}s`;
  }
  return `${mins}m ${secs.toString().padStart(2, '0')}s`;
}

interface ExerciseDraftRow {
  readonly key: string;
  readonly exerciseName: string;
  readonly sets: string;
  readonly reps: string;
  readonly weightKg: string;
  readonly rpe: string;
  readonly notes: string;
}

function createEmptyExerciseRow(index: number): ExerciseDraftRow {
  return {
    key: `ex-draft-${Date.now()}-${index}`,
    exerciseName: '',
    sets: '3',
    reps: '8',
    weightKg: '0',
    rpe: '',
    notes: ''
  };
}

export function FitnessModuleView(): React.JSX.Element {
  const { phase, runtime, revision } = useDatabaseRuntime();
  const { preferences } = useShellPreferences();
  const todayLocal = formatLocalDateOnly();

  const [section, setSection] = useState<FitnessSection>('workouts');
  const [searchQuery, setSearchQuery] = useState<string>('');

  const [weeklyStructure, setWeeklyStructure] = useState<readonly DayWorkoutAllocation[]>(
    INITIAL_WEEKLY_WORKOUT_STRUCTURE
  );
  const [workouts, setWorkouts] = useState<readonly WorkoutSessionWithExercises[]>([]);
  const [workoutsCursor, setWorkoutsCursor] = useState<{
    readonly sortValue: string;
    readonly id: string;
  } | null>(null);

  const [runs, setRuns] = useState<readonly RunningSessionRecord[]>([]);
  const [runsCursor, setRunsCursor] = useState<{
    readonly sortValue: string;
    readonly id: string;
  } | null>(null);

  const [distinctExercises, setDistinctExercises] = useState<
    readonly {
      readonly exerciseName: string;
      readonly exerciseNameNormalized: string;
      readonly entryCount: number;
      readonly maxWeightKg: number;
    }[]
  >([]);
  const [selectedExerciseHistory, setSelectedExerciseHistory] =
    useState<ExerciseHistorySummary | null>(null);

  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [opError, setOpError] = useState<AppError | null>(null);

  // Workout Session + Dynamic Exercises Modal
  const [workoutModalOpen, setWorkoutModalOpen] = useState<boolean>(false);
  const [workoutDraft, setWorkoutDraft] = useState<{
    readonly id: string | null;
    readonly sessionDate: string;
    readonly workoutType: string;
    readonly durationMinutes: string;
    readonly completionStatus: WorkoutCompletionStatus;
    readonly bodyWeightKg: string;
    readonly notes: string;
    readonly exercises: readonly ExerciseDraftRow[];
  }>({
    id: null,
    sessionDate: todayLocal,
    workoutType: 'Push',
    durationMinutes: '60',
    completionStatus: 'completed',
    bodyWeightKg: '',
    notes: '',
    exercises: [createEmptyExerciseRow(0)]
  });

  // Running Session Modal
  const [runModalOpen, setRunModalOpen] = useState<boolean>(false);
  const [runDraft, setRunDraft] = useState<{
    readonly id: string | null;
    readonly runDate: string;
    readonly durationMinutesPart: string;
    readonly durationSecondsPart: string;
    readonly distanceKm: string;
    readonly completionStatus: RunCompletionStatus;
    readonly notes: string;
  }>({
    id: null,
    runDate: todayLocal,
    durationMinutesPart: '60',
    durationSecondsPart: '0',
    distanceKm: '10',
    completionStatus: 'completed',
    notes: ''
  });

  // Weekly Structure Modal
  const [structureModalOpen, setStructureModalOpen] = useState<boolean>(false);
  const [structureDraft, setStructureDraft] = useState<readonly DayWorkoutAllocation[]>(
    INITIAL_WEEKLY_WORKOUT_STRUCTURE
  );

  const [formError, setFormError] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState<boolean>(false);

  const loadFitnessData = useCallback(async () => {
    if (!runtime) {
      setIsLoading(false);
      return;
    }
    setIsLoading(true);
    const [structRes, workoutRes, runRes, distinctRes] = await Promise.all([
      runtime.fitness.getWeeklyWorkoutStructure(),
      runtime.fitness.listWorkoutSessionsPage({
        ...(section === 'workouts' && searchQuery.trim()
          ? { searchQuery: searchQuery.trim() }
          : {}),
        limit: 20
      }),
      runtime.fitness.listRunningSessionsPage({ limit: 20 }),
      runtime.fitness.listDistinctExercises()
    ]);
    setIsLoading(false);

    if (structRes.ok) setWeeklyStructure(structRes.value);
    if (!workoutRes.ok) {
      setOpError(workoutRes.error);
      return;
    }
    if (!runRes.ok) {
      setOpError(runRes.error);
      return;
    }
    setWorkouts(workoutRes.value.items);
    setWorkoutsCursor(workoutRes.value.nextCursor);
    setRuns(runRes.value.items);
    setRunsCursor(runRes.value.nextCursor);
    if (distinctRes.ok) {
      setDistinctExercises(distinctRes.value);
    }
  }, [runtime, section, searchQuery]);

  useEffect(() => {
    void loadFitnessData();
  }, [loadFitnessData, revision]);

  // Keep inspected exercise Personal Best & history in live sync after any workout edit/delete
  const inspectedExerciseName = selectedExerciseHistory?.exerciseNameNormalized ?? null;
  useEffect(() => {
    if (!runtime || !inspectedExerciseName) return;
    let cancelled = false;
    void runtime.fitness.getExerciseHistoryAndPersonalBest(inspectedExerciseName).then((res) => {
      if (!cancelled && res.ok) {
        setSelectedExerciseHistory(res.value);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [runtime, inspectedExerciseName, revision]);

  // Open Workout Modal
  const openNewWorkout = (): void => {
    setWorkoutDraft({
      id: null,
      sessionDate: todayLocal,
      workoutType: 'Push',
      durationMinutes: '60',
      completionStatus: 'completed',
      bodyWeightKg: '',
      notes: '',
      exercises: [createEmptyExerciseRow(0)]
    });
    setFormError(null);
    setWorkoutModalOpen(true);
  };

  const openEditWorkout = (entry: WorkoutSessionWithExercises): void => {
    setWorkoutDraft({
      id: entry.session.id,
      sessionDate: entry.session.sessionDate,
      workoutType: entry.session.workoutType,
      durationMinutes: String(entry.session.durationMinutes),
      completionStatus: entry.session.completionStatus,
      bodyWeightKg:
        entry.session.bodyWeightKg === null ? '' : String(entry.session.bodyWeightKg),
      notes: entry.session.notes,
      exercises:
        entry.exercises.length > 0
          ? entry.exercises.map((ex) => ({
              key: ex.id,
              exerciseName: ex.exerciseName,
              sets: String(ex.sets),
              reps: String(ex.reps),
              weightKg: String(ex.weightKg),
              rpe: ex.rpe === null ? '' : String(ex.rpe),
              notes: ex.notes
            }))
          : []
    });
    setFormError(null);
    setWorkoutModalOpen(true);
  };

  const handleSaveWorkout = async (event: React.FormEvent): Promise<void> => {
    event.preventDefault();
    if (!runtime) return;

    const duration = Number(workoutDraft.durationMinutes);
    const bodyWeight =
      workoutDraft.bodyWeightKg.trim() === '' ? null : Number(workoutDraft.bodyWeightKg);

    if (Number.isNaN(duration) || (bodyWeight !== null && Number.isNaN(bodyWeight))) {
      setFormError('Duration and body weight must be valid numbers.');
      return;
    }

    const nonEmptyExercises = workoutDraft.exercises.filter(
      (ex) => ex.exerciseName.trim().length > 0
    );
    const parsedExercises = [];

    for (let i = 0; i < nonEmptyExercises.length; i += 1) {
      const ex = nonEmptyExercises[i]!;
      const sets = Number(ex.sets);
      const reps = Number(ex.reps);
      const weightKg = Number(ex.weightKg);
      const rpe = ex.rpe.trim() === '' ? null : Number(ex.rpe);
      if (
        Number.isNaN(sets) ||
        Number.isNaN(reps) ||
        Number.isNaN(weightKg) ||
        (rpe !== null && Number.isNaN(rpe))
      ) {
        setFormError(`Exercise #${i + 1} has invalid numeric values.`);
        return;
      }
      parsedExercises.push({
        exerciseName: ex.exerciseName,
        sortOrder: i,
        sets,
        reps,
        weightKg,
        rpe,
        notes: ex.notes
      });
    }

    setIsSaving(true);
    setFormError(null);

    const payload = {
      sessionDate: workoutDraft.sessionDate,
      workoutType: workoutDraft.workoutType,
      durationMinutes: duration,
      completionStatus: workoutDraft.completionStatus,
      bodyWeightKg: bodyWeight,
      notes: workoutDraft.notes,
      exercises: parsedExercises
    };

    const res = workoutDraft.id
      ? await runtime.fitness.updateWorkoutSessionWithExercises(workoutDraft.id, payload)
      : await runtime.fitness.createWorkoutSessionWithExercises(payload);

    setIsSaving(false);
    if (!res.ok) {
      setFormError(res.error.userMessage);
      return;
    }
    setWorkoutModalOpen(false);
  };

  // Running Modal
  const openNewRun = (): void => {
    setRunDraft({
      id: null,
      runDate: todayLocal,
      durationMinutesPart: '60',
      durationSecondsPart: '0',
      distanceKm: '10',
      completionStatus: 'completed',
      notes: ''
    });
    setFormError(null);
    setRunModalOpen(true);
  };

  const openEditRun = (run: RunningSessionRecord): void => {
    setRunDraft({
      id: run.id,
      runDate: run.runDate,
      durationMinutesPart: String(Math.floor(run.durationSeconds / 60)),
      durationSecondsPart: String(run.durationSeconds % 60),
      distanceKm: String(run.distanceKm),
      completionStatus: run.completionStatus,
      notes: run.notes
    });
    setFormError(null);
    setRunModalOpen(true);
  };

  const handleSaveRun = async (event: React.FormEvent): Promise<void> => {
    event.preventDefault();
    if (!runtime) return;

    const mins = Number(runDraft.durationMinutesPart || '0');
    const secs = Number(runDraft.durationSecondsPart || '0');
    const dist = Number(runDraft.distanceKm);

    if (
      Number.isNaN(mins) ||
      Number.isNaN(secs) ||
      Number.isNaN(dist) ||
      mins < 0 ||
      secs < 0 ||
      secs >= 60
    ) {
      setFormError('Enter valid minutes, seconds (0–59), and distance in kilometres.');
      return;
    }

    const totalSeconds = Math.round(mins * 60 + secs);
    setIsSaving(true);
    setFormError(null);

    const payload = {
      runDate: runDraft.runDate,
      durationSeconds: totalSeconds,
      distanceKm: dist,
      completionStatus: runDraft.completionStatus,
      notes: runDraft.notes
    };

    const res = runDraft.id
      ? await runtime.fitness.updateRunningSession(runDraft.id, payload)
      : await runtime.fitness.createRunningSession(payload);

    setIsSaving(false);
    if (!res.ok) {
      setFormError(res.error.userMessage);
      return;
    }
    setRunModalOpen(false);
  };

  const handleInspectExercise = async (exerciseName: string): Promise<void> => {
    if (!runtime) return;
    const res = await runtime.fitness.getExerciseHistoryAndPersonalBest(exerciseName);
    if (res.ok) {
      setSelectedExerciseHistory(res.value);
      setSection('history');
    } else {
      setOpError(res.error);
    }
  };

  const handleSaveStructure = async (event: React.FormEvent): Promise<void> => {
    event.preventDefault();
    if (!runtime) return;
    setIsSaving(true);
    setFormError(null);
    const res = await runtime.fitness.saveWeeklyWorkoutStructure(structureDraft);
    setIsSaving(false);
    if (!res.ok) {
      setFormError(res.error.userMessage);
      return;
    }
    setStructureModalOpen(false);
  };

  const previewRunSeconds =
    (Number(runDraft.durationMinutesPart) || 0) * 60 +
    (Number(runDraft.durationSecondsPart) || 0);
  const previewRunPace = calculateDerivedPaceSecondsPerKm(
    previewRunSeconds,
    Number(runDraft.distanceKm) || 0
  );

  if (phase !== 'ready' || !runtime) {
    return (
      <SkeletonHandoff isLoading={phase === 'initializing'} rows={4}>
        <EmptyState
          eyebrow="Fitness & Running"
          title="Local SQLite connection is not active"
          description="Initialize the local SQLite database to record workouts, personal bests, and runs."
        />
      </SkeletonHandoff>
    );
  }

  const quote = selectSurfaceQuotation('empty_state', 'fitness', preferences.quotationsEnabled);

  return (
    <div className="space-y-5">
      {opError && (
        <ErrorBanner
          error={opError}
          onRetry={() => {
            setOpError(null);
            void loadFitnessData();
          }}
          onDismiss={() => setOpError(null)}
        />
      )}

      {/* Top Controls */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <SegmentedControl<FitnessSection>
          ariaLabel="Fitness and running sections"
          value={section}
          options={[
            { value: 'workouts', label: 'Gym Sessions' },
            { value: 'running', label: 'Running' },
            { value: 'history', label: `Exercise PBs (${distinctExercises.length})` },
            { value: 'structure', label: 'Weekly Structure' }
          ]}
          onChange={setSection}
        />

        <div className="flex flex-wrap items-center gap-2">
          {section === 'workouts' && (
            <ExpandableSearch
              value={searchQuery}
              placeholder="Search workouts or lifts..."
              ariaLabel="Search workouts"
              onChange={setSearchQuery}
            />
          )}
          <Button size="sm" variant="secondary" leftIcon={<Plus size={14} />} onClick={openNewRun}>
            Log Run
          </Button>
          <Button size="sm" variant="primary" leftIcon={<Plus size={14} />} onClick={openNewWorkout}>
            Log Workout
          </Button>
        </div>
      </div>

      <SkeletonHandoff isLoading={isLoading} rows={4}>
        {section === 'structure' ? (
          <SurfaceCard
            variant="alchemical"
            romanIndex="I"
            eyebrow="Editable Weekly Cadence"
            title="Seven-Day Training Structure"
            subtitle="Initialised to your default split and editable at any time—stored locally and synchronised across paired devices."
            headerAction={
              <Button
                size="sm"
                variant="secondary"
                leftIcon={<Edit3 size={14} />}
                onClick={() => {
                  setStructureDraft(weeklyStructure);
                  setFormError(null);
                  setStructureModalOpen(true);
                }}
              >
                Edit Weekly Structure
              </Button>
            }
          >
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              {weeklyStructure.map((day) => (
                <div
                  key={day.dayOfWeek}
                  className="rounded-[var(--radius-sm)] bg-[var(--surface-void)] border border-[var(--border-hairline)] p-3.5 flex flex-col justify-between gap-2"
                >
                  <span className="text-[11px] font-semibold uppercase tracking-[0.10em] text-[var(--ink-pewter)]">
                    {day.label}
                  </span>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[15px] font-medium text-[var(--ink-ivory)]">
                      {day.focus}
                    </span>
                    {day.isRunFocus && <Badge tone="gold">Run</Badge>}
                  </div>
                </div>
              ))}
            </div>
          </SurfaceCard>
        ) : section === 'workouts' ? (
          workouts.length === 0 ? (
            <EmptyState
              eyebrow="Gym & Strength Ledger"
              title="No workout sessions recorded yet"
              description="Log any workout type with unlimited dynamic exercises (sets, reps, kilograms, RPE) committed atomically to SQLite."
              quotation={quote}
              action={
                <Button variant="primary" leftIcon={<Plus size={16} />} onClick={openNewWorkout}>
                  Log First Workout
                </Button>
              }
            />
          ) : (
            <div className="space-y-3">
              {workouts.map((entry) => (
                <SurfaceCard key={entry.session.id} variant="graphite" className="!p-4">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="text-[17px] font-semibold text-[var(--ink-ivory)]">
                          {entry.session.workoutType}
                        </h3>
                        <Badge
                          tone={
                            entry.session.completionStatus === 'completed'
                              ? 'verdigris'
                              : 'amber'
                          }
                        >
                          {entry.session.completionStatus}
                        </Badge>
                        <Badge tone="neutral" mono>
                          {entry.session.durationMinutes} min
                        </Badge>
                        {entry.session.bodyWeightKg !== null && (
                          <Badge tone="gold" mono>
                            BW {entry.session.bodyWeightKg} kg
                          </Badge>
                        )}
                      </div>
                      <p className="mt-1 font-mono-telemetry text-[11.5px] text-[var(--ink-pewter)]">
                        {formatHumanDateOnly(entry.session.sessionDate)}
                      </p>

                      {entry.exercises.length > 0 && (
                        <div className="mt-3 grid grid-cols-1 sm:grid-cols-2 gap-2">
                          {entry.exercises.map((ex) => (
                            <button
                              key={ex.id}
                              type="button"
                              onClick={() => void handleInspectExercise(ex.exerciseName)}
                              className="text-left rounded-[var(--radius-sm)] bg-[var(--surface-void)] border border-[var(--border-hairline)] hover:border-[var(--border-alchemical)] px-3 py-2 transition-colors cursor-pointer"
                            >
                              <p className="text-[13.5px] font-medium text-[var(--ink-ivory)] truncate">
                                {ex.exerciseName}
                              </p>
                              <p className="font-mono-telemetry text-[12px] text-[var(--gold-champagne)]">
                                {ex.sets} &times; {ex.reps} @ {ex.weightKg} kg
                                {ex.rpe !== null ? ` · RPE ${ex.rpe}` : ''}
                              </p>
                            </button>
                          ))}
                        </div>
                      )}

                      {entry.session.notes && (
                        <p className="mt-2.5 text-[13px] text-[var(--ink-parchment)] whitespace-pre-line">
                          {entry.session.notes}
                        </p>
                      )}
                    </div>

                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        aria-label={`Edit workout ${entry.session.workoutType}`}
                        onClick={() => openEditWorkout(entry)}
                        className="min-w-[38px] min-h-[38px] inline-flex items-center justify-center rounded-[var(--radius-sm)] text-[var(--ink-parchment)] hover:text-[var(--ink-ivory)] cursor-pointer"
                      >
                        <Edit3 size={15} />
                      </button>
                      <button
                        type="button"
                        aria-label={`Delete workout ${entry.session.workoutType}`}
                        onClick={() =>
                          void runtime.fitness.softDeleteWorkoutSession(entry.session.id)
                        }
                        className="min-w-[38px] min-h-[38px] inline-flex items-center justify-center rounded-[var(--radius-sm)] text-[var(--ink-pewter)] hover:text-[#E3928B] cursor-pointer"
                      >
                        <Trash2 size={15} />
                      </button>
                    </div>
                  </div>
                </SurfaceCard>
              ))}

              <InfiniteScrollSentinel
                hasMore={workoutsCursor !== null}
                isLoading={false}
                onLoadMore={() => {
                  if (!workoutsCursor) return;
                  void runtime.fitness
                    .listWorkoutSessionsPage({ cursor: workoutsCursor, limit: 20 })
                    .then((more) => {
                      if (more.ok) {
                        setWorkouts((prev) => {
                          const seen = new Set(prev.map((w) => w.session.id));
                          return [
                            ...prev,
                            ...more.value.items.filter((w) => !seen.has(w.session.id))
                          ];
                        });
                        setWorkoutsCursor(more.value.nextCursor);
                      }
                    });
                }}
                loadMoreLabel="Load Older Workouts"
                endLabel="End of workout archive."
              />
            </div>
          )
        ) : section === 'history' ? (
          distinctExercises.length === 0 ? (
            <EmptyState
              eyebrow="Exercise History & Personal Bests"
              title="No exercise history logged yet"
              description="Once you log exercises inside workout sessions, every movement's weight progression, volume personal bests, and historical sets appear here automatically."
            />
          ) : (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
              <SurfaceCard
                variant="graphite"
                eyebrow="Recorded Movements"
                title="Exercises"
                className="lg:col-span-5"
              >
                <div className="space-y-1.5">
                  {distinctExercises.map((item) => {
                    const isSelected =
                      selectedExerciseHistory?.exerciseNameNormalized ===
                      item.exerciseNameNormalized;
                    return (
                      <button
                        key={item.exerciseNameNormalized}
                        type="button"
                        onClick={() => void handleInspectExercise(item.exerciseName)}
                        className={`w-full px-3.5 py-2.5 rounded-[var(--radius-sm)] flex items-center justify-between gap-2 text-left transition-colors cursor-pointer ${
                          isSelected
                            ? 'bg-[var(--surface-charcoal)] border border-[var(--border-alchemical)] text-[var(--gold-champagne)]'
                            : 'bg-[var(--surface-void)] border border-[var(--border-hairline)] hover:border-[var(--border-elevated)] text-[var(--ink-ivory)]'
                        }`}
                      >
                        <span className="min-w-0">
                          <span className="block text-[14px] font-medium truncate">
                            {item.exerciseName}
                          </span>
                          <span className="block text-[11.5px] text-[var(--ink-pewter)]">
                            {item.entryCount} logged {item.entryCount === 1 ? 'entry' : 'entries'}
                          </span>
                        </span>
                        <span className="font-mono-telemetry text-[12.5px] text-[var(--gold-champagne)] shrink-0">
                          PB {item.maxWeightKg} kg
                        </span>
                      </button>
                    );
                  })}
                </div>
              </SurfaceCard>

              <SurfaceCard
                variant="alchemical"
                eyebrow="Historical Performance"
                title={
                  selectedExerciseHistory
                    ? selectedExerciseHistory.entries[0]?.exerciseName ?? 'Exercise Progression'
                    : 'Select an exercise to inspect personal bests'
                }
                className="lg:col-span-7"
              >
                {!selectedExerciseHistory ? (
                  <p className="text-[13.5px] text-[var(--ink-parchment)]">
                    Choose any movement from the list to view personal bests and session-by-session
                    comparisons.
                  </p>
                ) : (
                  <div className="space-y-4">
                    <div className="grid grid-cols-2 gap-3">
                      <div className="rounded-[var(--radius-sm)] bg-[var(--surface-void)] border border-[var(--border-hairline)] p-3">
                        <span className="text-[10.5px] font-semibold uppercase tracking-[0.10em] text-[var(--ink-pewter)] flex items-center gap-1.5">
                          <Award size={13} className="text-[var(--gold-antique)]" /> Heaviest Load
                        </span>
                        <p className="mt-1 font-mono-telemetry text-[22px] text-[var(--gold-champagne)]">
                          {selectedExerciseHistory.maxWeightKg ?? 0} kg
                        </p>
                      </div>
                      <div className="rounded-[var(--radius-sm)] bg-[var(--surface-void)] border border-[var(--border-hairline)] p-3">
                        <span className="text-[10.5px] font-semibold uppercase tracking-[0.10em] text-[var(--ink-pewter)]">
                          Best Set Volume
                        </span>
                        <p className="mt-1 font-mono-telemetry text-[22px] text-[var(--ink-ivory)]">
                          {selectedExerciseHistory.maxSingleSetVolumeKg ?? 0} kg
                        </p>
                      </div>
                    </div>

                    <div className="space-y-2">
                      {selectedExerciseHistory.entries.map((entry) => (
                        <div
                          key={entry.id}
                          className="rounded-[var(--radius-sm)] bg-[var(--surface-void)] border border-[var(--border-hairline)] px-3.5 py-2.5 flex items-center justify-between gap-3"
                        >
                          <div>
                            <p className="font-mono-telemetry text-[13px] text-[var(--ink-ivory)]">
                              {entry.sets} sets &times; {entry.reps} reps @ {entry.weightKg} kg
                              {entry.rpe !== null ? ` · RPE ${entry.rpe}` : ''}
                            </p>
                            {entry.notes && (
                              <p className="text-[12px] text-[var(--ink-parchment)]">
                                {entry.notes}
                              </p>
                            )}
                          </div>
                          <span className="font-mono-telemetry text-[11.5px] text-[var(--ink-pewter)] shrink-0">
                            {formatHumanDateOnly(entry.sessionDate)}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </SurfaceCard>
            </div>
          )
        ) : runs.length === 0 ? (
          <EmptyState
            eyebrow="Running & Endurance"
            title="No running sessions recorded yet"
            description="Record actual duration and distance with accurate derived pace calculations—no fabricated distances or speeds."
            quotation={quote}
            action={
              <Button variant="primary" leftIcon={<Plus size={16} />} onClick={openNewRun}>
                Log First Run
              </Button>
            }
          />
        ) : (
          <div className="space-y-3">
            {runs.map((run) => (
              <SurfaceCard key={run.id} variant="graphite" className="!p-4">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2.5">
                      <span className="font-mono-telemetry text-[18px] font-medium text-[var(--ink-ivory)]">
                        {run.distanceKm.toFixed(2)} km
                      </span>
                      <Badge tone="gold" mono>
                        {formatPaceMmSs(run.paceSecondsPerKm)}
                      </Badge>
                      <Badge tone="neutral" mono>
                        {formatDurationHms(run.durationSeconds)}
                      </Badge>
                      <Badge
                        tone={run.completionStatus === 'completed' ? 'verdigris' : 'amber'}
                      >
                        {run.completionStatus}
                      </Badge>
                    </div>
                    <p className="mt-1 font-mono-telemetry text-[11.5px] text-[var(--ink-pewter)]">
                      {formatHumanDateOnly(run.runDate)}
                    </p>
                    {run.notes && (
                      <p className="mt-2 text-[13px] text-[var(--ink-parchment)] whitespace-pre-line">
                        {run.notes}
                      </p>
                    )}
                  </div>

                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      aria-label={`Edit run on ${run.runDate}`}
                      onClick={() => openEditRun(run)}
                      className="min-w-[38px] min-h-[38px] inline-flex items-center justify-center rounded-[var(--radius-sm)] text-[var(--ink-parchment)] hover:text-[var(--ink-ivory)] cursor-pointer"
                    >
                      <Edit3 size={15} />
                    </button>
                    <button
                      type="button"
                      aria-label={`Delete run on ${run.runDate}`}
                      onClick={() => void runtime.fitness.softDeleteRunningSession(run.id)}
                      className="min-w-[38px] min-h-[38px] inline-flex items-center justify-center rounded-[var(--radius-sm)] text-[var(--ink-pewter)] hover:text-[#E3928B] cursor-pointer"
                    >
                      <Trash2 size={15} />
                    </button>
                  </div>
                </div>
              </SurfaceCard>
            ))}

            <InfiniteScrollSentinel
              hasMore={runsCursor !== null}
              isLoading={false}
              onLoadMore={() => {
                if (!runsCursor) return;
                void runtime.fitness
                  .listRunningSessionsPage({ cursor: runsCursor, limit: 20 })
                  .then((more) => {
                    if (more.ok) {
                      setRuns((prev) => {
                        const seen = new Set(prev.map((r) => r.id));
                        return [...prev, ...more.value.items.filter((r) => !seen.has(r.id))];
                      });
                      setRunsCursor(more.value.nextCursor);
                    }
                  });
              }}
              loadMoreLabel="Load Older Runs"
              endLabel="End of running archive."
            />
          </div>
        )}
      </SkeletonHandoff>

      {/* Workout Session + Dynamic Exercises Modal */}
      <ResponsiveModal
        isOpen={workoutModalOpen}
        eyebrow="Atomic Workout & Exercise Ledger"
        title={workoutDraft.id ? 'Edit Workout Session' : 'Log Workout Session'}
        onClose={() => setWorkoutModalOpen(false)}
        footer={
          <>
            <Button variant="ghost" onClick={() => setWorkoutModalOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" form="workout-form" variant="primary" isLoading={isSaving}>
              Save Workout
            </Button>
          </>
        }
      >
        <form id="workout-form" onSubmit={(e) => void handleSaveWorkout(e)} className="space-y-4">
          {formError && (
            <p role="alert" className="text-[13px] text-[#E3928B]">
              {formError}
            </p>
          )}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <FormField label="Workout Type" required hint="Freeform — e.g., Push, Pull, Legs + Abs">
              {(props) => (
                <TextInput
                  {...props}
                  required
                  value={workoutDraft.workoutType}
                  onChange={(e) =>
                    setWorkoutDraft({ ...workoutDraft, workoutType: e.target.value })
                  }
                />
              )}
            </FormField>
            <FormField label="Date" required>
              {(props) => (
                <TextInput
                  {...props}
                  required
                  type="date"
                  value={workoutDraft.sessionDate}
                  onChange={(e) =>
                    setWorkoutDraft({ ...workoutDraft, sessionDate: e.target.value })
                  }
                />
              )}
            </FormField>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <FormField label="Duration (min)" required>
              {(props) => (
                <TextInput
                  {...props}
                  required
                  type="number"
                  min="1"
                  max="1440"
                  value={workoutDraft.durationMinutes}
                  onChange={(e) =>
                    setWorkoutDraft({ ...workoutDraft, durationMinutes: e.target.value })
                  }
                />
              )}
            </FormField>
            <FormField label="Status">
              {(props) => (
                <SelectInput
                  {...props}
                  value={workoutDraft.completionStatus}
                  onChange={(e) =>
                    setWorkoutDraft({
                      ...workoutDraft,
                      completionStatus: e.target.value as WorkoutCompletionStatus
                    })
                  }
                >
                  <option value="completed">Completed</option>
                  <option value="in_progress">In Progress</option>
                  <option value="partial">Partial</option>
                  <option value="planned">Planned</option>
                </SelectInput>
              )}
            </FormField>
            <FormField label="Body Weight (kg)">
              {(props) => (
                <TextInput
                  {...props}
                  type="number"
                  min="1"
                  max="500"
                  step="0.1"
                  value={workoutDraft.bodyWeightKg}
                  onChange={(e) =>
                    setWorkoutDraft({ ...workoutDraft, bodyWeightKg: e.target.value })
                  }
                  placeholder="Optional"
                />
              )}
            </FormField>
          </div>

          {/* Dynamic Unconstrained Exercise Entries */}
          <div className="space-y-2.5 pt-2 border-t border-[var(--border-hairline)]">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-semibold uppercase tracking-[0.10em] text-[var(--gold-antique)]">
                Exercises ({workoutDraft.exercises.length})
              </span>
              <Button
                size="sm"
                variant="secondary"
                leftIcon={<Plus size={13} />}
                onClick={() =>
                  setWorkoutDraft({
                    ...workoutDraft,
                    exercises: [
                      ...workoutDraft.exercises,
                      createEmptyExerciseRow(workoutDraft.exercises.length)
                    ]
                  })
                }
              >
                Add Exercise
              </Button>
            </div>

            {workoutDraft.exercises.map((ex, idx) => (
              <div
                key={ex.key}
                className="rounded-[var(--radius-sm)] bg-[var(--surface-void)] border border-[var(--border-hairline)] p-3 space-y-2.5"
              >
                <div className="flex items-center justify-between gap-2">
                  <TextInput
                    aria-label={`Exercise ${idx + 1} name`}
                    value={ex.exerciseName}
                    onChange={(e) => {
                      const next = [...workoutDraft.exercises];
                      next[idx] = { ...ex, exerciseName: e.target.value };
                      setWorkoutDraft({ ...workoutDraft, exercises: next });
                    }}
                    placeholder={`Exercise #${idx + 1} (e.g., Barbell Bench Press)`}
                    className="!min-h-[38px]"
                  />
                  <button
                    type="button"
                    aria-label={`Remove exercise ${idx + 1}`}
                    onClick={() =>
                      setWorkoutDraft({
                        ...workoutDraft,
                        exercises: workoutDraft.exercises.filter((_, i) => i !== idx)
                      })
                    }
                    className="min-w-[36px] min-h-[36px] inline-flex items-center justify-center rounded-[var(--radius-sm)] text-[var(--ink-pewter)] hover:text-[#E3928B] cursor-pointer"
                  >
                    <Trash2 size={15} />
                  </button>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                  <div>
                    <label className="block text-[10px] uppercase tracking-wider text-[var(--ink-pewter)] mb-1">
                      Sets
                    </label>
                    <TextInput
                      aria-label={`Exercise ${idx + 1} sets`}
                      type="number"
                      min="1"
                      max="100"
                      value={ex.sets}
                      onChange={(e) => {
                        const next = [...workoutDraft.exercises];
                        next[idx] = { ...ex, sets: e.target.value };
                        setWorkoutDraft({ ...workoutDraft, exercises: next });
                      }}
                      className="!min-h-[36px] !px-2.5"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] uppercase tracking-wider text-[var(--ink-pewter)] mb-1">
                      Reps
                    </label>
                    <TextInput
                      aria-label={`Exercise ${idx + 1} reps`}
                      type="number"
                      min="0"
                      max="1000"
                      value={ex.reps}
                      onChange={(e) => {
                        const next = [...workoutDraft.exercises];
                        next[idx] = { ...ex, reps: e.target.value };
                        setWorkoutDraft({ ...workoutDraft, exercises: next });
                      }}
                      className="!min-h-[36px] !px-2.5"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] uppercase tracking-wider text-[var(--ink-pewter)] mb-1">
                      Weight (kg)
                    </label>
                    <TextInput
                      aria-label={`Exercise ${idx + 1} weight kg`}
                      type="number"
                      min="0"
                      max="1500"
                      step="0.25"
                      value={ex.weightKg}
                      onChange={(e) => {
                        const next = [...workoutDraft.exercises];
                        next[idx] = { ...ex, weightKg: e.target.value };
                        setWorkoutDraft({ ...workoutDraft, exercises: next });
                      }}
                      className="!min-h-[36px] !px-2.5"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] uppercase tracking-wider text-[var(--ink-pewter)] mb-1">
                      RPE (1–10)
                    </label>
                    <TextInput
                      aria-label={`Exercise ${idx + 1} RPE`}
                      type="number"
                      min="1"
                      max="10"
                      step="0.5"
                      value={ex.rpe}
                      onChange={(e) => {
                        const next = [...workoutDraft.exercises];
                        next[idx] = { ...ex, rpe: e.target.value };
                        setWorkoutDraft({ ...workoutDraft, exercises: next });
                      }}
                      placeholder="—"
                      className="!min-h-[36px] !px-2.5"
                    />
                  </div>
                </div>
              </div>
            ))}
          </div>

          <FormField label="Session Notes">
            {(props) => (
              <TextArea
                {...props}
                rows={2}
                value={workoutDraft.notes}
                onChange={(e) => setWorkoutDraft({ ...workoutDraft, notes: e.target.value })}
              />
            )}
          </FormField>
        </form>
      </ResponsiveModal>

      {/* Running Session Modal */}
      <ResponsiveModal
        isOpen={runModalOpen}
        eyebrow="Endurance & Derived Pace"
        title={runDraft.id ? 'Edit Running Session' : 'Log Running Session'}
        onClose={() => setRunModalOpen(false)}
        footer={
          <>
            <Button variant="ghost" onClick={() => setRunModalOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" form="run-form" variant="primary" isLoading={isSaving}>
              Save Run
            </Button>
          </>
        }
      >
        <form id="run-form" onSubmit={(e) => void handleSaveRun(e)} className="space-y-4">
          {formError && (
            <p role="alert" className="text-[13px] text-[#E3928B]">
              {formError}
            </p>
          )}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <FormField label="Run Date" required>
              {(props) => (
                <TextInput
                  {...props}
                  required
                  type="date"
                  value={runDraft.runDate}
                  onChange={(e) => setRunDraft({ ...runDraft, runDate: e.target.value })}
                />
              )}
            </FormField>
            <FormField label="Distance (km)" required>
              {(props) => (
                <TextInput
                  {...props}
                  required
                  type="number"
                  min="0"
                  max="500"
                  step="0.01"
                  value={runDraft.distanceKm}
                  onChange={(e) => setRunDraft({ ...runDraft, distanceKm: e.target.value })}
                />
              )}
            </FormField>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
            <FormField label="Duration (Minutes)" required>
              {(props) => (
                <TextInput
                  {...props}
                  required
                  type="number"
                  min="0"
                  max="1440"
                  value={runDraft.durationMinutesPart}
                  onChange={(e) =>
                    setRunDraft({ ...runDraft, durationMinutesPart: e.target.value })
                  }
                />
              )}
            </FormField>
            <FormField label="Seconds (0–59)">
              {(props) => (
                <TextInput
                  {...props}
                  type="number"
                  min="0"
                  max="59"
                  value={runDraft.durationSecondsPart}
                  onChange={(e) =>
                    setRunDraft({ ...runDraft, durationSecondsPart: e.target.value })
                  }
                />
              )}
            </FormField>
            <FormField label="Status" className="col-span-2 sm:col-span-1">
              {(props) => (
                <SelectInput
                  {...props}
                  value={runDraft.completionStatus}
                  onChange={(e) =>
                    setRunDraft({
                      ...runDraft,
                      completionStatus: e.target.value as RunCompletionStatus
                    })
                  }
                >
                  <option value="completed">Completed</option>
                  <option value="partial">Partial</option>
                  <option value="planned">Planned</option>
                </SelectInput>
              )}
            </FormField>
          </div>

          <div className="rounded-[var(--radius-sm)] bg-[var(--surface-void)] border border-[var(--border-hairline)] px-3.5 py-2.5 flex items-center justify-between">
            <span className="text-[12px] uppercase tracking-wider text-[var(--ink-pewter)]">
              Derived Pace
            </span>
            <span className="font-mono-telemetry text-[15px] text-[var(--gold-champagne)]">
              {formatPaceMmSs(previewRunPace)}
            </span>
          </div>

          <FormField label="Notes">
            {(props) => (
              <TextArea
                {...props}
                rows={2}
                value={runDraft.notes}
                onChange={(e) => setRunDraft({ ...runDraft, notes: e.target.value })}
              />
            )}
          </FormField>
        </form>
      </ResponsiveModal>

      {/* Weekly Workout Structure Editor Modal */}
      <ResponsiveModal
        isOpen={structureModalOpen}
        eyebrow="Fitness Cadence"
        title="Edit Weekly Workout Structure"
        onClose={() => setStructureModalOpen(false)}
        footer={
          <>
            <Button variant="ghost" onClick={() => setStructureModalOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" form="weekly-structure-form" variant="primary" isLoading={isSaving}>
              Save Weekly Structure
            </Button>
          </>
        }
      >
        <form
          id="weekly-structure-form"
          onSubmit={(e) => void handleSaveStructure(e)}
          className="space-y-3"
        >
          {formError && (
            <p role="alert" className="text-[13px] text-[#E3928B]">
              {formError}
            </p>
          )}
          {structureDraft.map((day, idx) => (
            <div
              key={day.dayOfWeek}
              className="rounded-[var(--radius-sm)] bg-[var(--surface-void)] border border-[var(--border-hairline)] p-3 space-y-2"
            >
              <FormField label={day.label} required>
                {(props) => (
                  <TextInput
                    {...props}
                    required
                    value={day.focus}
                    onChange={(e) => {
                      const next = [...structureDraft];
                      next[idx] = { ...day, focus: e.target.value };
                      setStructureDraft(next);
                    }}
                  />
                )}
              </FormField>
              <ToggleSwitch
                label={`${day.label} Running Focus`}
                checked={day.isRunFocus}
                onChange={(checked) => {
                  const next = [...structureDraft];
                  next[idx] = { ...day, isRunFocus: checked };
                  setStructureDraft(next);
                }}
              />
            </div>
          ))}
        </form>
      </ResponsiveModal>
    </div>
  );
}
