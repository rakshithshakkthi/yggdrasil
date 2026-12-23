import React, { useCallback, useEffect, useState } from 'react';
import type { TaskViewBucket } from '@yggdrasil/database';
import { selectSurfaceQuotation } from '@yggdrasil/domain';
import {
  diffCalendarDays,
  formatHumanDateOnly,
  formatLocalDateOnly,
  type AppError
} from '@yggdrasil/shared';
import type { TaskPriority, TaskRecord, WorkItemStatus } from '@yggdrasil/validation';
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
  TextInput,
  ToggleSwitch
} from '../components/FormControls.js';
import { Calendar, Check, Edit3, Plus, Trash2 } from '../components/Icons.js';
import { ResponsiveModal } from '../components/ResponsiveModal.js';
import { SkeletonHandoff } from '../components/SkeletonHandoff.js';
import { SurfaceCard } from '../components/SurfaceCard.js';
import { useDatabaseRuntime } from '../context/DatabaseContext.js';
import { useShellPreferences } from '../context/ShellPreferencesContext.js';

function priorityBadgeTone(priority: TaskPriority): BadgeTone {
  switch (priority) {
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

interface TaskFormDraft {
  readonly id: string | null;
  readonly title: string;
  readonly category: string;
  readonly dueDate: string;
  readonly priority: TaskPriority;
  readonly status: WorkItemStatus;
  readonly isDailyFocus: boolean;
  readonly notes: string;
}

function createEmptyTaskDraft(todayDate: string): TaskFormDraft {
  return {
    id: null,
    title: '',
    category: 'general',
    dueDate: todayDate,
    priority: 'medium',
    status: 'todo',
    isDailyFocus: false,
    notes: ''
  };
}

export function TasksModuleView(): React.JSX.Element {
  const { phase, runtime, revision } = useDatabaseRuntime();
  const { preferences } = useShellPreferences();
  const todayLocal = formatLocalDateOnly();

  const [view, setView] = useState<TaskViewBucket>('all');
  const [priorityFilter, setPriorityFilter] = useState<TaskPriority | 'all'>('all');
  const [categoryFilter, setCategoryFilter] = useState<string>('all');
  const [searchQuery, setSearchQuery] = useState<string>('');

  const [tasks, setTasks] = useState<readonly TaskRecord[]>([]);
  const [categories, setCategories] = useState<readonly string[]>([]);
  const [nextCursor, setNextCursor] = useState<{
    readonly sortValue: string;
    readonly id: string;
  } | null>(null);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [isLoadingMore, setIsLoadingMore] = useState<boolean>(false);
  const [opError, setOpError] = useState<AppError | null>(null);

  const [quickAddTitle, setQuickAddTitle] = useState<string>('');
  const [isQuickAdding, setIsQuickAdding] = useState<boolean>(false);

  const [modalOpen, setModalOpen] = useState<boolean>(false);
  const [draft, setDraft] = useState<TaskFormDraft>(() => createEmptyTaskDraft(todayLocal));
  const [formError, setFormError] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState<boolean>(false);

  const loadTasks = useCallback(async () => {
    if (!runtime) {
      setIsLoading(false);
      return;
    }
    setIsLoading(true);
    const [pageRes, catRes] = await Promise.all([
      runtime.tasks.listTasksPage({
        view,
        referenceLocalDate: todayLocal,
        ...(priorityFilter !== 'all' ? { priority: priorityFilter } : {}),
        ...(categoryFilter !== 'all' ? { category: categoryFilter } : {}),
        ...(searchQuery.trim() ? { searchQuery: searchQuery.trim() } : {}),
        limit: 25
      }),
      runtime.tasks.listTaskCategories()
    ]);
    setIsLoading(false);

    if (!pageRes.ok) {
      setOpError(pageRes.error);
      return;
    }
    setTasks(pageRes.value.items);
    setNextCursor(pageRes.value.nextCursor);
    if (catRes.ok) {
      setCategories(catRes.value);
    }
  }, [runtime, view, todayLocal, priorityFilter, categoryFilter, searchQuery]);

  useEffect(() => {
    void loadTasks();
  }, [loadTasks, revision]);

  const handleLoadMore = async (): Promise<void> => {
    if (!runtime || !nextCursor || isLoadingMore) return;
    setIsLoadingMore(true);
    const res = await runtime.tasks.listTasksPage({
      view,
      referenceLocalDate: todayLocal,
      ...(priorityFilter !== 'all' ? { priority: priorityFilter } : {}),
      ...(categoryFilter !== 'all' ? { category: categoryFilter } : {}),
      ...(searchQuery.trim() ? { searchQuery: searchQuery.trim() } : {}),
      cursor: nextCursor,
      limit: 25
    });
    setIsLoadingMore(false);
    if (!res.ok) {
      setOpError(res.error);
      return;
    }
    setTasks((prev) => {
      const existingIds = new Set(prev.map((item) => item.id));
      const appended = res.value.items.filter((item) => !existingIds.has(item.id));
      return [...prev, ...appended];
    });
    setNextCursor(res.value.nextCursor);
  };

  const openCreateModal = (): void => {
    setDraft(createEmptyTaskDraft(view === 'today' ? todayLocal : ''));
    setFormError(null);
    setModalOpen(true);
  };

  const openEditModal = (record: TaskRecord): void => {
    setDraft({
      id: record.id,
      title: record.title,
      category: record.category,
      dueDate: record.dueDate ?? '',
      priority: record.priority,
      status: record.status,
      isDailyFocus: record.isDailyFocus,
      notes: record.notes
    });
    setFormError(null);
    setModalOpen(true);
  };

  const handleInlineQuickAdd = async (event: React.FormEvent): Promise<void> => {
    event.preventDefault();
    if (!runtime || !quickAddTitle.trim() || isQuickAdding) return;
    setIsQuickAdding(true);
    const res = await runtime.tasks.createTask({
      title: quickAddTitle.trim(),
      category: categoryFilter !== 'all' ? categoryFilter : 'general',
      dueDate: view === 'today' ? todayLocal : null,
      priority: priorityFilter !== 'all' ? priorityFilter : 'medium',
      status: 'todo',
      isDailyFocus: view === 'today',
      dailyFocusDate: view === 'today' ? todayLocal : null,
      notes: ''
    });
    setIsQuickAdding(false);
    if (!res.ok) {
      setOpError(res.error);
      return;
    }
    setQuickAddTitle('');
  };

  const handleSaveTask = async (event: React.FormEvent): Promise<void> => {
    event.preventDefault();
    if (!runtime) return;

    setIsSaving(true);
    setFormError(null);

    const payload = {
      title: draft.title,
      category: draft.category.trim() || 'general',
      dueDate: draft.dueDate.trim() ? draft.dueDate.trim() : null,
      priority: draft.priority,
      status: draft.status,
      isDailyFocus: draft.isDailyFocus,
      dailyFocusDate: draft.isDailyFocus ? todayLocal : null,
      notes: draft.notes
    };

    const res = draft.id
      ? await runtime.tasks.updateTask(draft.id, payload)
      : await runtime.tasks.createTask(payload);

    setIsSaving(false);
    if (!res.ok) {
      setFormError(res.error.userMessage);
      return;
    }
    setModalOpen(false);
  };

  const handleToggleStatus = async (task: TaskRecord): Promise<void> => {
    if (!runtime) return;
    const nextStatus: WorkItemStatus = task.status === 'completed' ? 'todo' : 'completed';
    const res = await runtime.tasks.setTaskStatus(task.id, nextStatus);
    if (!res.ok) {
      setOpError(res.error);
    }
  };

  const handleDeleteTask = async (taskId: string): Promise<void> => {
    if (!runtime) return;
    const res = await runtime.tasks.softDeleteTask(taskId);
    if (!res.ok) {
      setOpError(res.error);
    }
  };

  if (phase !== 'ready' || !runtime) {
    return (
      <SkeletonHandoff isLoading={phase === 'initializing'} rows={4}>
        <EmptyState
          eyebrow="Tasks Vault"
          title="Local SQLite connection is not active"
          description="Initialize the local SQLite database adapter to manage persistent tasks."
        />
      </SkeletonHandoff>
    );
  }

  const emptyQuotation = selectSurfaceQuotation(
    'empty_state',
    `tasks:${view}`,
    preferences.quotationsEnabled
  );

  return (
    <div className="space-y-5">
      {opError && (
        <ErrorBanner
          error={opError}
          onRetry={() => {
            setOpError(null);
            void loadTasks();
          }}
          onDismiss={() => setOpError(null)}
        />
      )}

      {/* Top Controls Bar */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <SegmentedControl<TaskViewBucket>
          ariaLabel="Task views"
          value={view}
          options={[
            { value: 'today', label: 'Today' },
            { value: 'upcoming', label: 'Upcoming' },
            { value: 'overdue', label: 'Overdue' },
            { value: 'completed', label: 'Completed' },
            { value: 'all', label: 'All' }
          ]}
          onChange={setView}
        />

        <div className="flex flex-wrap items-center gap-2.5">
          <ExpandableSearch
            value={searchQuery}
            placeholder="Search tasks..."
            ariaLabel="Search tasks"
            onChange={setSearchQuery}
          />
          <Button
            variant="primary"
            leftIcon={<Plus size={16} />}
            onClick={openCreateModal}
          >
            New Task
          </Button>
        </div>
      </div>

      {/* Fast Inline Quick-Add Bar */}
      <form
        onSubmit={(e) => void handleInlineQuickAdd(e)}
        className="flex items-center gap-[10px]"
      >
        <TextInput
          aria-label="Quick add task"
          value={quickAddTitle}
          onChange={(e) => setQuickAddTitle(e.target.value)}
          placeholder="Add a task and press Enter..."
          className="flex-1"
        />
        <Button
          type="submit"
          variant="secondary"
          disabled={!quickAddTitle.trim() || isQuickAdding}
        >
          Add
        </Button>
      </form>

      {/* Secondary Filters */}
      <div className="flex flex-wrap items-center gap-2.5">
        <SelectInput
          aria-label="Filter by priority"
          value={priorityFilter}
          onChange={(e) => setPriorityFilter(e.target.value as TaskPriority | 'all')}
          className="w-auto min-w-[148px] !min-h-[38px] !py-1.5 !text-[13px]"
        >
          <option value="all">All Priorities</option>
          <option value="critical">Critical</option>
          <option value="high">High</option>
          <option value="medium">Medium</option>
          <option value="low">Low</option>
        </SelectInput>

        <SelectInput
          aria-label="Filter by category"
          value={categoryFilter}
          onChange={(e) => setCategoryFilter(e.target.value)}
          className="w-auto min-w-[152px] !min-h-[38px] !py-1.5 !text-[13px]"
        >
          <option value="all">All Categories</option>
          {categories.map((cat) => (
            <option key={cat} value={cat}>
              {cat}
            </option>
          ))}
        </SelectInput>
      </div>

      {/* Tasks List */}
      <SkeletonHandoff isLoading={isLoading} rows={4}>
        {tasks.length === 0 ? (
          <EmptyState
            eyebrow={`Tasks · ${view.toUpperCase()}`}
            title={
              searchQuery.trim() || priorityFilter !== 'all' || categoryFilter !== 'all'
                ? 'No stored tasks match your active filters'
                : 'No tasks recorded in this view'
            }
            description="Create real tasks with optional due dates, priorities, categories, and Daily Focus pinning—stored directly in your local SQLite vault."
            quotation={emptyQuotation}
            action={
              <Button variant="primary" leftIcon={<Plus size={16} />} onClick={openCreateModal}>
                Create First Task
              </Button>
            }
          />
        ) : (
          <div className="space-y-2.5" role="list" aria-label="Task records">
            {tasks.map((task) => {
              const isCompleted = task.status === 'completed';
              const dayDelta = task.dueDate
                ? diffCalendarDays(todayLocal, task.dueDate)
                : null;
              const isOverdue = !isCompleted && dayDelta !== null && dayDelta < 0;

              return (
                <SurfaceCard
                  key={task.id}
                  variant="graphite"
                  className="!p-3.5 sm:!p-4 transition-colors hover:border-[var(--border-elevated)]"
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex items-start gap-3 min-w-0 flex-1">
                      <button
                        type="button"
                        aria-label={
                          isCompleted
                            ? `Reopen task ${task.title}`
                            : `Complete task ${task.title}`
                        }
                        onClick={() => void handleToggleStatus(task)}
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
                            className={`text-[15px] font-medium leading-snug break-words ${
                              isCompleted
                                ? 'line-through text-[var(--ink-pewter)]'
                                : 'text-[var(--ink-ivory)]'
                            }`}
                          >
                            {task.title}
                          </span>
                          <Badge tone={priorityBadgeTone(task.priority)}>
                            {task.priority}
                          </Badge>
                          <Badge tone="neutral">{task.category}</Badge>
                          {task.isDailyFocus && <Badge tone="gold">Daily Focus</Badge>}
                          {task.status === 'in_progress' && (
                            <Badge tone="amber">In Progress</Badge>
                          )}
                        </div>

                        {task.notes && (
                          <p className="mt-1.5 text-[13px] text-[var(--ink-parchment)] leading-relaxed whitespace-pre-line break-words">
                            {task.notes}
                          </p>
                        )}

                        <div className="mt-2 flex flex-wrap items-center gap-3 text-[11.5px] font-mono-telemetry text-[var(--ink-pewter)]">
                          {task.dueDate && (
                            <span
                              className={`inline-flex items-center gap-1 ${
                                isOverdue ? 'text-[#E3928B]' : ''
                              }`}
                            >
                              <Calendar size={12} />
                              Due {formatHumanDateOnly(task.dueDate)}
                              {isOverdue ? ' (Overdue)' : ''}
                            </span>
                          )}
                          {isCompleted && task.completedAt && (
                            <span className="text-[#8FB8A7]">
                              Completed {task.completedAt.slice(0, 10)}
                            </span>
                          )}
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        aria-label={`Edit task ${task.title}`}
                        onClick={() => openEditModal(task)}
                        className="min-w-[38px] min-h-[38px] inline-flex items-center justify-center rounded-[var(--radius-sm)] text-[var(--ink-parchment)] hover:text-[var(--ink-ivory)] hover:bg-[rgba(237,231,219,0.06)] cursor-pointer"
                      >
                        <Edit3 size={15} />
                      </button>
                      <button
                        type="button"
                        aria-label={`Delete task ${task.title}`}
                        onClick={() => void handleDeleteTask(task.id)}
                        className="min-w-[38px] min-h-[38px] inline-flex items-center justify-center rounded-[var(--radius-sm)] text-[var(--ink-pewter)] hover:text-[#E3928B] hover:bg-[rgba(184,90,82,0.12)] cursor-pointer"
                      >
                        <Trash2 size={15} />
                      </button>
                    </div>
                  </div>
                </SurfaceCard>
              );
            })}

            <InfiniteScrollSentinel
              hasMore={nextCursor !== null}
              isLoading={isLoadingMore}
              onLoadMore={() => void handleLoadMore()}
              loadMoreLabel="Load Older Tasks"
              endLabel="End of task archive."
            />
          </div>
        )}
      </SkeletonHandoff>

      {/* Task Create / Edit Modal */}
      <ResponsiveModal
        isOpen={modalOpen}
        eyebrow="Central Ledger"
        title={draft.id ? 'Edit Task' : 'New Task'}
        onClose={() => setModalOpen(false)}
        footer={
          <>
            <Button variant="ghost" onClick={() => setModalOpen(false)}>
              Cancel
            </Button>
            <Button
              type="submit"
              form="task-editor-form"
              variant="primary"
              isLoading={isSaving}
            >
              {draft.id ? 'Save Changes' : 'Save Task'}
            </Button>
          </>
        }
      >
        <form id="task-editor-form" onSubmit={(e) => void handleSaveTask(e)} className="space-y-4">
          {formError && (
            <p
              role="alert"
              className="rounded-[var(--radius-sm)] border border-[#6E322E] bg-[rgba(184,90,82,0.14)] px-3.5 py-2.5 text-[13px] text-[#E3928B]"
            >
              {formError}
            </p>
          )}

          <FormField label="Task Title" required>
            {(props) => (
              <TextInput
                {...props}
                required
                autoFocus
                value={draft.title}
                onChange={(e) => setDraft({ ...draft, title: e.target.value })}
                placeholder="e.g., Revise distributed consensus notes"
              />
            )}
          </FormField>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <FormField label="Category">
              {(props) => (
                <TextInput
                  {...props}
                  value={draft.category}
                  onChange={(e) => setDraft({ ...draft, category: e.target.value })}
                  placeholder="general, career, personal..."
                />
              )}
            </FormField>

            <FormField label="Due Date" hint="Local calendar date (YYYY-MM-DD)">
              {(props) => (
                <TextInput
                  {...props}
                  type="date"
                  value={draft.dueDate}
                  onChange={(e) => setDraft({ ...draft, dueDate: e.target.value })}
                />
              )}
            </FormField>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <FormField label="Priority">
              {(props) => (
                <SelectInput
                  {...props}
                  value={draft.priority}
                  onChange={(e) =>
                    setDraft({ ...draft, priority: e.target.value as TaskPriority })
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
                  value={draft.status}
                  onChange={(e) =>
                    setDraft({ ...draft, status: e.target.value as WorkItemStatus })
                  }
                >
                  <option value="todo">To Do</option>
                  <option value="in_progress">In Progress</option>
                  <option value="completed">Completed</option>
                </SelectInput>
              )}
            </FormField>
          </div>

          <ToggleSwitch
            label="Pin to Today's Daily Focus"
            description="Highlights this commitment on your Today view and Command Centre."
            checked={draft.isDailyFocus}
            onChange={(checked) => setDraft({ ...draft, isDailyFocus: checked })}
          />

          <FormField label="Notes">
            {(props) => (
              <TextArea
                {...props}
                rows={3}
                value={draft.notes}
                onChange={(e) => setDraft({ ...draft, notes: e.target.value })}
                placeholder="Optional context, constraints, or checklist details..."
              />
            )}
          </FormField>
        </form>
      </ResponsiveModal>
    </div>
  );
}
