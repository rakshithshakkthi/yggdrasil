import React, { useCallback, useEffect, useState } from 'react';
import { selectSurfaceQuotation } from '@yggdrasil/domain';
import {
  formatHumanDateOnly,
  formatLocalDateOnly,
  type AppError
} from '@yggdrasil/shared';
import type {
  CodingProblemRecord,
  CodingSessionCategory,
  CodingSessionRecord,
  ProblemAttemptStatus,
  ProblemDifficulty,
  SessionProblemOutcome
} from '@yggdrasil/validation';
import { Badge, type BadgeTone } from '../components/Badge.js';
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
  TextInput
} from '../components/FormControls.js';
import { Clock, Edit3, ExternalLink, Link2, Plus, Trash2 } from '../components/Icons.js';
import { ResponsiveModal } from '../components/ResponsiveModal.js';
import { SkeletonHandoff } from '../components/SkeletonHandoff.js';
import { SurfaceCard } from '../components/SurfaceCard.js';
import { useDatabaseRuntime } from '../context/DatabaseContext.js';
import { useShellPreferences } from '../context/ShellPreferencesContext.js';

type DsaTab = 'problems' | 'sessions' | 'revisions';

const ATTEMPT_STATUS_LABELS: Record<ProblemAttemptStatus, string> = {
  not_attempted: 'Not Attempted',
  attempted: 'Attempted',
  solved_with_assistance: 'Solved with Assistance',
  independently_solved: 'Independently Solved',
  needs_revision: 'Needs Revision'
};

function attemptStatusTone(status: ProblemAttemptStatus): BadgeTone {
  switch (status) {
    case 'independently_solved':
      return 'verdigris';
    case 'solved_with_assistance':
      return 'amber';
    case 'needs_revision':
      return 'cinnabar';
    case 'attempted':
      return 'gold';
    case 'not_attempted':
      return 'neutral';
  }
}

function difficultyTone(diff: ProblemDifficulty): BadgeTone {
  switch (diff) {
    case 'hard':
      return 'cinnabar';
    case 'medium':
      return 'amber';
    case 'easy':
      return 'verdigris';
    case 'unrated':
      return 'neutral';
  }
}

interface ProblemDraft {
  readonly id: string | null;
  readonly name: string;
  readonly url: string;
  readonly platform: string;
  readonly topic: string;
  readonly difficulty: ProblemDifficulty;
  readonly attemptStatus: ProblemAttemptStatus;
  readonly attemptedDate: string;
  readonly solvedDate: string;
  readonly timeTakenMinutes: string;
  readonly attemptsCount: string;
  readonly approach: string;
  readonly timeComplexity: string;
  readonly spaceComplexity: string;
  readonly nextRevisionDate: string;
  readonly confidenceLevel: string;
  readonly notes: string;
}

function createEmptyProblemDraft(todayDate: string): ProblemDraft {
  return {
    id: null,
    name: '',
    url: '',
    platform: 'LeetCode',
    topic: '',
    difficulty: 'medium',
    attemptStatus: 'attempted',
    attemptedDate: todayDate,
    solvedDate: '',
    timeTakenMinutes: '',
    attemptsCount: '1',
    approach: '',
    timeComplexity: '',
    spaceComplexity: '',
    nextRevisionDate: '',
    confidenceLevel: '',
    notes: ''
  };
}

export function PlacementDsaModuleView(): React.JSX.Element {
  const { phase, runtime, revision } = useDatabaseRuntime();
  const { preferences } = useShellPreferences();
  const todayLocal = formatLocalDateOnly();

  const [tab, setTab] = useState<DsaTab>('problems');
  const [statusFilter, setStatusFilter] = useState<ProblemAttemptStatus | 'all'>('all');
  const [difficultyFilter, setDifficultyFilter] = useState<ProblemDifficulty | 'all'>('all');
  const [searchQuery, setSearchQuery] = useState<string>('');

  const [problems, setProblems] = useState<readonly CodingProblemRecord[]>([]);
  const [problemsCursor, setProblemsCursor] = useState<{
    readonly sortValue: string;
    readonly id: string;
  } | null>(null);

  const [sessions, setSessions] = useState<readonly CodingSessionRecord[]>([]);
  const [sessionsCursor, setSessionsCursor] = useState<{
    readonly sortValue: string;
    readonly id: string;
  } | null>(null);

  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [opError, setOpError] = useState<AppError | null>(null);

  // Problem Editor Modal
  const [problemModalOpen, setProblemModalOpen] = useState<boolean>(false);
  const [problemDraft, setProblemDraft] = useState<ProblemDraft>(() =>
    createEmptyProblemDraft(todayLocal)
  );

  // Session Editor Modal
  const [sessionModalOpen, setSessionModalOpen] = useState<boolean>(false);
  const [sessionDraft, setSessionDraft] = useState<{
    readonly id: string | null;
    readonly name: string;
    readonly sessionDate: string;
    readonly category: CodingSessionCategory;
    readonly durationMinutes: string;
    readonly notes: string;
  }>({
    id: null,
    name: '',
    sessionDate: todayLocal,
    category: 'dsa',
    durationMinutes: '60',
    notes: ''
  });

  // Many-to-Many Problem <-> Session Link Modal
  const [linkModalProblem, setLinkModalProblem] = useState<CodingProblemRecord | null>(null);
  const [linkedSessions, setLinkedSessions] = useState<readonly CodingSessionRecord[]>([]);
  const [selectedLinkSessionId, setSelectedLinkSessionId] = useState<string>('');
  const [selectedLinkOutcome, setSelectedLinkOutcome] =
    useState<SessionProblemOutcome>('attempted');

  const [formError, setFormError] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState<boolean>(false);

  const loadDsaData = useCallback(async () => {
    if (!runtime) {
      setIsLoading(false);
      return;
    }
    setIsLoading(true);
    const [probRes, sessRes] = await Promise.all([
      runtime.placementDsa.listCodingProblemsPage({
        ...(tab === 'revisions' ? { revisionDueByDate: todayLocal } : {}),
        ...(statusFilter !== 'all' ? { attemptStatus: statusFilter } : {}),
        ...(difficultyFilter !== 'all' ? { difficulty: difficultyFilter } : {}),
        ...(searchQuery.trim() ? { searchQuery: searchQuery.trim() } : {}),
        limit: 25
      }),
      runtime.placementDsa.listCodingSessionsPage({
        ...(tab === 'sessions' && searchQuery.trim()
          ? { searchQuery: searchQuery.trim() }
          : {}),
        limit: 25
      })
    ]);
    setIsLoading(false);

    if (!probRes.ok) {
      setOpError(probRes.error);
      return;
    }
    if (!sessRes.ok) {
      setOpError(sessRes.error);
      return;
    }

    setProblems(probRes.value.items);
    setProblemsCursor(probRes.value.nextCursor);
    setSessions(sessRes.value.items);
    setSessionsCursor(sessRes.value.nextCursor);
  }, [runtime, tab, todayLocal, statusFilter, difficultyFilter, searchQuery]);

  useEffect(() => {
    void loadDsaData();
  }, [loadDsaData, revision]);

  const openNewProblem = (): void => {
    setProblemDraft(createEmptyProblemDraft(todayLocal));
    setFormError(null);
    setProblemModalOpen(true);
  };

  const openEditProblem = (p: CodingProblemRecord): void => {
    setProblemDraft({
      id: p.id,
      name: p.name,
      url: p.url,
      platform: p.platform,
      topic: p.topic,
      difficulty: p.difficulty,
      attemptStatus: p.attemptStatus,
      attemptedDate: p.attemptedDate ?? '',
      solvedDate: p.solvedDate ?? '',
      timeTakenMinutes: p.timeTakenMinutes === null ? '' : String(p.timeTakenMinutes),
      attemptsCount: String(p.attemptsCount),
      approach: p.approach,
      timeComplexity: p.timeComplexity,
      spaceComplexity: p.spaceComplexity,
      nextRevisionDate: p.nextRevisionDate ?? '',
      confidenceLevel: p.confidenceLevel === null ? '' : String(p.confidenceLevel),
      notes: p.notes
    });
    setFormError(null);
    setProblemModalOpen(true);
  };

  const handleSaveProblem = async (event: React.FormEvent): Promise<void> => {
    event.preventDefault();
    if (!runtime) return;

    const timeTaken =
      problemDraft.timeTakenMinutes.trim() === ''
        ? null
        : Number(problemDraft.timeTakenMinutes);
    const attempts =
      problemDraft.attemptsCount.trim() === '' ? 0 : Number(problemDraft.attemptsCount);
    const confidence =
      problemDraft.confidenceLevel.trim() === ''
        ? null
        : Number(problemDraft.confidenceLevel);

    if (
      (timeTaken !== null && Number.isNaN(timeTaken)) ||
      Number.isNaN(attempts) ||
      (confidence !== null && Number.isNaN(confidence))
    ) {
      setFormError('Numeric fields (time taken, attempts, confidence) must contain valid numbers.');
      return;
    }

    setIsSaving(true);
    setFormError(null);

    const payload = {
      name: problemDraft.name,
      url: problemDraft.url,
      platform: problemDraft.platform,
      topic: problemDraft.topic,
      difficulty: problemDraft.difficulty,
      attemptStatus: problemDraft.attemptStatus,
      attemptedDate: problemDraft.attemptedDate.trim() || null,
      solvedDate: problemDraft.solvedDate.trim() || null,
      timeTakenMinutes: timeTaken,
      attemptsCount: attempts,
      approach: problemDraft.approach,
      timeComplexity: problemDraft.timeComplexity,
      spaceComplexity: problemDraft.spaceComplexity,
      nextRevisionDate: problemDraft.nextRevisionDate.trim() || null,
      confidenceLevel: confidence,
      notes: problemDraft.notes
    };

    const res = problemDraft.id
      ? await runtime.placementDsa.updateCodingProblem(problemDraft.id, payload)
      : await runtime.placementDsa.createCodingProblem(payload);

    setIsSaving(false);
    if (!res.ok) {
      setFormError(res.error.userMessage);
      return;
    }
    setProblemModalOpen(false);
  };

  const openNewSession = (): void => {
    setSessionDraft({
      id: null,
      name: '',
      sessionDate: todayLocal,
      category: 'dsa',
      durationMinutes: '60',
      notes: ''
    });
    setFormError(null);
    setSessionModalOpen(true);
  };

  const openEditSession = (s: CodingSessionRecord): void => {
    setSessionDraft({
      id: s.id,
      name: s.name,
      sessionDate: s.sessionDate,
      category: s.category,
      durationMinutes: String(s.durationMinutes),
      notes: s.notes
    });
    setFormError(null);
    setSessionModalOpen(true);
  };

  const handleSaveSession = async (event: React.FormEvent): Promise<void> => {
    event.preventDefault();
    if (!runtime) return;
    const duration = Number(sessionDraft.durationMinutes);
    if (Number.isNaN(duration)) {
      setFormError('Duration must be a valid integer number of minutes.');
      return;
    }
    setIsSaving(true);
    setFormError(null);
    const payload = {
      name: sessionDraft.name,
      sessionDate: sessionDraft.sessionDate,
      category: sessionDraft.category,
      durationMinutes: duration,
      notes: sessionDraft.notes
    };
    const res = sessionDraft.id
      ? await runtime.placementDsa.updateCodingSession(sessionDraft.id, payload)
      : await runtime.placementDsa.createCodingSession(payload);
    setIsSaving(false);
    if (!res.ok) {
      setFormError(res.error.userMessage);
      return;
    }
    setSessionModalOpen(false);
  };

  const openLinkModal = async (problem: CodingProblemRecord): Promise<void> => {
    if (!runtime) return;
    setLinkModalProblem(problem);
    setSelectedLinkSessionId(sessions[0]?.id ?? '');
    setSelectedLinkOutcome('attempted');
    const res = await runtime.placementDsa.listSessionsForProblem(problem.id);
    if (res.ok) {
      setLinkedSessions(res.value);
    }
  };

  const handleAttachSession = async (): Promise<void> => {
    if (!runtime || !linkModalProblem || !selectedLinkSessionId) return;
    const res = await runtime.placementDsa.linkProblemToSession({
      sessionId: selectedLinkSessionId,
      problemId: linkModalProblem.id,
      sessionOutcome: selectedLinkOutcome
    });
    if (!res.ok) {
      setOpError(res.error);
      return;
    }
    const refreshed = await runtime.placementDsa.listSessionsForProblem(linkModalProblem.id);
    if (refreshed.ok) {
      setLinkedSessions(refreshed.value);
    }
  };

  const handleDetachSession = async (sessionId: string): Promise<void> => {
    if (!runtime || !linkModalProblem) return;
    const res = await runtime.placementDsa.unlinkProblemFromSession(
      sessionId,
      linkModalProblem.id
    );
    if (!res.ok) {
      setOpError(res.error);
      return;
    }
    const refreshed = await runtime.placementDsa.listSessionsForProblem(linkModalProblem.id);
    if (refreshed.ok) {
      setLinkedSessions(refreshed.value);
    }
  };

  if (phase !== 'ready' || !runtime) {
    return (
      <SkeletonHandoff isLoading={phase === 'initializing'} rows={4}>
        <EmptyState
          eyebrow="Placement & DSA"
          title="Local SQLite connection is not active"
          description="Initialize the local SQLite database to manage coding problems and practice sessions."
        />
      </SkeletonHandoff>
    );
  }

  const quote = selectSurfaceQuotation('empty_state', 'dsa', preferences.quotationsEnabled);

  return (
    <div className="space-y-5">
      {opError && (
        <ErrorBanner
          error={opError}
          onRetry={() => {
            setOpError(null);
            void loadDsaData();
          }}
          onDismiss={() => setOpError(null)}
        />
      )}

      {/* Primary Section Tabs & Actions */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <SegmentedControl<DsaTab>
          ariaLabel="Placement and DSA sections"
          value={tab}
          options={[
            { value: 'problems', label: 'Problems' },
            { value: 'sessions', label: 'Coding Sessions' },
            { value: 'revisions', label: 'Revision Queue' }
          ]}
          onChange={setTab}
        />

        <div className="flex flex-wrap items-center gap-2">
          <ExpandableSearch
            value={searchQuery}
            placeholder={tab === 'sessions' ? 'Search sessions...' : 'Search problems or topics...'}
            ariaLabel="Search placement and DSA records"
            onChange={setSearchQuery}
          />
          <Button size="sm" variant="secondary" leftIcon={<Plus size={14} />} onClick={openNewSession}>
            Log Session
          </Button>
          <Button size="sm" variant="primary" leftIcon={<Plus size={14} />} onClick={openNewProblem}>
            Log Problem
          </Button>
        </div>
      </div>

      {/* Problem Mastery & Difficulty Filters */}
      {tab !== 'sessions' && (
        <div className="flex flex-wrap items-center gap-2.5">
          <SelectInput
            aria-label="Filter by mastery status"
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as ProblemAttemptStatus | 'all')}
            className="w-auto min-w-[196px] !min-h-[38px] !py-1.5 !text-[13px]"
          >
            <option value="all">All Mastery States</option>
            <option value="not_attempted">Not Attempted</option>
            <option value="attempted">Attempted</option>
            <option value="solved_with_assistance">Solved with Assistance</option>
            <option value="independently_solved">Independently Solved</option>
            <option value="needs_revision">Needs Revision</option>
          </SelectInput>

          <SelectInput
            aria-label="Filter by problem difficulty"
            value={difficultyFilter}
            onChange={(e) => setDifficultyFilter(e.target.value as ProblemDifficulty | 'all')}
            className="w-auto min-w-[152px] !min-h-[38px] !py-1.5 !text-[13px]"
          >
            <option value="all">All Difficulties</option>
            <option value="easy">Easy</option>
            <option value="medium">Medium</option>
            <option value="hard">Hard</option>
            <option value="unrated">Unrated</option>
          </SelectInput>
        </div>
      )}

      {/* Content */}
      <SkeletonHandoff isLoading={isLoading} rows={4}>
        {tab === 'sessions' ? (
          sessions.length === 0 ? (
            <EmptyState
              eyebrow="Coding Sessions"
              title="No coding sessions recorded yet"
              description="Log focused DSA blocks, contests, mock interviews, or system design sessions and link the specific problems you worked on."
              quotation={quote}
              action={
                <Button variant="primary" leftIcon={<Plus size={16} />} onClick={openNewSession}>
                  Log First Coding Session
                </Button>
              }
            />
          ) : (
            <div className="space-y-3">
              {sessions.map((sess) => (
                <SurfaceCard key={sess.id} variant="graphite" className="!p-4">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="text-[16px] font-semibold text-[var(--ink-ivory)]">
                          {sess.name}
                        </h3>
                        <Badge tone="gold">{sess.category.replace(/_/g, ' ')}</Badge>
                        <Badge tone="neutral" mono>
                          {sess.durationMinutes} min
                        </Badge>
                      </div>
                      <p className="mt-1 font-mono-telemetry text-[11.5px] text-[var(--ink-pewter)]">
                        {formatHumanDateOnly(sess.sessionDate)}
                      </p>
                      {sess.notes && (
                        <p className="mt-2 text-[13.5px] text-[var(--ink-parchment)] whitespace-pre-line">
                          {sess.notes}
                        </p>
                      )}
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        aria-label={`Edit session ${sess.name}`}
                        onClick={() => openEditSession(sess)}
                        className="min-w-[38px] min-h-[38px] inline-flex items-center justify-center rounded-[var(--radius-sm)] text-[var(--ink-parchment)] hover:text-[var(--ink-ivory)] cursor-pointer"
                      >
                        <Edit3 size={15} />
                      </button>
                      <button
                        type="button"
                        aria-label={`Delete session ${sess.name}`}
                        onClick={() => void runtime.placementDsa.softDeleteCodingSession(sess.id)}
                        className="min-w-[38px] min-h-[38px] inline-flex items-center justify-center rounded-[var(--radius-sm)] text-[var(--ink-pewter)] hover:text-[#E3928B] cursor-pointer"
                      >
                        <Trash2 size={15} />
                      </button>
                    </div>
                  </div>
                </SurfaceCard>
              ))}
              <InfiniteScrollSentinel
                hasMore={sessionsCursor !== null}
                isLoading={false}
                onLoadMore={() => {
                  if (!sessionsCursor) return;
                  void runtime.placementDsa
                    .listCodingSessionsPage({ cursor: sessionsCursor, limit: 25 })
                    .then((more) => {
                      if (more.ok) {
                        setSessions((prev) => {
                          const seen = new Set(prev.map((s) => s.id));
                          return [...prev, ...more.value.items.filter((s) => !seen.has(s.id))];
                        });
                        setSessionsCursor(more.value.nextCursor);
                      }
                    });
                }}
                loadMoreLabel="Load Older Sessions"
                endLabel="End of coding session archive."
              />
            </div>
          )
        ) : problems.length === 0 ? (
          <EmptyState
            eyebrow={tab === 'revisions' ? 'Revision Queue' : 'Problem Vault'}
            title={
              tab === 'revisions'
                ? 'No problems are currently due for revision'
                : 'No coding problems logged yet'
            }
            description="Enter only problems you actually attempt, paste your own URLs (stored locally for offline viewing; external pages require internet to open), and distinguish assisted solutions from independent mastery."
            quotation={quote}
            action={
              <Button variant="primary" leftIcon={<Plus size={16} />} onClick={openNewProblem}>
                Log First Problem
              </Button>
            }
          />
        ) : (
          <div className="space-y-3">
            {problems.map((prob) => (
              <SurfaceCard key={prob.id} variant="graphite" className="!p-4">
                <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                  <div className="min-w-0 flex-1 space-y-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="text-[16px] font-semibold text-[var(--ink-ivory)] break-words">
                        {prob.name}
                      </h3>
                      <Badge tone={attemptStatusTone(prob.attemptStatus)}>
                        {ATTEMPT_STATUS_LABELS[prob.attemptStatus]}
                      </Badge>
                      <Badge tone={difficultyTone(prob.difficulty)}>{prob.difficulty}</Badge>
                      {prob.platform && <Badge tone="neutral">{prob.platform}</Badge>}
                      {prob.topic && <Badge tone="gold">{prob.topic}</Badge>}
                    </div>

                    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 font-mono-telemetry text-[11.5px] text-[var(--ink-parchment)]">
                      {prob.timeComplexity && <span>Time: {prob.timeComplexity}</span>}
                      {prob.spaceComplexity && <span>Space: {prob.spaceComplexity}</span>}
                      {prob.timeTakenMinutes !== null && (
                        <span className="inline-flex items-center gap-1">
                          <Clock size={12} /> {prob.timeTakenMinutes}m
                        </span>
                      )}
                      <span>Attempts: {prob.attemptsCount}</span>
                      {prob.confidenceLevel !== null && (
                        <span>Confidence: {prob.confidenceLevel}/5</span>
                      )}
                      {prob.nextRevisionDate && (
                        <span className="text-[#DFA868]">
                          Revise: {formatHumanDateOnly(prob.nextRevisionDate)}
                        </span>
                      )}
                    </div>

                    {prob.url && (
                      <div className="flex flex-wrap items-center gap-2 text-[12px]">
                        <span className="font-mono-telemetry text-[var(--ink-pewter)] break-all">
                          {prob.url}
                        </span>
                        <a
                          href={prob.url}
                          target="_blank"
                          rel="noopener noreferrer"
                          title="External website requires internet connectivity"
                          className="inline-flex items-center gap-1 text-[var(--gold-champagne)] hover:underline shrink-0"
                        >
                          Open External (Online Only) <ExternalLink size={12} />
                        </a>
                      </div>
                    )}

                    {(prob.approach || prob.notes) && (
                      <div className="pt-1 space-y-1 text-[13px] text-[var(--ink-parchment)]">
                        {prob.approach && (
                          <p className="whitespace-pre-line">
                            <strong className="text-[var(--ink-ivory)] font-medium">
                              Approach:{' '}
                            </strong>
                            {prob.approach}
                          </p>
                        )}
                        {prob.notes && <p className="whitespace-pre-line">{prob.notes}</p>}
                      </div>
                    )}
                  </div>

                  <div className="flex items-center gap-1 shrink-0">
                    <Button
                      size="sm"
                      variant="ghost"
                      leftIcon={<Link2 size={14} />}
                      onClick={() => void openLinkModal(prob)}
                    >
                      Sessions
                    </Button>
                    <button
                      type="button"
                      aria-label={`Edit problem ${prob.name}`}
                      onClick={() => openEditProblem(prob)}
                      className="min-w-[38px] min-h-[38px] inline-flex items-center justify-center rounded-[var(--radius-sm)] text-[var(--ink-parchment)] hover:text-[var(--ink-ivory)] cursor-pointer"
                    >
                      <Edit3 size={15} />
                    </button>
                    <button
                      type="button"
                      aria-label={`Delete problem ${prob.name}`}
                      onClick={() => void runtime.placementDsa.softDeleteCodingProblem(prob.id)}
                      className="min-w-[38px] min-h-[38px] inline-flex items-center justify-center rounded-[var(--radius-sm)] text-[var(--ink-pewter)] hover:text-[#E3928B] cursor-pointer"
                    >
                      <Trash2 size={15} />
                    </button>
                  </div>
                </div>
              </SurfaceCard>
            ))}

            <InfiniteScrollSentinel
              hasMore={problemsCursor !== null}
              isLoading={false}
              onLoadMore={() => {
                if (!problemsCursor) return;
                void runtime.placementDsa
                  .listCodingProblemsPage({ cursor: problemsCursor, limit: 25 })
                  .then((more) => {
                    if (more.ok) {
                      setProblems((prev) => {
                        const seen = new Set(prev.map((p) => p.id));
                        return [...prev, ...more.value.items.filter((p) => !seen.has(p.id))];
                      });
                      setProblemsCursor(more.value.nextCursor);
                    }
                  });
              }}
              loadMoreLabel="Load Older Problems"
              endLabel="End of problem archive."
            />
          </div>
        )}
      </SkeletonHandoff>

      {/* Coding Problem Create / Edit Modal */}
      <ResponsiveModal
        isOpen={problemModalOpen}
        eyebrow="Placement & DSA"
        title={problemDraft.id ? 'Edit Coding Problem' : 'Log Coding Problem'}
        onClose={() => setProblemModalOpen(false)}
        footer={
          <>
            <Button variant="ghost" onClick={() => setProblemModalOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" form="dsa-problem-form" variant="primary" isLoading={isSaving}>
              Save Problem
            </Button>
          </>
        }
      >
        <form id="dsa-problem-form" onSubmit={(e) => void handleSaveProblem(e)} className="space-y-4">
          {formError && (
            <p role="alert" className="text-[13px] text-[#E3928B]">
              {formError}
            </p>
          )}
          <FormField label="Problem Name" required>
            {(props) => (
              <TextInput
                {...props}
                required
                autoFocus
                value={problemDraft.name}
                onChange={(e) => setProblemDraft({ ...problemDraft, name: e.target.value })}
                placeholder="e.g., Alien Dictionary"
              />
            )}
          </FormField>

          <FormField
            label="Problem URL"
            hint="Stored locally for offline reference; opening external websites requires internet."
          >
            {(props) => (
              <TextInput
                {...props}
                type="url"
                value={problemDraft.url}
                onChange={(e) => setProblemDraft({ ...problemDraft, url: e.target.value })}
                placeholder="https://leetcode.com/problems/..."
              />
            )}
          </FormField>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <FormField label="Platform">
              {(props) => (
                <TextInput
                  {...props}
                  value={problemDraft.platform}
                  onChange={(e) =>
                    setProblemDraft({ ...problemDraft, platform: e.target.value })
                  }
                  placeholder="LeetCode, Codeforces, CSES..."
                />
              )}
            </FormField>
            <FormField label="Topic">
              {(props) => (
                <TextInput
                  {...props}
                  value={problemDraft.topic}
                  onChange={(e) => setProblemDraft({ ...problemDraft, topic: e.target.value })}
                  placeholder="Graphs, Dynamic Programming..."
                />
              )}
            </FormField>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <FormField label="Attempt & Mastery Status">
              {(props) => (
                <SelectInput
                  {...props}
                  value={problemDraft.attemptStatus}
                  onChange={(e) =>
                    setProblemDraft({
                      ...problemDraft,
                      attemptStatus: e.target.value as ProblemAttemptStatus
                    })
                  }
                >
                  <option value="not_attempted">Not Attempted</option>
                  <option value="attempted">Attempted</option>
                  <option value="solved_with_assistance">Solved with Assistance</option>
                  <option value="independently_solved">Independently Solved</option>
                  <option value="needs_revision">Needs Revision</option>
                </SelectInput>
              )}
            </FormField>

            <FormField label="Difficulty">
              {(props) => (
                <SelectInput
                  {...props}
                  value={problemDraft.difficulty}
                  onChange={(e) =>
                    setProblemDraft({
                      ...problemDraft,
                      difficulty: e.target.value as ProblemDifficulty
                    })
                  }
                >
                  <option value="easy">Easy</option>
                  <option value="medium">Medium</option>
                  <option value="hard">Hard</option>
                  <option value="unrated">Unrated</option>
                </SelectInput>
              )}
            </FormField>
          </div>

          <details
            open={Boolean(
              problemDraft.id &&
                (problemDraft.timeComplexity ||
                  problemDraft.spaceComplexity ||
                  problemDraft.approach ||
                  problemDraft.nextRevisionDate ||
                  problemDraft.notes)
            )}
            className="rounded-[var(--radius-sm)] border border-[var(--border-hairline)] bg-[rgba(10,10,11,0.45)] p-3.5"
          >
            <summary className="cursor-pointer select-none text-[12px] font-medium uppercase tracking-[0.10em] text-[var(--gold-champagne)]">
              More details (Complexity, Revision &amp; Notes)
            </summary>
            <div className="mt-4 space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <FormField label="Time Taken (min)">
                  {(props) => (
                    <TextInput
                      {...props}
                      type="number"
                      min="0"
                      max="1440"
                      value={problemDraft.timeTakenMinutes}
                      onChange={(e) =>
                        setProblemDraft({ ...problemDraft, timeTakenMinutes: e.target.value })
                      }
                    />
                  )}
                </FormField>
                <FormField label="Attempts">
                  {(props) => (
                    <TextInput
                      {...props}
                      type="number"
                      min="0"
                      value={problemDraft.attemptsCount}
                      onChange={(e) =>
                        setProblemDraft({ ...problemDraft, attemptsCount: e.target.value })
                      }
                    />
                  )}
                </FormField>
                <FormField label="Confidence (1–5)">
                  {(props) => (
                    <SelectInput
                      {...props}
                      value={problemDraft.confidenceLevel}
                      onChange={(e) =>
                        setProblemDraft({ ...problemDraft, confidenceLevel: e.target.value })
                      }
                    >
                      <option value="">Unrated</option>
                      <option value="1">1 — Low</option>
                      <option value="2">2 — Developing</option>
                      <option value="3">3 — Moderate</option>
                      <option value="4">4 — Strong</option>
                      <option value="5">5 — High</option>
                    </SelectInput>
                  )}
                </FormField>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <FormField label="Time Complexity">
                  {(props) => (
                    <TextInput
                      {...props}
                      value={problemDraft.timeComplexity}
                      onChange={(e) =>
                        setProblemDraft({ ...problemDraft, timeComplexity: e.target.value })
                      }
                      placeholder="O(V + E)"
                    />
                  )}
                </FormField>
                <FormField label="Space Complexity">
                  {(props) => (
                    <TextInput
                      {...props}
                      value={problemDraft.spaceComplexity}
                      onChange={(e) =>
                        setProblemDraft({ ...problemDraft, spaceComplexity: e.target.value })
                      }
                      placeholder="O(V)"
                    />
                  )}
                </FormField>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <FormField label="Attempted Date">
                  {(props) => (
                    <TextInput
                      {...props}
                      type="date"
                      value={problemDraft.attemptedDate}
                      onChange={(e) =>
                        setProblemDraft({ ...problemDraft, attemptedDate: e.target.value })
                      }
                    />
                  )}
                </FormField>
                <FormField label="Solved Date">
                  {(props) => (
                    <TextInput
                      {...props}
                      type="date"
                      value={problemDraft.solvedDate}
                      onChange={(e) =>
                        setProblemDraft({ ...problemDraft, solvedDate: e.target.value })
                      }
                    />
                  )}
                </FormField>
                <FormField label="Next Revision Date">
                  {(props) => (
                    <TextInput
                      {...props}
                      type="date"
                      value={problemDraft.nextRevisionDate}
                      onChange={(e) =>
                        setProblemDraft({ ...problemDraft, nextRevisionDate: e.target.value })
                      }
                    />
                  )}
                </FormField>
              </div>

              <FormField label="Approach">
                {(props) => (
                  <TextArea
                    {...props}
                    rows={2}
                    value={problemDraft.approach}
                    onChange={(e) => setProblemDraft({ ...problemDraft, approach: e.target.value })}
                    placeholder="Key invariant, data structure choice, edge cases..."
                  />
                )}
              </FormField>

              <FormField label="Notes">
                {(props) => (
                  <TextArea
                    {...props}
                    rows={2}
                    value={problemDraft.notes}
                    onChange={(e) => setProblemDraft({ ...problemDraft, notes: e.target.value })}
                  />
                )}
              </FormField>
            </div>
          </details>
        </form>
      </ResponsiveModal>

      {/* Coding Session Modal */}
      <ResponsiveModal
        isOpen={sessionModalOpen}
        eyebrow="Placement & DSA"
        title={sessionDraft.id ? 'Edit Coding Session' : 'Log Coding Session'}
        onClose={() => setSessionModalOpen(false)}
        footer={
          <>
            <Button variant="ghost" onClick={() => setSessionModalOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" form="dsa-session-form" variant="primary" isLoading={isSaving}>
              Save Session
            </Button>
          </>
        }
      >
        <form id="dsa-session-form" onSubmit={(e) => void handleSaveSession(e)} className="space-y-4">
          {formError && (
            <p role="alert" className="text-[13px] text-[#E3928B]">
              {formError}
            </p>
          )}
          <FormField label="Session Name" required>
            {(props) => (
              <TextInput
                {...props}
                required
                autoFocus
                value={sessionDraft.name}
                onChange={(e) => setSessionDraft({ ...sessionDraft, name: e.target.value })}
                placeholder="e.g., Sunday Graph & Shortest-Path Sprint"
              />
            )}
          </FormField>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <FormField label="Date" required>
              {(props) => (
                <TextInput
                  {...props}
                  required
                  type="date"
                  value={sessionDraft.sessionDate}
                  onChange={(e) =>
                    setSessionDraft({ ...sessionDraft, sessionDate: e.target.value })
                  }
                />
              )}
            </FormField>
            <FormField label="Category">
              {(props) => (
                <SelectInput
                  {...props}
                  value={sessionDraft.category}
                  onChange={(e) =>
                    setSessionDraft({
                      ...sessionDraft,
                      category: e.target.value as CodingSessionCategory
                    })
                  }
                >
                  <option value="dsa">DSA Practice</option>
                  <option value="mock_interview">Mock Interview</option>
                  <option value="contest">Contest</option>
                  <option value="system_design">System Design</option>
                  <option value="cs_fundamentals">CS Fundamentals</option>
                  <option value="project">Project</option>
                  <option value="other">Other</option>
                </SelectInput>
              )}
            </FormField>
            <FormField label="Duration (min)" required>
              {(props) => (
                <TextInput
                  {...props}
                  required
                  type="number"
                  min="1"
                  max="1440"
                  value={sessionDraft.durationMinutes}
                  onChange={(e) =>
                    setSessionDraft({ ...sessionDraft, durationMinutes: e.target.value })
                  }
                />
              )}
            </FormField>
          </div>
          <FormField label="Notes">
            {(props) => (
              <TextArea
                {...props}
                value={sessionDraft.notes}
                onChange={(e) => setSessionDraft({ ...sessionDraft, notes: e.target.value })}
              />
            )}
          </FormField>
        </form>
      </ResponsiveModal>

      {/* Many-to-Many Problem <-> Session Link Modal */}
      <ResponsiveModal
        isOpen={linkModalProblem !== null}
        eyebrow="Many-to-Many Session Association"
        title={linkModalProblem ? `Sessions for "${linkModalProblem.name}"` : 'Link Sessions'}
        onClose={() => setLinkModalProblem(null)}
        footer={
          <Button variant="primary" onClick={() => setLinkModalProblem(null)}>
            Done
          </Button>
        }
      >
        <div className="space-y-4">
          {sessions.length === 0 ? (
            <p className="text-[13.5px] text-[var(--ink-parchment)]">
              Create at least one coding session first to associate problems with sessions.
            </p>
          ) : (
            <div className="space-y-3 rounded-[var(--radius-sm)] bg-[var(--surface-void)] border border-[var(--border-hairline)] p-3.5">
              <FormField label="Attach Coding Session">
                {(props) => (
                  <SelectInput
                    {...props}
                    value={selectedLinkSessionId}
                    onChange={(e) => setSelectedLinkSessionId(e.target.value)}
                  >
                    {sessions.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.sessionDate} &middot; {s.name}
                      </option>
                    ))}
                  </SelectInput>
                )}
              </FormField>
              <div className="flex flex-wrap items-end justify-between gap-2.5">
                <FormField label="Session Outcome" className="flex-1 min-w-[180px]">
                  {(props) => (
                    <SelectInput
                      {...props}
                      value={selectedLinkOutcome}
                      onChange={(e) =>
                        setSelectedLinkOutcome(e.target.value as SessionProblemOutcome)
                      }
                    >
                      <option value="attempted">Attempted</option>
                      <option value="solved_with_assistance">Solved with Assistance</option>
                      <option value="independently_solved">Independently Solved</option>
                      <option value="revised">Revised</option>
                    </SelectInput>
                  )}
                </FormField>
                <Button variant="secondary" onClick={() => void handleAttachSession()}>
                  Attach Session
                </Button>
              </div>
            </div>
          )}

          <div className="space-y-2">
            <p className="text-[11px] font-semibold uppercase tracking-[0.10em] text-[var(--ink-pewter)]">
              Linked Sessions ({linkedSessions.length})
            </p>
            {linkedSessions.length === 0 ? (
              <p className="text-[13px] text-[var(--ink-pewter)]">
                Not linked to any coding session yet.
              </p>
            ) : (
              linkedSessions.map((sess) => (
                <div
                  key={sess.id}
                  className="flex items-center justify-between gap-2 rounded-[var(--radius-sm)] bg-[var(--surface-graphite)] border border-[var(--border-hairline)] px-3 py-2"
                >
                  <div className="min-w-0">
                    <p className="text-[13.5px] font-medium text-[var(--ink-ivory)] truncate">
                      {sess.name}
                    </p>
                    <p className="font-mono-telemetry text-[11px] text-[var(--ink-pewter)]">
                      {formatHumanDateOnly(sess.sessionDate)} &middot; {sess.durationMinutes} min
                    </p>
                  </div>
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => void handleDetachSession(sess.id)}
                  >
                    Unlink
                  </Button>
                </div>
              ))
            )}
          </div>
        </div>
      </ResponsiveModal>
    </div>
  );
}
