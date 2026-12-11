import { useMemo, useState } from 'react';
import {
  Activity,
  BookOpen,
  Brain,
  CheckSquare,
  Code2,
  Home,
  LogOut,
  Mic,
  Moon,
  Pin,
  PinOff,
  Plus,
  Search,
  Settings,
  Shield,
  Sun,
  Trash2,
  User,
  X,
} from 'lucide-react';
import { formatRelativeDay } from '../hooks/usePersistentState';
import type { Conversation, WorkspaceView } from '../types';
import { PWAInstallButton } from './PWAInstallButton';

interface SidebarProps {
  activeView: WorkspaceView;
  onSelectView: (view: WorkspaceView) => void;
  conversations: Conversation[];
  activeConversationId: string;
  onSelectConversation: (id: string) => void;
  onNewChat: () => void;
  onTogglePinConversation: (id: string) => void;
  onDeleteConversation: (id: string) => void;
  memoryCount: number;
  openTaskCount: number;
  documentCount: number;
  userName: string;
  userEmail?: string;
  isAuthorMode?: boolean;
  onSignOut?: () => void;
  online: boolean;
  theme: 'light' | 'dark';
  onToggleTheme: () => void;
  mobileOpen: boolean;
  onCloseMobile: () => void;
}

export function Sidebar({
  activeView,
  onSelectView,
  conversations,
  activeConversationId,
  onSelectConversation,
  onNewChat,
  onTogglePinConversation,
  onDeleteConversation,
  memoryCount,
  openTaskCount,
  documentCount,
  userName,
  userEmail,
  isAuthorMode = false,
  onSignOut,
  online,
  theme,
  onToggleTheme,
  mobileOpen,
  onCloseMobile,
}: SidebarProps) {
  const [searchQuery, setSearchQuery] = useState('');

  const filteredConversations = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return conversations;
    return conversations.filter(
      (c) =>
        c.title.toLowerCase().includes(q) ||
        c.messages.some((m) => m.text.toLowerCase().includes(q))
    );
  }, [conversations, searchQuery]);

  const pinnedConversations = filteredConversations.filter((c) => c.pinned);
  const recentConversations = filteredConversations.filter((c) => !c.pinned);

  const navItems: Array<{
    id: WorkspaceView;
    label: string;
    icon: typeof Home;
    count?: number;
  }> = [
    { id: 'chat', label: 'Home', icon: Home },
    { id: 'memory', label: 'Memory', icon: Brain, count: memoryCount },
    { id: 'knowledge', label: 'Knowledge', icon: BookOpen, count: documentCount },
    { id: 'tasks', label: 'Command Centre', icon: CheckSquare, count: openTaskCount },
    { id: 'developer', label: 'Developer Workshop', icon: Code2 },
    { id: 'monitor', label: 'System Telemetry', icon: Activity },
    { id: 'voice', label: 'Voice', icon: Mic },
    ...(isAuthorMode
      ? [{ id: 'author' as const, label: 'Author Console', icon: Shield }]
      : []),
    { id: 'settings', label: 'Settings', icon: Settings },
  ];

  const renderConversationRow = (conv: Conversation) => {
    const isSelected = activeView === 'chat' && conv.id === activeConversationId;
    return (
      <div
        key={conv.id}
        className={`group flex items-center gap-1 rounded-lg transition-colors ${
          isSelected
            ? 'bg-zinc-200/85 dark:bg-white/10'
            : 'hover:bg-zinc-200/50 dark:hover:bg-white/5'
        }`}
      >
        <button
          type="button"
          onClick={() => {
            onSelectConversation(conv.id);
            onSelectView('chat');
            onCloseMobile();
          }}
          className="flex min-w-0 flex-1 items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-left focus-visible:outline-2 focus-visible:outline-black dark:focus-visible:outline-white"
        >
          <span className="min-w-0 truncate text-xs font-medium text-zinc-800 dark:text-zinc-200">
            {conv.title || 'New Conversation'}
          </span>
          <span className="shrink-0 font-mono text-[10px] tabular-nums text-zinc-400 dark:text-zinc-500">
            {formatRelativeDay(conv.updatedAt)}
          </span>
        </button>

        <div className="mr-1 flex items-center opacity-75 transition-opacity lg:opacity-0 lg:group-hover:opacity-100 focus-within:opacity-100">
          <button
            type="button"
            onClick={() => onTogglePinConversation(conv.id)}
            aria-label={conv.pinned ? `Unpin ${conv.title}` : `Pin ${conv.title}`}
            className="flex h-6 w-6 items-center justify-center rounded-md text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100"
          >
            {conv.pinned ? <PinOff className="h-3 w-3" /> : <Pin className="h-3 w-3" />}
          </button>

          {conversations.length > 1 && (
            <button
              type="button"
              onClick={() => onDeleteConversation(conv.id)}
              aria-label={`Delete ${conv.title}`}
              className="flex h-6 w-6 items-center justify-center rounded-md text-zinc-400 hover:text-red-500 dark:hover:text-red-400"
            >
              <Trash2 className="h-3 w-3" />
            </button>
          )}
        </div>
      </div>
    );
  };

  const sidebarContent = (
    <aside className="flex h-full w-[268px] shrink-0 flex-col border-r border-zinc-200 bg-zinc-50 dark:border-neutral-800 dark:bg-black">
      {/* ATHZ Crest Brand Zone */}
      <div className="flex items-center justify-between gap-2 px-4 pt-4 pb-3">
        <button
          type="button"
          onClick={() => {
            onNewChat();
            onCloseMobile();
          }}
          className="flex min-w-0 items-center gap-3 rounded-lg text-left focus-visible:outline-2 focus-visible:outline-black dark:focus-visible:outline-white"
        >
          <span
            aria-hidden="true"
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-zinc-300 bg-black text-white dark:border-neutral-700 dark:bg-[#111111]"
          >
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none">
              <defs>
                <linearGradient id="athzSideGrad" x1="3" y1="3" x2="21" y2="21">
                  <stop offset="0%" stopColor="#FFFFFF" />
                  <stop offset="100%" stopColor="#A1A1AA" />
                </linearGradient>
              </defs>
              <path
                d="M12 3L20 19H15.8L12 11.2L8.2 19H4L12 3Z"
                stroke="url(#athzSideGrad)"
                strokeWidth="1.6"
                strokeLinejoin="round"
              />
              <path
                d="M8.8 15.5H15.2"
                stroke="url(#athzSideGrad)"
                strokeWidth="1.5"
                strokeLinecap="round"
              />
            </svg>
          </span>
          <span className="min-w-0">
            <span className="block font-display text-base font-semibold tracking-wider text-zinc-900 dark:text-zinc-50 whitespace-nowrap">
              Athzu
            </span>
            <span className="block truncate text-[10px] text-zinc-500 dark:text-zinc-400">
              By ATHZ Intelligence
            </span>
          </span>
        </button>

        <button
          type="button"
          onClick={onCloseMobile}
          aria-label="Close navigation"
          className="flex h-8 w-8 items-center justify-center rounded-lg text-zinc-500 hover:bg-zinc-200/60 hover:text-zinc-900 lg:hidden dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-100"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      {/* Primary Action + Search */}
      <div className="space-y-2 px-3.5 pb-3">
        <button
          type="button"
          onClick={() => {
            onNewChat();
            onCloseMobile();
          }}
          className="flex min-h-[38px] w-full items-center justify-center gap-2 rounded-xl bg-black px-3.5 py-2 text-xs font-medium text-white transition-colors hover:bg-neutral-800 dark:bg-white dark:text-black dark:hover:bg-zinc-200 whitespace-nowrap shrink-0"
        >
          <Plus className="h-3.5 w-3.5 shrink-0" />
          <span>New Conversation</span>
        </button>

        <div className="relative">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-zinc-400" />
          <input
            type="search"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search recent chats…"
            className="min-h-[38px] sm:min-h-[32px] w-full rounded-lg border border-zinc-200 bg-white pl-8 pr-2.5 text-base sm:text-xs text-zinc-900 placeholder:text-zinc-400 focus:border-black focus:outline-none dark:border-neutral-800 dark:bg-[#0A0A0A] dark:text-zinc-100 dark:placeholder:text-zinc-500 dark:focus:border-white"
          />
        </div>
      </div>

      {/* Navigation Modules */}
      <nav aria-label="ATHZ Ecosystem Modules" className="px-3 space-y-0.5">
        {navItems.map((item) => {
          const Icon = item.icon;
          const active = activeView === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => {
                onSelectView(item.id);
                onCloseMobile();
              }}
              className={`flex min-h-[36px] w-full items-center justify-between gap-2.5 rounded-lg px-2.5 py-1.5 text-[13px] font-medium transition-colors whitespace-nowrap ${
                active
                  ? 'border border-zinc-300/80 bg-zinc-200/70 text-zinc-950 dark:border-white/15 dark:bg-white/[0.08] dark:text-white'
                  : 'border border-transparent text-zinc-600 hover:bg-zinc-200/45 hover:text-zinc-900 dark:text-zinc-400 dark:hover:bg-white/[0.04] dark:hover:text-zinc-100'
              }`}
            >
              <span className="flex min-w-0 items-center gap-2.5">
                <Icon className={`h-4 w-4 shrink-0 ${active ? 'text-black dark:text-white' : ''}`} />
                <span className="truncate">{item.label}</span>
              </span>
              {typeof item.count === 'number' && item.count > 0 && (
                <span className="font-mono text-[11px] tabular-nums text-zinc-500 dark:text-zinc-400">
                  {item.count}
                </span>
              )}
            </button>
          );
        })}
      </nav>

      {/* Recent Chats */}
      <div className="mt-3 flex min-h-0 flex-1 flex-col border-t border-zinc-200/80 pt-3 dark:border-neutral-800">
        <div className="flex-1 overflow-y-auto px-3 pb-3 space-y-3">
          {pinnedConversations.length > 0 && (
            <div>
              <p className="px-2.5 pb-1 text-[11px] font-medium text-zinc-500 dark:text-zinc-400">
                Pinned
              </p>
              <div className="space-y-0.5">
                {pinnedConversations.map(renderConversationRow)}
              </div>
            </div>
          )}

          <div>
            <p className="px-2.5 pb-1 text-[11px] font-medium text-zinc-500 dark:text-zinc-400">
              Recent Chats
            </p>
            {recentConversations.length === 0 && pinnedConversations.length === 0 ? (
              <p className="px-2.5 py-2 text-xs text-zinc-400 dark:text-zinc-500">
                No matching chats.
              </p>
            ) : (
              <div className="space-y-0.5">
                {recentConversations.map(renderConversationRow)}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Footer User Card */}
      <div className="border-t border-zinc-200 p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] space-y-2 dark:border-neutral-800">
        <div className="flex items-center justify-between gap-1.5 rounded-xl border border-zinc-200 bg-white px-2.5 py-2 dark:border-neutral-800 dark:bg-[#0A0A0A]">
          <button
            type="button"
            onClick={() => {
              onSelectView('profile');
              onCloseMobile();
            }}
            className="flex min-w-0 flex-1 items-center gap-2.5 text-left"
          >
            <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-zinc-300 bg-zinc-100 text-zinc-900 dark:border-neutral-700 dark:bg-[#161616] dark:text-zinc-100">
              <User className="h-4 w-4" />
            </span>
            <span className="min-w-0">
              <span className="block truncate text-xs font-semibold text-zinc-900 dark:text-zinc-100">
                {userName || 'Your Profile'}
                {isAuthorMode ? ' · Author' : ''}
              </span>
              <span className="block truncate text-[10px] text-zinc-500 dark:text-zinc-400">
                {userEmail || (online ? 'Online' : 'Offline')}
              </span>
            </span>
          </button>

          <button
            type="button"
            onClick={onToggleTheme}
            aria-label={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-zinc-500 transition-colors hover:bg-zinc-100 hover:text-zinc-900 dark:text-zinc-400 dark:hover:bg-neutral-800 dark:hover:text-zinc-100"
          >
            {theme === 'dark' ? <Sun className="h-3.5 w-3.5" /> : <Moon className="h-3.5 w-3.5" />}
          </button>

          {onSignOut && (
            <button
              type="button"
              onClick={onSignOut}
              title="Sign out"
              aria-label="Sign out"
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-zinc-500 transition-colors hover:bg-zinc-100 hover:text-red-500 dark:text-zinc-400 dark:hover:bg-neutral-800 dark:hover:text-red-400"
            >
              <LogOut className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
        <PWAInstallButton className="flex min-h-[36px] w-full items-center justify-center gap-2 rounded-xl border border-zinc-200 bg-white px-3 text-xs font-medium text-zinc-800 hover:bg-zinc-100 dark:border-neutral-800 dark:bg-[#0A0A0A] dark:text-zinc-200 dark:hover:bg-neutral-900" />
      </div>
    </aside>
  );

  return (
    <>
      <div className="hidden h-full lg:flex">{sidebarContent}</div>
      {mobileOpen && (
        <div className="fixed inset-0 z-50 flex lg:hidden">
          <div
            className="fixed inset-0 bg-black/60 backdrop-blur-[1px]"
            onClick={onCloseMobile}
            aria-hidden="true"
          />
          <div className="relative z-10 flex h-full">{sidebarContent}</div>
        </div>
      )}
    </>
  );
}
