import { useMemo, useState } from 'react';
import { Brain, Check, Clock, Download, List, Pencil, Plus, Search, Trash2, X } from 'lucide-react';
import { formatRelativeDay } from '../hooks/usePersistentState';
import type { MemoryCategory, MemoryItem } from '../types';

interface MemoryViewProps {
  memoryEnabled: boolean;
  onToggleGlobalMemory: (enabled: boolean) => void;
  memories: MemoryItem[];
  onAddMemory: (content: string, category: MemoryCategory) => void;
  onUpdateMemory: (item: MemoryItem) => void;
  onDeleteMemory: (id: string) => void;
  onExportMemories: () => void;
}

const MEMORY_CATEGORIES: Array<{ id: 'all' | MemoryCategory; label: string }> = [
  { id: 'all', label: 'All' },
  { id: 'preferences', label: 'Preferences' },
  { id: 'projects', label: 'Projects' },
  { id: 'conversations', label: 'Conversations' },
  { id: 'user_info', label: 'Approved Info' },
  { id: 'ongoing_tasks', label: 'Ongoing Tasks' },
  { id: 'frequent_commands', label: 'Commands' },
  { id: 'dev_history', label: 'Dev History' },
];

const CATEGORY_LABELS: Record<MemoryCategory, string> = {
  preferences: 'Personal preference',
  projects: 'Project',
  conversations: 'Important conversation',
  user_info: 'User-approved info',
  ongoing_tasks: 'Ongoing task',
  frequent_commands: 'Frequent command',
  dev_history: 'Development history',
};

export function MemoryView({
  memoryEnabled,
  onToggleGlobalMemory,
  memories,
  onAddMemory,
  onUpdateMemory,
  onDeleteMemory,
  onExportMemories,
}: MemoryViewProps) {
  const [content, setContent] = useState('');
  const [category, setCategory] = useState<MemoryCategory>('preferences');
  const [filter, setFilter] = useState<'all' | MemoryCategory>('all');
  const [viewMode, setViewMode] = useState<'list' | 'timeline'>('list');
  const [search, setSearch] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editDraft, setEditDraft] = useState('');
  const [editCategory, setEditCategory] = useState<MemoryCategory>('preferences');

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return memories.filter((item) => {
      if (filter !== 'all' && item.category !== filter) return false;
      if (q && !item.content.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [memories, filter, search]);

  const timelineGroups = useMemo(() => {
    const groups = new Map<string, MemoryItem[]>();
    for (const item of filtered) {
      const day = new Date(item.updatedAt).toLocaleDateString([], {
        weekday: 'short',
        month: 'short',
        day: 'numeric',
        year: 'numeric',
      });
      const existing = groups.get(day) || [];
      existing.push(item);
      groups.set(day, existing);
    }
    return Array.from(groups.entries());
  }, [filtered]);

  const activeCount = memories.filter((m) => m.active && m.approved).length;

  const handleAdd = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = content.trim();
    if (!trimmed) return;
    onAddMemory(trimmed, category);
    setContent('');
  };

  const renderMemoryRow = (item: MemoryItem) => (
    <div key={item.id} className="px-4 py-3.5">
      {editingId === item.id ? (
        <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center">
          <input
            type="text"
            value={editDraft}
            onChange={(e) => setEditDraft(e.target.value)}
            className="min-h-[38px] flex-1 rounded-lg border border-zinc-300 bg-zinc-50 px-3 text-sm text-zinc-900 focus:border-black focus:outline-none dark:border-neutral-700 dark:bg-[#111111] dark:text-zinc-100 dark:focus:border-white"
          />
          <select
            value={editCategory}
            onChange={(e) => setEditCategory(e.target.value as MemoryCategory)}
            className="min-h-[38px] rounded-lg border border-zinc-300 bg-zinc-50 px-2.5 text-xs text-zinc-800 dark:border-neutral-700 dark:bg-[#111111] dark:text-zinc-200"
          >
            {MEMORY_CATEGORIES.filter((c) => c.id !== 'all').map((c) => (
              <option key={c.id} value={c.id}>
                {c.label}
              </option>
            ))}
          </select>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => {
                if (!editDraft.trim()) return;
                onUpdateMemory({
                  ...item,
                  content: editDraft.trim(),
                  category: editCategory,
                  updatedAt: Date.now(),
                });
                setEditingId(null);
              }}
              aria-label="Save edit"
              className="flex h-9 w-9 items-center justify-center rounded-lg bg-black text-white hover:bg-neutral-800 dark:bg-white dark:text-black dark:hover:bg-zinc-200"
            >
              <Check className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={() => setEditingId(null)}
              aria-label="Cancel edit"
              className="flex h-9 w-9 items-center justify-center rounded-lg border border-zinc-300 text-zinc-500 hover:bg-zinc-100 dark:border-zinc-700 dark:hover:bg-zinc-800"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>
      ) : (
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="min-w-0 flex-1">
            <p
              className={`text-sm leading-relaxed ${
                item.active
                  ? 'text-zinc-900 dark:text-zinc-100'
                  : 'text-zinc-400 line-through dark:text-zinc-500'
              }`}
            >
              {item.content}
            </p>
            <p className="mt-1 text-xs text-zinc-500 dark:text-zinc-400">
              <span>{CATEGORY_LABELS[item.category]}</span>
              <span aria-hidden="true"> · </span>
              <span className="font-mono tabular-nums">
                {formatRelativeDay(item.updatedAt)}
              </span>
              <span aria-hidden="true"> · </span>
              <span>{item.active ? 'Active' : 'Paused'}</span>
            </p>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() =>
                onUpdateMemory({
                  ...item,
                  active: !item.active,
                  updatedAt: Date.now(),
                })
              }
              className="min-h-[34px] rounded-lg border border-zinc-200 px-3 py-1 text-xs font-medium text-zinc-700 hover:bg-zinc-50 dark:border-zinc-700 dark:text-zinc-300 dark:hover:bg-zinc-800 whitespace-nowrap"
            >
              {item.active ? 'Pause' : 'Enable'}
            </button>
            <button
              type="button"
              onClick={() => {
                setEditingId(item.id);
                setEditDraft(item.content);
                setEditCategory(item.category);
              }}
              aria-label="Edit memory"
              className="flex h-9 w-9 items-center justify-center rounded-lg text-zinc-400 hover:bg-zinc-100 hover:text-zinc-900 dark:hover:bg-zinc-800 dark:hover:text-zinc-100"
            >
              <Pencil className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={() => onDeleteMemory(item.id)}
              aria-label="Delete memory"
              className="flex h-9 w-9 items-center justify-center rounded-lg text-zinc-400 hover:bg-zinc-100 hover:text-red-500 dark:hover:bg-zinc-800 dark:hover:text-red-400"
            >
              <Trash2 className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      )}
    </div>
  );

  return (
    <div className="h-full overflow-y-auto px-4 py-8 sm:px-8">
      <div className="mx-auto w-full max-w-4xl space-y-6">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h1 className="font-display text-2xl font-semibold tracking-tight text-zinc-900 dark:text-zinc-50">
              Memory & Timeline
            </h1>
            <p className="mt-1 text-sm text-zinc-600 dark:text-zinc-400">
              Indexed in SQLite with vector recall.{' '}
              <span className="font-mono tabular-nums text-zinc-500">
                {activeCount} active · {memories.length} total
              </span>
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={onExportMemories}
              className="flex min-h-[38px] items-center gap-1.5 rounded-lg border border-zinc-200 bg-white px-3 py-1.5 text-xs font-medium text-zinc-700 hover:bg-zinc-50 dark:border-neutral-800 dark:bg-[#111111] dark:text-zinc-200 dark:hover:bg-neutral-900 whitespace-nowrap"
            >
              <Download className="h-3.5 w-3.5" />
              <span>Export</span>
            </button>

            <button
              type="button"
              onClick={() => onToggleGlobalMemory(!memoryEnabled)}
              className={`min-h-[38px] rounded-lg border px-3.5 py-1.5 text-xs font-medium whitespace-nowrap ${
                memoryEnabled
                  ? 'border-zinc-200 bg-white text-zinc-800 hover:bg-zinc-50 dark:border-neutral-800 dark:bg-[#111111] dark:text-zinc-200 dark:hover:bg-neutral-900'
                  : 'border-amber-500/40 bg-amber-500/10 text-amber-500'
              }`}
            >
              {memoryEnabled ? 'Memory: Enabled' : 'Memory: Disabled'}
            </button>
          </div>
        </div>

        <form
          onSubmit={handleAdd}
          className="rounded-xl border border-zinc-200 bg-white p-4 dark:border-neutral-800 dark:bg-[#0A0A0A]"
        >
          <div className="flex flex-col gap-3 sm:flex-row">
            <input
              type="text"
              value={content}
              onChange={(e) => setContent(e.target.value)}
              placeholder="Store project context, personal preference, or dev history…"
              className="min-h-[40px] flex-1 rounded-lg border border-zinc-200 bg-zinc-50 px-3 text-sm text-zinc-900 placeholder:text-zinc-400 focus:border-black focus:outline-none dark:border-neutral-700 dark:bg-[#111111] dark:text-zinc-100 dark:focus:border-white"
            />
            <select
              value={category}
              onChange={(e) => setCategory(e.target.value as MemoryCategory)}
              aria-label="Memory category"
              className="min-h-[40px] rounded-lg border border-zinc-200 bg-zinc-50 px-3 text-sm text-zinc-800 focus:border-black focus:outline-none dark:border-neutral-700 dark:bg-[#111111] dark:text-zinc-200 dark:focus:border-white"
            >
              {MEMORY_CATEGORIES.filter((c) => c.id !== 'all').map((c) => (
                <option key={c.id} value={c.id}>
                  {c.label}
                </option>
              ))}
            </select>
            <button
              type="submit"
              disabled={!content.trim()}
              className="flex min-h-[40px] items-center justify-center gap-1.5 rounded-lg bg-black px-4 py-2 text-sm font-medium text-white hover:bg-neutral-800 disabled:opacity-45 dark:bg-white dark:text-black dark:hover:bg-zinc-200 whitespace-nowrap shrink-0"
            >
              <Plus className="h-4 w-4" />
              <span>Save Memory</span>
            </button>
          </div>
        </form>

        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex flex-wrap items-center gap-1 rounded-lg bg-zinc-100 p-1 dark:bg-[#0A0A0A] border border-transparent dark:border-neutral-800">
            {MEMORY_CATEGORIES.map((cat) => (
              <button
                key={cat.id}
                type="button"
                onClick={() => setFilter(cat.id)}
                className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                  filter === cat.id
                    ? 'bg-white text-zinc-900 shadow-xs dark:bg-zinc-800 dark:text-zinc-100'
                    : 'text-zinc-600 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100'
                }`}
              >
                {cat.label}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-2">
            <div className="flex items-center rounded-lg bg-zinc-100 p-0.5 dark:bg-[#0A0A0A] border border-transparent dark:border-neutral-800">
              <button
                type="button"
                onClick={() => setViewMode('list')}
                className={`flex items-center gap-1 rounded-md px-2.5 py-1 text-xs font-medium ${
                  viewMode === 'list'
                    ? 'bg-white text-zinc-900 shadow-xs dark:bg-zinc-800 dark:text-zinc-100'
                    : 'text-zinc-500'
                }`}
              >
                <List className="h-3.5 w-3.5" />
                <span>List</span>
              </button>
              <button
                type="button"
                onClick={() => setViewMode('timeline')}
                className={`flex items-center gap-1 rounded-md px-2.5 py-1 text-xs font-medium ${
                  viewMode === 'timeline'
                    ? 'bg-white text-zinc-900 shadow-xs dark:bg-zinc-800 dark:text-zinc-100'
                    : 'text-zinc-500'
                }`}
              >
                <Clock className="h-3.5 w-3.5" />
                <span>Timeline</span>
              </button>
            </div>

            <div className="relative w-48 sm:w-56">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-zinc-400" />
              <input
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search memories…"
                className="min-h-[36px] w-full rounded-lg border border-zinc-200 bg-white pl-8 pr-3 text-xs text-zinc-900 placeholder:text-zinc-400 focus:border-black focus:outline-none dark:border-neutral-800 dark:bg-[#0A0A0A] dark:text-zinc-100 dark:focus:border-white"
              />
            </div>
          </div>
        </div>

        {filtered.length === 0 ? (
          <div className="flex flex-col items-center justify-center rounded-xl border border-zinc-200 bg-white px-6 py-14 text-center dark:border-neutral-800 dark:bg-[#0A0A0A]">
            <Brain className="h-7 w-7 text-zinc-400" />
            <p className="mt-3 font-display text-base font-medium text-zinc-900 dark:text-zinc-100">
              {memories.length === 0 ? 'No memories stored yet' : 'No matching memories'}
            </p>
            <p className="mt-1 max-w-md text-sm text-zinc-500 dark:text-zinc-400">
              Add preferences, projects, or dev history above. Every memory is stored in SQLite
              and controlled by you.
            </p>
          </div>
        ) : viewMode === 'timeline' ? (
          <div className="space-y-6">
            {timelineGroups.map(([day, items]) => (
              <div key={day} className="space-y-2">
                <h2 className="font-mono text-xs font-medium text-zinc-500 dark:text-zinc-400">
                  {day} · {items.length} item{items.length === 1 ? '' : 's'}
                </h2>
                <div className="divide-y divide-zinc-200 rounded-xl border border-zinc-200 bg-white dark:divide-zinc-800 dark:border-neutral-800 dark:bg-[#0A0A0A]">
                  {items.map(renderMemoryRow)}
                </div>
              </div>
            ))}
          </div>
        ) : (
          <div className="divide-y divide-zinc-200 rounded-xl border border-zinc-200 bg-white dark:divide-zinc-800 dark:border-neutral-800 dark:bg-[#0A0A0A]">
            {filtered.map(renderMemoryRow)}
          </div>
        )}
      </div>
    </div>
  );
}
