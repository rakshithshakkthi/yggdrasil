import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { selectSurfaceQuotation } from '@yggdrasil/domain';
import {
  diffCalendarDays,
  formatHumanDateOnly,
  formatLocalDateOnly,
  type AppError
} from '@yggdrasil/shared';
import type {
  AcademicTaskRecord,
  AcademicTaskType,
  SemesterRecord,
  SubjectRecord,
  TaskPriority,
  WorkItemStatus
} from '@yggdrasil/validation';
import { Badge, type BadgeTone } from '../components/Badge.js';
import { Button } from '../components/Button.js';
import { EmptyState } from '../components/EmptyState.js';
import { ErrorBanner } from '../components/ErrorBoundary.js';
import { ExpandableSearch } from '../components/ExpandableSearch.js';
import {
  FormField,
  SegmentedControl,
  SelectInput,
  TextArea,
  TextInput,
  ToggleSwitch
} from '../components/FormControls.js';
import { HoldToConfirmButton } from '../components/HoldToConfirmButton.js';
import { Calendar, Check, Edit3, Plus, Trash2 } from '../components/Icons.js';
import { ResponsiveModal } from '../components/ResponsiveModal.js';
import { SkeletonHandoff } from '../components/SkeletonHandoff.js';
import { SurfaceCard } from '../components/SurfaceCard.js';
import { useDatabaseRuntime } from '../context/DatabaseContext.js';
import { useShellPreferences } from '../context/ShellPreferencesContext.js';

type AcademicsTab = 'tasks' | 'subjects' | 'semesters' | 'archived';

function priorityTone(p: TaskPriority): BadgeTone {
  switch (p) {
    case 'critical':
      return 'cinnabar';
    case 'high':
      return 'amber';
    case 'medium':
      return 'gold';
    case 'low':
      return 'neutral';
  }
}

export function AcademicsModuleView(): React.JSX.Element {
  const { phase, runtime, revision } = useDatabaseRuntime();
  const { preferences } = useShellPreferences();
  const todayLocal = formatLocalDateOnly();

  const [tab, setTab] = useState<AcademicsTab>('tasks');
  const [selectedSemesterId, setSelectedSemesterId] = useState<string>('all');
  const [selectedSubjectId, setSelectedSubjectId] = useState<string>('all');
  const [statusFilter, setStatusFilter] = useState<WorkItemStatus | 'all'>('all');
  const [searchQuery, setSearchQuery] = useState<string>('');

  const [semesters, setSemesters] = useState<readonly SemesterRecord[]>([]);
  const [subjects, setSubjects] = useState<readonly SubjectRecord[]>([]);
  const [tasks, setTasks] = useState<readonly AcademicTaskRecord[]>([]);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [opError, setOpError] = useState<AppError | null>(null);

  // Semester Modal State
  const [semModalOpen, setSemModalOpen] = useState<boolean>(false);
  const [semDraft, setSemDraft] = useState<{
    readonly id: string | null;
    readonly name: string;
    readonly startDate: string;
    readonly endDate: string;
    readonly isActive: boolean;
    readonly isArchived: boolean;
    readonly notes: string;
  }>({
    id: null,
    name: '',
    startDate: '',
    endDate: '',
    isActive: true,
    isArchived: false,
    notes: ''
  });

  // Subject Modal State
  const [subjModalOpen, setSubjModalOpen] = useState<boolean>(false);
  const [subjDraft, setSubjDraft] = useState<{
    readonly id: string | null;
    readonly semesterId: string;
    readonly name: string;
    readonly courseCode: string;
    readonly credits: string;
    readonly notes: string;
  }>({
    id: null,
    semesterId: '',
    name: '',
    courseCode: '',
    credits: '4',
    notes: ''
  });

  // Academic Task Modal State
  const [taskModalOpen, setTaskModalOpen] = useState<boolean>(false);
  const [taskDraft, setTaskDraft] = useState<{
    readonly id: string | null;
    readonly subjectId: string;
    readonly name: string;
    readonly taskType: AcademicTaskType;
    readonly status: WorkItemStatus;
    readonly priority: TaskPriority;
    readonly deadlineDate: string;
    readonly notes: string;
  }>({
    id: null,
    subjectId: '',
    name: '',
    taskType: 'assignment',
    status: 'todo',
    priority: 'medium',
    deadlineDate: '',
    notes: ''
  });

  const [formError, setFormError] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState<boolean>(false);

  const loadData = useCallback(async () => {
    if (!runtime) {
      setIsLoading(false);
      return;
    }
    setIsLoading(true);
    const [semRes, subjRes, taskRes] = await Promise.all([
      runtime.academics.listSemesters({ includeArchived: true }),
      runtime.academics.listSubjects(
        selectedSemesterId !== 'all' ? selectedSemesterId : undefined
      ),
      runtime.academics.listAcademicTasks({
        ...(selectedSemesterId !== 'all' ? { semesterId: selectedSemesterId } : {}),
        ...(selectedSubjectId !== 'all' ? { subjectId: selectedSubjectId } : {}),
        ...(statusFilter !== 'all' ? { status: statusFilter } : {}),
        ...(searchQuery.trim() ? { searchQuery: searchQuery.trim() } : {})
      })
    ]);
    setIsLoading(false);

    if (!semRes.ok) {
      setOpError(semRes.error);
      return;
    }
    if (!subjRes.ok) {
      setOpError(subjRes.error);
      return;
    }
    if (!taskRes.ok) {
      setOpError(taskRes.error);
      return;
    }

    setSemesters(semRes.value);
    setSubjects(subjRes.value);
    setTasks(taskRes.value);
  }, [runtime, selectedSemesterId, selectedSubjectId, statusFilter, searchQuery]);

  useEffect(() => {
    void loadData();
  }, [loadData, revision]);

  const activeSemesters = useMemo(
    () => semesters.filter((s) => !s.isArchived),
    [semesters]
  );
  const archivedSemesters = useMemo(
    () => semesters.filter((s) => s.isArchived),
    [semesters]
  );
  const semesterById = useMemo(
    () => new Map(semesters.map((s) => [s.id, s])),
    [semesters]
  );
  const subjectById = useMemo(
    () => new Map(subjects.map((s) => [s.id, s])),
    [subjects]
  );

  // Open Semester Modal
  const openNewSemester = (): void => {
    setSemDraft({
      id: null,
      name: '',
      startDate: '',
      endDate: '',
      isActive: true,
      isArchived: false,
      notes: ''
    });
    setFormError(null);
    setSemModalOpen(true);
  };

  const openEditSemester = (s: SemesterRecord): void => {
    setSemDraft({
      id: s.id,
      name: s.name,
      startDate: s.startDate ?? '',
      endDate: s.endDate ?? '',
      isActive: s.isActive,
      isArchived: s.isArchived,
      notes: s.notes
    });
    setFormError(null);
    setSemModalOpen(true);
  };

  const handleSaveSemester = async (event: React.FormEvent): Promise<void> => {
    event.preventDefault();
    if (!runtime) return;
    setIsSaving(true);
    setFormError(null);
    const payload = {
      name: semDraft.name,
      startDate: semDraft.startDate.trim() || null,
      endDate: semDraft.endDate.trim() || null,
      isActive: semDraft.isActive,
      isArchived: semDraft.isArchived,
      notes: semDraft.notes
    };
    const res = semDraft.id
      ? await runtime.academics.updateSemester(semDraft.id, payload)
      : await runtime.academics.createSemester(payload);
    setIsSaving(false);
    if (!res.ok) {
      setFormError(res.error.userMessage);
      return;
    }
    setSemModalOpen(false);
  };

  // Open Subject Modal
  const openNewSubject = (): void => {
    const defaultSemId =
      (selectedSemesterId !== 'all' ? selectedSemesterId : activeSemesters[0]?.id) ??
      semesters[0]?.id ??
      '';
    setSubjDraft({
      id: null,
      semesterId: defaultSemId,
      name: '',
      courseCode: '',
      credits: '4',
      notes: ''
    });
    setFormError(null);
    setSubjModalOpen(true);
  };

  const openEditSubject = (subj: SubjectRecord): void => {
    setSubjDraft({
      id: subj.id,
      semesterId: subj.semesterId,
      name: subj.name,
      courseCode: subj.courseCode,
      credits: String(subj.credits),
      notes: subj.notes
    });
    setFormError(null);
    setSubjModalOpen(true);
  };

  const handleSaveSubject = async (event: React.FormEvent): Promise<void> => {
    event.preventDefault();
    if (!runtime) return;
    const creditsNum = Number(subjDraft.credits);
    if (Number.isNaN(creditsNum)) {
      setFormError('Credits must be a valid number.');
      return;
    }
    setIsSaving(true);
    setFormError(null);
    const payload = {
      semesterId: subjDraft.semesterId,
      name: subjDraft.name,
      courseCode: subjDraft.courseCode,
      credits: creditsNum,
      notes: subjDraft.notes
    };
    const res = subjDraft.id
      ? await runtime.academics.updateSubject(subjDraft.id, payload)
      : await runtime.academics.createSubject(payload);
    setIsSaving(false);
    if (!res.ok) {
      setFormError(res.error.userMessage);
      return;
    }
    setSubjModalOpen(false);
  };

  // Open Academic Task Modal
  const openNewAcademicTask = (): void => {
    const defaultSubjId =
      (selectedSubjectId !== 'all' ? selectedSubjectId : subjects[0]?.id) ?? '';
    setTaskDraft({
      id: null,
      subjectId: defaultSubjId,
      name: '',
      taskType: 'assignment',
      status: 'todo',
      priority: 'medium',
      deadlineDate: '',
      notes: ''
    });
    setFormError(null);
    setTaskModalOpen(true);
  };

  const openEditAcademicTask = (t: AcademicTaskRecord): void => {
    setTaskDraft({
      id: t.id,
      subjectId: t.subjectId,
      name: t.name,
      taskType: t.taskType,
      status: t.status,
      priority: t.priority,
      deadlineDate: t.deadlineDate ?? '',
      notes: t.notes
    });
    setFormError(null);
    setTaskModalOpen(true);
  };

  const handleSaveAcademicTask = async (event: React.FormEvent): Promise<void> => {
    event.preventDefault();
    if (!runtime) return;
    setIsSaving(true);
    setFormError(null);
    const payload = {
      subjectId: taskDraft.subjectId,
      name: taskDraft.name,
      taskType: taskDraft.taskType,
      status: taskDraft.status,
      priority: taskDraft.priority,
      deadlineDate: taskDraft.deadlineDate.trim() || null,
      notes: taskDraft.notes
    };
    const res = taskDraft.id
      ? await runtime.academics.updateAcademicTask(taskDraft.id, payload)
      : await runtime.academics.createAcademicTask(payload);
    setIsSaving(false);
    if (!res.ok) {
      setFormError(res.error.userMessage);
      return;
    }
    setTaskModalOpen(false);
  };

  if (phase !== 'ready' || !runtime) {
    return (
      <SkeletonHandoff isLoading={phase === 'initializing'} rows={4}>
        <EmptyState
          eyebrow="Academics"
          title="Local SQLite connection is not active"
          description="Initialize the local SQLite vault to manage semesters, subjects, and coursework."
        />
      </SkeletonHandoff>
    );
  }

  const quote = selectSurfaceQuotation('empty_state', 'academics', preferences.quotationsEnabled);

  return (
    <div className="space-y-5">
      {opError && (
        <ErrorBanner
          error={opError}
          onRetry={() => {
            setOpError(null);
            void loadData();
          }}
          onDismiss={() => setOpError(null)}
        />
      )}

      {/* Primary Section Switcher & Primary Creation Actions */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <SegmentedControl<AcademicsTab>
          ariaLabel="Academics sections"
          value={tab}
          options={[
            { value: 'tasks', label: `Coursework (${tasks.length})` },
            { value: 'subjects', label: `Subjects (${subjects.length})` },
            { value: 'semesters', label: `Semesters (${activeSemesters.length})` },
            { value: 'archived', label: `Archived (${archivedSemesters.length})` }
          ]}
          onChange={setTab}
        />

        <div className="flex flex-wrap items-center gap-2">
          <Button size="sm" variant="secondary" leftIcon={<Plus size={14} />} onClick={openNewSemester}>
            New Semester
          </Button>
          {semesters.length > 0 && (
            <Button size="sm" variant="secondary" leftIcon={<Plus size={14} />} onClick={openNewSubject}>
              New Subject
            </Button>
          )}
          {subjects.length > 0 && (
            <Button size="sm" variant="primary" leftIcon={<Plus size={14} />} onClick={openNewAcademicTask}>
              New Academic Task
            </Button>
          )}
        </div>
      </div>

      {/* Filters for Coursework / Subjects */}
      {(tab === 'tasks' || tab === 'subjects') && semesters.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex flex-wrap items-center gap-2.5">
            <SelectInput
              aria-label="Filter by semester"
              value={selectedSemesterId}
              onChange={(e) => {
                setSelectedSemesterId(e.target.value);
                setSelectedSubjectId('all');
              }}
              className="w-auto min-w-[164px] !min-h-[38px] !py-1.5 !text-[13px]"
            >
              <option value="all">All Semesters</option>
              {semesters.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name} {s.isArchived ? '(Archived)' : ''}
                </option>
              ))}
            </SelectInput>

            {tab === 'tasks' && (
              <>
                <SelectInput
                  aria-label="Filter by subject"
                  value={selectedSubjectId}
                  onChange={(e) => setSelectedSubjectId(e.target.value)}
                  className="w-auto min-w-[164px] !min-h-[38px] !py-1.5 !text-[13px]"
                >
                  <option value="all">All Subjects</option>
                  {subjects.map((subj) => (
                    <option key={subj.id} value={subj.id}>
                      {subj.courseCode ? `${subj.courseCode} · ` : ''}
                      {subj.name}
                    </option>
                  ))}
                </SelectInput>

                <SelectInput
                  aria-label="Filter coursework status"
                  value={statusFilter}
                  onChange={(e) => setStatusFilter(e.target.value as WorkItemStatus | 'all')}
                  className="w-auto min-w-[140px] !min-h-[38px] !py-1.5 !text-[13px]"
                >
                  <option value="all">All Statuses</option>
                  <option value="todo">To Do</option>
                  <option value="in_progress">In Progress</option>
                  <option value="completed">Completed</option>
                </SelectInput>
              </>
            )}
          </div>

          {tab === 'tasks' && (
            <ExpandableSearch
              value={searchQuery}
              placeholder="Search coursework..."
              ariaLabel="Search academic tasks"
              onChange={setSearchQuery}
            />
          )}
        </div>
      )}

      {/* Main Content */}
      <SkeletonHandoff isLoading={isLoading} rows={4}>
        {semesters.length === 0 ? (
          <EmptyState
            eyebrow="Academics · Uninitialized Archive"
            title="Create your first semester to begin"
            description="Organize your university progression cleanly by creating a semester, adding your actual subjects with course codes and credits, and tracking assignments and exams."
            quotation={quote}
            action={
              <Button variant="primary" leftIcon={<Plus size={16} />} onClick={openNewSemester}>
                Create First Semester
              </Button>
            }
          />
        ) : tab === 'semesters' || tab === 'archived' ? (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {(tab === 'semesters' ? activeSemesters : archivedSemesters).length === 0 ? (
              <div className="col-span-full">
                <EmptyState
                  eyebrow={tab === 'archived' ? 'Archived Semesters' : 'Active Semesters'}
                  title={
                    tab === 'archived'
                      ? 'No archived semesters'
                      : 'No active semesters configured'
                  }
                  description={
                    tab === 'archived'
                      ? 'Completed semesters can be archived to keep your active coursework view focused while preserving historical records.'
                      : 'Create a new semester or unarchive an existing one.'
                  }
                />
              </div>
            ) : (
              (tab === 'semesters' ? activeSemesters : archivedSemesters).map((sem) => (
                <SurfaceCard
                  key={sem.id}
                  variant={sem.isActive && !sem.isArchived ? 'alchemical' : 'graphite'}
                  eyebrow={sem.isArchived ? 'Archived Semester' : sem.isActive ? 'Active Semester' : 'Semester'}
                  title={sem.name}
                  headerAction={
                    <div className="flex items-center gap-1.5">
                      <Button size="sm" variant="ghost" onClick={() => openEditSemester(sem)}>
                        Edit
                      </Button>
                    </div>
                  }
                >
                  <div className="space-y-3">
                    {(sem.startDate || sem.endDate) && (
                      <p className="font-mono-telemetry text-[12px] text-[var(--ink-parchment)]">
                        {sem.startDate ? formatHumanDateOnly(sem.startDate) : 'Open'} &rarr;{' '}
                        {sem.endDate ? formatHumanDateOnly(sem.endDate) : 'Ongoing'}
                      </p>
                    )}
                    {sem.notes && (
                      <p className="text-[13.5px] text-[var(--ink-parchment)] whitespace-pre-line">
                        {sem.notes}
                      </p>
                    )}
                    <div className="pt-2 border-t border-[var(--border-hairline)] flex flex-wrap items-center justify-between gap-2">
                      <Button
                        size="sm"
                        variant="secondary"
                        onClick={() => {
                          void runtime.academics.updateSemester(sem.id, {
                            name: sem.name,
                            startDate: sem.startDate,
                            endDate: sem.endDate,
                            isActive: sem.isActive,
                            isArchived: !sem.isArchived,
                            notes: sem.notes
                          });
                        }}
                      >
                        {sem.isArchived ? 'Restore to Active' : 'Archive Semester'}
                      </Button>
                      <HoldToConfirmButton
                        label="Hold to Delete"
                        onConfirm={() => {
                          void runtime.academics.softDeleteSemester(sem.id);
                        }}
                      />
                    </div>
                  </div>
                </SurfaceCard>
              ))
            )}
          </div>
        ) : tab === 'subjects' ? (
          subjects.length === 0 ? (
            <EmptyState
              eyebrow="Subjects"
              title="No subjects added yet"
              description="Add the courses you are enrolled in with their course codes and credit weights."
              action={
                <Button variant="primary" leftIcon={<Plus size={16} />} onClick={openNewSubject}>
                  Add First Subject
                </Button>
              }
            />
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {subjects.map((subj) => {
                const parentSem = semesterById.get(subj.semesterId);
                return (
                  <SurfaceCard
                    key={subj.id}
                    variant="graphite"
                    eyebrow={parentSem ? parentSem.name : 'Subject'}
                    title={subj.name}
                    headerAction={
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          aria-label={`Edit subject ${subj.name}`}
                          onClick={() => openEditSubject(subj)}
                          className="min-w-[36px] min-h-[36px] inline-flex items-center justify-center rounded-[var(--radius-sm)] text-[var(--ink-parchment)] hover:text-[var(--ink-ivory)] cursor-pointer"
                        >
                          <Edit3 size={15} />
                        </button>
                        <button
                          type="button"
                          aria-label={`Delete subject ${subj.name}`}
                          onClick={() => void runtime.academics.softDeleteSubject(subj.id)}
                          className="min-w-[36px] min-h-[36px] inline-flex items-center justify-center rounded-[var(--radius-sm)] text-[var(--ink-pewter)] hover:text-[#E3928B] cursor-pointer"
                        >
                          <Trash2 size={15} />
                        </button>
                      </div>
                    }
                  >
                    <div className="flex flex-wrap items-center gap-2 mb-2">
                      {subj.courseCode && (
                        <Badge tone="gold" mono>
                          {subj.courseCode}
                        </Badge>
                      )}
                      <Badge tone="neutral" mono>
                        {subj.credits} Credits
                      </Badge>
                    </div>
                    {subj.notes && (
                      <p className="text-[13px] text-[var(--ink-parchment)] leading-relaxed whitespace-pre-line">
                        {subj.notes}
                      </p>
                    )}
                  </SurfaceCard>
                );
              })}
            </div>
          )
        ) : subjects.length === 0 ? (
          <EmptyState
            eyebrow="Assignments & Exams"
            title="Add a subject before logging academic tasks"
            description="Every assignment, lab, project, or exam belongs to a subject within your semester."
            action={
              <Button variant="primary" leftIcon={<Plus size={16} />} onClick={openNewSubject}>
                Add First Subject
              </Button>
            }
          />
        ) : tasks.length === 0 ? (
          <EmptyState
            eyebrow="Assignments & Exams"
            title="No academic tasks recorded"
            description="Track assignments, exams, labs, and project deadlines with real completion timestamps."
            action={
              <Button variant="primary" leftIcon={<Plus size={16} />} onClick={openNewAcademicTask}>
                Add Academic Task
              </Button>
            }
          />
        ) : (
          <div className="space-y-2.5">
            {tasks.map((task) => {
              const isCompleted = task.status === 'completed';
              const subj = subjectById.get(task.subjectId);
              const dayDelta = task.deadlineDate
                ? diffCalendarDays(todayLocal, task.deadlineDate)
                : null;
              const isOverdue = !isCompleted && dayDelta !== null && dayDelta < 0;

              return (
                <SurfaceCard key={task.id} variant="graphite" className="!p-4">
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex items-start gap-3 min-w-0 flex-1">
                      <button
                        type="button"
                        aria-label={
                          isCompleted
                            ? `Reopen academic task ${task.name}`
                            : `Complete academic task ${task.name}`
                        }
                        onClick={() =>
                          void runtime.academics.updateAcademicTaskStatus(
                            task.id,
                            isCompleted ? 'todo' : 'completed'
                          )
                        }
                        className={`mt-0.5 w-6 h-6 shrink-0 rounded-[5px] border inline-flex items-center justify-center transition-colors cursor-pointer ${
                          isCompleted
                            ? 'bg-[rgba(110,152,135,0.22)] border-[#3D5C51] text-[#8FB8A7]'
                            : 'bg-[var(--surface-void)] border-[var(--border-elevated)] hover:border-[var(--gold-antique)] text-transparent'
                        }`}
                      >
                        <Check size={14} />
                      </button>

                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span
                            className={`text-[15px] font-medium ${
                              isCompleted
                                ? 'line-through text-[var(--ink-pewter)]'
                                : 'text-[var(--ink-ivory)]'
                            }`}
                          >
                            {task.name}
                          </span>
                          <Badge tone="gold">{task.taskType}</Badge>
                          <Badge tone={priorityTone(task.priority)}>{task.priority}</Badge>
                          {subj && (
                            <Badge tone="neutral" mono>
                              {subj.courseCode || subj.name}
                            </Badge>
                          )}
                        </div>
                        {task.notes && (
                          <p className="mt-1.5 text-[13px] text-[var(--ink-parchment)] whitespace-pre-line">
                            {task.notes}
                          </p>
                        )}
                        {task.deadlineDate && (
                          <p
                            className={`mt-2 inline-flex items-center gap-1.5 font-mono-telemetry text-[11.5px] ${
                              isOverdue ? 'text-[#E3928B]' : 'text-[var(--ink-pewter)]'
                            }`}
                          >
                            <Calendar size={12} />
                            Deadline: {formatHumanDateOnly(task.deadlineDate)}
                            {isOverdue ? ' (Overdue)' : ''}
                          </p>
                        )}
                      </div>
                    </div>

                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        aria-label={`Edit academic task ${task.name}`}
                        onClick={() => openEditAcademicTask(task)}
                        className="min-w-[38px] min-h-[38px] inline-flex items-center justify-center rounded-[var(--radius-sm)] text-[var(--ink-parchment)] hover:text-[var(--ink-ivory)] cursor-pointer"
                      >
                        <Edit3 size={15} />
                      </button>
                      <button
                        type="button"
                        aria-label={`Delete academic task ${task.name}`}
                        onClick={() => void runtime.academics.softDeleteAcademicTask(task.id)}
                        className="min-w-[38px] min-h-[38px] inline-flex items-center justify-center rounded-[var(--radius-sm)] text-[var(--ink-pewter)] hover:text-[#E3928B] cursor-pointer"
                      >
                        <Trash2 size={15} />
                      </button>
                    </div>
                  </div>
                </SurfaceCard>
              );
            })}
          </div>
        )}
      </SkeletonHandoff>

      {/* Semester Modal */}
      <ResponsiveModal
        isOpen={semModalOpen}
        eyebrow="Academics"
        title={semDraft.id ? 'Edit Semester' : 'New Semester'}
        onClose={() => setSemModalOpen(false)}
        footer={
          <>
            <Button variant="ghost" onClick={() => setSemModalOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" form="semester-form" variant="primary" isLoading={isSaving}>
              Save Semester
            </Button>
          </>
        }
      >
        <form id="semester-form" onSubmit={(e) => void handleSaveSemester(e)} className="space-y-4">
          {formError && (
            <p role="alert" className="text-[13px] text-[#E3928B]">
              {formError}
            </p>
          )}
          <FormField label="Semester Name" required>
            {(props) => (
              <TextInput
                {...props}
                required
                autoFocus
                value={semDraft.name}
                onChange={(e) => setSemDraft({ ...semDraft, name: e.target.value })}
                placeholder="e.g., Semester 6 — Spring 2027"
              />
            )}
          </FormField>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <FormField label="Start Date">
              {(props) => (
                <TextInput
                  {...props}
                  type="date"
                  value={semDraft.startDate}
                  onChange={(e) => setSemDraft({ ...semDraft, startDate: e.target.value })}
                />
              )}
            </FormField>
            <FormField label="End Date">
              {(props) => (
                <TextInput
                  {...props}
                  type="date"
                  value={semDraft.endDate}
                  onChange={(e) => setSemDraft({ ...semDraft, endDate: e.target.value })}
                />
              )}
            </FormField>
          </div>
          <ToggleSwitch
            label="Current Active Semester"
            checked={semDraft.isActive}
            onChange={(checked) => setSemDraft({ ...semDraft, isActive: checked })}
          />
          <FormField label="Notes">
            {(props) => (
              <TextArea
                {...props}
                value={semDraft.notes}
                onChange={(e) => setSemDraft({ ...semDraft, notes: e.target.value })}
              />
            )}
          </FormField>
        </form>
      </ResponsiveModal>

      {/* Subject Modal */}
      <ResponsiveModal
        isOpen={subjModalOpen}
        eyebrow="Academics"
        title={subjDraft.id ? 'Edit Subject' : 'New Subject'}
        onClose={() => setSubjModalOpen(false)}
        footer={
          <>
            <Button variant="ghost" onClick={() => setSubjModalOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" form="subject-form" variant="primary" isLoading={isSaving}>
              Save Subject
            </Button>
          </>
        }
      >
        <form id="subject-form" onSubmit={(e) => void handleSaveSubject(e)} className="space-y-4">
          {formError && (
            <p role="alert" className="text-[13px] text-[#E3928B]">
              {formError}
            </p>
          )}
          <FormField label="Semester" required>
            {(props) => (
              <SelectInput
                {...props}
                required
                value={subjDraft.semesterId}
                onChange={(e) => setSubjDraft({ ...subjDraft, semesterId: e.target.value })}
              >
                {semesters.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </SelectInput>
            )}
          </FormField>
          <FormField label="Subject Name" required>
            {(props) => (
              <TextInput
                {...props}
                required
                value={subjDraft.name}
                onChange={(e) => setSubjDraft({ ...subjDraft, name: e.target.value })}
                placeholder="e.g., Operating Systems"
              />
            )}
          </FormField>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <FormField label="Course Code">
              {(props) => (
                <TextInput
                  {...props}
                  value={subjDraft.courseCode}
                  onChange={(e) => setSubjDraft({ ...subjDraft, courseCode: e.target.value })}
                  placeholder="e.g., CS302"
                />
              )}
            </FormField>
            <FormField label="Credits">
              {(props) => (
                <TextInput
                  {...props}
                  type="number"
                  min="0"
                  max="30"
                  step="0.5"
                  value={subjDraft.credits}
                  onChange={(e) => setSubjDraft({ ...subjDraft, credits: e.target.value })}
                />
              )}
            </FormField>
          </div>
          <FormField label="Notes">
            {(props) => (
              <TextArea
                {...props}
                value={subjDraft.notes}
                onChange={(e) => setSubjDraft({ ...subjDraft, notes: e.target.value })}
              />
            )}
          </FormField>
        </form>
      </ResponsiveModal>

      {/* Academic Task Modal */}
      <ResponsiveModal
        isOpen={taskModalOpen}
        eyebrow="Academics"
        title={taskDraft.id ? 'Edit Academic Task' : 'New Academic Task'}
        onClose={() => setTaskModalOpen(false)}
        footer={
          <>
            <Button variant="ghost" onClick={() => setTaskModalOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" form="academic-task-form" variant="primary" isLoading={isSaving}>
              Save Academic Task
            </Button>
          </>
        }
      >
        <form
          id="academic-task-form"
          onSubmit={(e) => void handleSaveAcademicTask(e)}
          className="space-y-4"
        >
          {formError && (
            <p role="alert" className="text-[13px] text-[#E3928B]">
              {formError}
            </p>
          )}
          <FormField label="Subject" required>
            {(props) => (
              <SelectInput
                {...props}
                required
                value={taskDraft.subjectId}
                onChange={(e) => setTaskDraft({ ...taskDraft, subjectId: e.target.value })}
              >
                {subjects.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.courseCode ? `${s.courseCode} · ` : ''}
                    {s.name}
                  </option>
                ))}
              </SelectInput>
            )}
          </FormField>
          <FormField label="Task Name" required>
            {(props) => (
              <TextInput
                {...props}
                required
                value={taskDraft.name}
                onChange={(e) => setTaskDraft({ ...taskDraft, name: e.target.value })}
                placeholder="e.g., Virtual Memory Lab Assignment"
              />
            )}
          </FormField>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <FormField label="Task Type">
              {(props) => (
                <SelectInput
                  {...props}
                  value={taskDraft.taskType}
                  onChange={(e) =>
                    setTaskDraft({ ...taskDraft, taskType: e.target.value as AcademicTaskType })
                  }
                >
                  <option value="assignment">Assignment</option>
                  <option value="exam">Exam</option>
                  <option value="quiz">Quiz</option>
                  <option value="lab">Lab</option>
                  <option value="project">Project</option>
                  <option value="reading">Reading</option>
                  <option value="other">Other</option>
                </SelectInput>
              )}
            </FormField>
            <FormField label="Priority">
              {(props) => (
                <SelectInput
                  {...props}
                  value={taskDraft.priority}
                  onChange={(e) =>
                    setTaskDraft({ ...taskDraft, priority: e.target.value as TaskPriority })
                  }
                >
                  <option value="low">Low</option>
                  <option value="medium">Medium</option>
                  <option value="high">High</option>
                  <option value="critical">Critical</option>
                </SelectInput>
              )}
            </FormField>
            <FormField label="Status">
              {(props) => (
                <SelectInput
                  {...props}
                  value={taskDraft.status}
                  onChange={(e) =>
                    setTaskDraft({ ...taskDraft, status: e.target.value as WorkItemStatus })
                  }
                >
                  <option value="todo">To Do</option>
                  <option value="in_progress">In Progress</option>
                  <option value="completed">Completed</option>
                </SelectInput>
              )}
            </FormField>
          </div>
          <FormField label="Deadline">
            {(props) => (
              <TextInput
                {...props}
                type="date"
                value={taskDraft.deadlineDate}
                onChange={(e) => setTaskDraft({ ...taskDraft, deadlineDate: e.target.value })}
              />
            )}
          </FormField>
          <FormField label="Notes">
            {(props) => (
              <TextArea
                {...props}
                value={taskDraft.notes}
                onChange={(e) => setTaskDraft({ ...taskDraft, notes: e.target.value })}
              />
            )}
          </FormField>
        </form>
      </ResponsiveModal>
    </div>
  );
}
