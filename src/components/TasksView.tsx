import { useMemo, useState } from 'react';
import {
  Check,
  CheckSquare,
  Play,
  Plus,
  Search,
  Square,
  Trash2,
  Workflow,
} from 'lucide-react';
import { formatRelativeDay } from '../hooks/usePersistentState';
import type { AutonomousTask, TaskItem } from '../types';

interface TasksViewProps {
  tasks: TaskItem[];
  autonomousTasks: AutonomousTask[];
  emergencyStopActive: boolean;
  onAddTask: (title: string, dueLabel?: string, priority?: TaskItem['priority']) => void;
  onToggleTask: (task: TaskItem) => void;
  onDeleteTask: (id: string) => void;
  onPlanAutonomousTask: (goal: string) => Promise<void>;
  onExecuteAutonomousTask: (taskId: string, approvedStepId?: string) => Promise<void>;
  onCancelAutonomousTask: (taskId: string) => Promise<void>;
  onDeleteAutonomousTask: (taskId: string) => void;
}

export function TasksView({
  tasks,
  autonomousTasks,
  emergencyStopActive,
  onAddTask,
  onToggleTask,
  onDeleteTask,
  onPlanAutonomousTask,
  onExecuteAutonomousTask,
  onCancelAutonomousTask,
  onDeleteAutonomousTask,
}: TasksViewProps) {
  const [section, setSection] = useState<'autonomous' | 'personal'>('autonomous');
  const [goalInput, setGoalInput] = useState('');
  const [planning, setPlanning] = useState(false);
  const [busyTaskId, setBusyTaskId] = useState<string | null>(null);

  const [title, setTitle] = useState('');
  const [dueLabel, setDueLabel] = useState('');
  const [priority, setPriority] = useState<TaskItem['priority']>('normal');
  const [filter, setFilter] = useState<'open' | 'completed' | 'all'>('open');
  const [search, setSearch] = useState('');

  const filteredTasks = useMemo(() => {
    const q = search.trim().toLowerCase();
    return tasks.filter((t) => {
      if (filter === 'open' && t.completed) return false;
      if (filter === 'completed' && !t.completed) return false;
      if (q && !t.title.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [tasks, filter, search]);

  const handlePlan = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!goalInput.trim() || planning) return;
    setPlanning(true);
    try {
      await onPlanAutonomousTask(goalInput.trim());
      setGoalInput('');
    } finally {
      setPlanning(false);
    }
  };

  const handleQuickTask = (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim()) return;
    onAddTask(title.trim(), dueLabel.trim() || undefined, priority);
    setTitle('');
    setDueLabel('');
    setPriority('normal');
  };

  return (
    <div className="h-full overflow-y-auto px-4 py-8 sm:px-8">
      <div className="mx-auto w-full max-w-4xl space-y-6">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h1 className="font-display text-2xl font-semibold tracking-tight text-zinc-900 dark:text-zinc-50">
              Autonomous Tasks & Priorities
            </h1>
            <p className="mt-1 text-sm text-zinc-600 dark:text-zinc-400">
              Multi-step agent workflows with Guardian approval gates alongside your personal
              checklist.
            </p>
          </div>

          <div className="flex items-center rounded-lg bg-zinc-100 p-1 dark:bg-[#0A0A0A] w-fit">
            <button
              type="button"
              onClick={() => setSection('autonomous')}
              className={`rounded-md px-3 py-1.5 text-xs font-medium whitespace-nowrap ${
                section === 'autonomous'
                  ? 'bg-white text-zinc-900 shadow-xs dark:bg-zinc-800 dark:text-zinc-100'
                  : 'text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100'
              }`}
            >
              Autonomous Workflows ({autonomousTasks.length})
            </button>
            <button
              type="button"
              onClick={() => setSection('personal')}
              className={`rounded-md px-3 py-1.5 text-xs font-medium whitespace-nowrap ${
                section === 'personal'
                  ? 'bg-white text-zinc-900 shadow-xs dark:bg-zinc-800 dark:text-zinc-100'
                  : 'text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100'
              }`}
            >
              Personal Checklist ({tasks.filter((t) => !t.completed).length})
            </button>
          </div>
        </div>

        {section === 'autonomous' ? (
          <div className="space-y-6">
            <form
              onSubmit={handlePlan}
              className="rounded-xl border border-zinc-200 bg-white p-4 dark:border-zinc-800 dark:bg-[#0A0A0A]"
            >
              <label
                htmlFor="auto-goal"
                className="block text-xs font-medium text-zinc-600 dark:text-zinc-400"
              >
                New Multi-Step Agent Goal
              </label>
              <div className="mt-2 flex flex-col gap-3 sm:flex-row">
                <input
                  id="auto-goal"
                  type="text"
                  value={goalInput}
                  onChange={(e) => setGoalInput(e.target.value)}
                  placeholder='e.g., "Research ESP32 development boards and save a report" or "Create a Python expense tracker"'
                  className="min-h-[40px] flex-1 rounded-lg border border-zinc-200 bg-zinc-50 px-3 text-sm text-zinc-900 placeholder:text-zinc-400 focus:border-black focus:outline-none dark:focus:border-white dark:border-zinc-700 dark:bg-[#111111] dark:text-zinc-100"
                />
                <button
                  type="submit"
                  disabled={!goalInput.trim() || planning || emergencyStopActive}
                  className="flex min-h-[40px] items-center justify-center gap-1.5 rounded-lg bg-black px-4 py-2 text-sm font-medium text-white hover:bg-neutral-800 dark:bg-white dark:text-black dark:hover:bg-zinc-200 disabled:opacity-45 whitespace-nowrap shrink-0"
                >
                  <Workflow className="h-4 w-4" />
                  <span>{planning ? 'Planning…' : 'Plan Steps'}</span>
                </button>
              </div>
            </form>

            {autonomousTasks.length === 0 ? (
              <div className="flex flex-col items-center justify-center rounded-xl border border-zinc-200 bg-white px-6 py-14 text-center dark:border-zinc-800 dark:bg-[#0A0A0A]">
                <Workflow className="h-7 w-7 text-zinc-400" />
                <p className="mt-3 font-display text-base font-medium text-zinc-900 dark:text-zinc-100">
                  No autonomous workflows yet
                </p>
                <p className="mt-1 max-w-md text-sm text-zinc-500 dark:text-zinc-400">
                  Describe a research report, Python/ESP32 project, or workspace organization task
                  above. ATHZ will generate an explicit plan and pause for approval before any file
                  or command action.
                </p>
              </div>
            ) : (
              <div className="space-y-4">
                {autonomousTasks.map((task) => {
                  const waitingStep = task.steps.find(
                    (s) => s.status === 'awaiting_approval'
                  );
                  const pendingStep = task.steps.find((s) => s.status === 'pending');
                  const isBusy = busyTaskId === task.id;
                  const doneCount = task.steps.filter((s) => s.status === 'completed').length;

                  return (
                    <div
                      key={task.id}
                      className="rounded-xl border border-zinc-200 bg-white p-5 dark:border-zinc-800 dark:bg-[#0A0A0A]"
                    >
                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <div>
                          <p className="font-display text-base font-semibold text-zinc-900 dark:text-zinc-100">
                            {task.goal}
                          </p>
                          <p className="mt-1 text-xs text-zinc-500 dark:text-zinc-400">
                            <span className="font-mono uppercase text-zinc-900 dark:text-zinc-200">
                              {task.agent.replace('_', ' ')}
                            </span>
                            <span aria-hidden="true"> · </span>
                            <span className="capitalize">{task.status.replace('_', ' ')}</span>
                            <span aria-hidden="true"> · </span>
                            <span className="font-mono tabular-nums">
                              {doneCount}/{task.steps.length} steps
                            </span>
                            <span aria-hidden="true"> · </span>
                            <span className="font-mono tabular-nums">
                              {formatRelativeDay(task.updatedAt)}
                            </span>
                          </p>
                        </div>

                        <div className="flex items-center gap-2 shrink-0">
                          {waitingStep && !emergencyStopActive && (
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={async () => {
                                setBusyTaskId(task.id);
                                try {
                                  await onExecuteAutonomousTask(task.id, waitingStep.id);
                                } finally {
                                  setBusyTaskId(null);
                                }
                              }}
                              className="flex min-h-[34px] items-center gap-1.5 rounded-lg bg-black px-3 py-1 text-xs font-medium text-white hover:bg-neutral-800 dark:bg-white dark:text-black dark:hover:bg-zinc-200 disabled:opacity-50"
                            >
                              <Play className="h-3.5 w-3.5" />
                              <span>{isBusy ? 'Running…' : 'Approve & Run Step'}</span>
                            </button>
                          )}

                          {!waitingStep && pendingStep && task.status !== 'cancelled' && !emergencyStopActive && (
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={async () => {
                                setBusyTaskId(task.id);
                                try {
                                  await onExecuteAutonomousTask(task.id);
                                } finally {
                                  setBusyTaskId(null);
                                }
                              }}
                              className="flex min-h-[34px] items-center gap-1.5 rounded-lg bg-black px-3 py-1 text-xs font-medium text-white hover:bg-neutral-800 dark:bg-white dark:text-black dark:hover:bg-zinc-200 disabled:opacity-50"
                            >
                              <Play className="h-3.5 w-3.5" />
                              <span>{isBusy ? 'Running…' : 'Execute'}</span>
                            </button>
                          )}

                          {task.status !== 'completed' && task.status !== 'cancelled' && (
                            <button
                              type="button"
                              onClick={() => onCancelAutonomousTask(task.id)}
                              className="flex min-h-[34px] items-center gap-1 rounded-lg border border-zinc-300 px-2.5 py-1 text-xs text-zinc-700 hover:bg-zinc-100 dark:border-zinc-700 dark:text-zinc-300 dark:hover:bg-zinc-800"
                            >
                              <Square className="h-3 w-3" />
                              <span>Cancel</span>
                            </button>
                          )}

                          <button
                            type="button"
                            onClick={() => onDeleteAutonomousTask(task.id)}
                            aria-label="Delete workflow"
                            className="flex h-8 w-8 items-center justify-center rounded-lg text-zinc-400 hover:bg-zinc-100 hover:text-red-500 dark:hover:bg-zinc-800 dark:hover:text-red-400"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </div>

                      <div className="mt-4 divide-y divide-zinc-200/70 rounded-lg border border-zinc-200 dark:divide-zinc-800 dark:border-zinc-800">
                        {task.steps.map((step, sIdx) => (
                          <div key={step.id} className="px-3.5 py-2.5 text-xs">
                            <div className="flex items-center justify-between gap-3">
                              <span className="font-medium text-zinc-900 dark:text-zinc-100">
                                <span className="mr-2 font-mono tabular-nums text-zinc-400">
                                  {String(sIdx + 1).padStart(2, '0')}.
                                </span>
                                {step.title}
                              </span>
                              <span
                                className={`font-mono capitalize ${
                                  step.status === 'completed'
                                    ? 'text-emerald-500'
                                    : step.status === 'failed'
                                      ? 'text-red-500'
                                      : step.status === 'awaiting_approval'
                                        ? 'text-amber-500'
                                        : 'text-zinc-500'
                                }`}
                              >
                                {step.status.replace('_', ' ')}
                              </span>
                            </div>
                            {step.output && (
                              <p className="mt-1.5 whitespace-pre-wrap font-mono text-[11px] leading-relaxed text-zinc-500 dark:text-zinc-400">
                                {step.output}
                              </p>
                            )}
                          </div>
                        ))}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        ) : (
          <div className="space-y-6">
            <form
              onSubmit={handleQuickTask}
              className="rounded-xl border border-zinc-200 bg-white p-4 dark:border-zinc-800 dark:bg-[#0A0A0A]"
            >
              <div className="flex flex-col gap-3 sm:flex-row">
                <input
                  type="text"
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="Add a personal task or reminder…"
                  className="min-h-[40px] flex-1 rounded-lg border border-zinc-200 bg-zinc-50 px-3 text-sm text-zinc-900 placeholder:text-zinc-400 focus:border-black focus:outline-none dark:focus:border-white dark:border-zinc-700 dark:bg-[#111111] dark:text-zinc-100"
                />
                <input
                  type="text"
                  value={dueLabel}
                  onChange={(e) => setDueLabel(e.target.value)}
                  placeholder="Due (e.g., Today)"
                  className="min-h-[40px] w-full rounded-lg border border-zinc-200 bg-zinc-50 px-3 text-sm text-zinc-900 sm:w-36 dark:border-zinc-700 dark:bg-[#111111] dark:text-zinc-100"
                />
                <select
                  value={priority}
                  onChange={(e) => setPriority(e.target.value as TaskItem['priority'])}
                  className="min-h-[40px] rounded-lg border border-zinc-200 bg-zinc-50 px-3 text-sm text-zinc-800 dark:border-zinc-700 dark:bg-[#111111] dark:text-zinc-200"
                >
                  <option value="normal">Normal</option>
                  <option value="high">High priority</option>
                </select>
                <button
                  type="submit"
                  disabled={!title.trim()}
                  className="flex min-h-[40px] items-center justify-center gap-1.5 rounded-lg bg-black px-4 py-2 text-sm font-medium text-white hover:bg-neutral-800 dark:bg-white dark:text-black dark:hover:bg-zinc-200 disabled:opacity-45 whitespace-nowrap shrink-0"
                >
                  <Plus className="h-4 w-4" />
                  <span>Add Task</span>
                </button>
              </div>
            </form>

            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex w-fit items-center gap-1 rounded-lg bg-zinc-100 p-1 dark:bg-[#0A0A0A]">
                {(['open', 'completed', 'all'] as const).map((tab) => (
                  <button
                    key={tab}
                    type="button"
                    onClick={() => setFilter(tab)}
                    className={`rounded-md px-3 py-1.5 text-xs font-medium capitalize ${
                      filter === tab
                        ? 'bg-white text-zinc-900 shadow-xs dark:bg-zinc-800 dark:text-zinc-100'
                        : 'text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100'
                    }`}
                  >
                    {tab}
                  </button>
                ))}
              </div>

              <div className="relative w-full sm:w-64">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-zinc-400" />
                <input
                  type="search"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Filter checklist…"
                  className="min-h-[38px] w-full rounded-lg border border-zinc-200 bg-white pl-8 pr-3 text-sm text-zinc-900 dark:border-zinc-800 dark:bg-[#0A0A0A] dark:text-zinc-100"
                />
              </div>
            </div>

            {filteredTasks.length === 0 ? (
              <div className="flex flex-col items-center justify-center rounded-xl border border-zinc-200 bg-white px-6 py-14 text-center dark:border-zinc-800 dark:bg-[#0A0A0A]">
                <CheckSquare className="h-7 w-7 text-zinc-400" />
                <p className="mt-3 font-display text-base font-medium text-zinc-900 dark:text-zinc-100">
                  No checklist items in this view
                </p>
              </div>
            ) : (
              <div className="divide-y divide-zinc-200 rounded-xl border border-zinc-200 bg-white dark:divide-zinc-800 dark:border-zinc-800 dark:bg-[#0A0A0A]">
                {filteredTasks.map((task) => (
                  <div
                    key={task.id}
                    className="flex min-h-[48px] items-center justify-between gap-4 px-4 py-3"
                  >
                    <div className="flex min-w-0 flex-1 items-start gap-3">
                      <button
                        type="button"
                        onClick={() => onToggleTask(task)}
                        aria-label={task.completed ? 'Mark open' : 'Mark complete'}
                        className={`mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded border ${
                          task.completed
                            ? 'border-black bg-black text-white dark:border-white dark:bg-white dark:text-black'
                            : 'border-zinc-300 bg-white dark:border-zinc-600 dark:bg-[#111111]'
                        }`}
                      >
                        {task.completed && <Check className="h-3.5 w-3.5" />}
                      </button>
                      <div className="min-w-0 flex-1">
                        <p
                          className={`text-sm ${
                            task.completed
                              ? 'text-zinc-400 line-through dark:text-zinc-500'
                              : 'text-zinc-900 dark:text-zinc-100'
                          }`}
                        >
                          {task.title}
                        </p>
                        <p className="mt-0.5 text-xs text-zinc-500 dark:text-zinc-400">
                          {task.priority === 'high' && (
                            <>
                              <span className="font-medium text-amber-500">High priority</span>
                              <span aria-hidden="true"> · </span>
                            </>
                          )}
                          {task.dueLabel && (
                            <>
                              <span>Due {task.dueLabel}</span>
                              <span aria-hidden="true"> · </span>
                            </>
                          )}
                          <span className="font-mono tabular-nums">
                            {formatRelativeDay(task.createdAt)}
                          </span>
                        </p>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => onDeleteTask(task.id)}
                      aria-label="Delete task"
                      className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-zinc-400 hover:bg-zinc-100 hover:text-red-500 dark:hover:bg-zinc-800 dark:hover:text-red-400"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
