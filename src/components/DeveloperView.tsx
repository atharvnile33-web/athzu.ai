import { useEffect, useState } from 'react';
import { Code2, FileCode, Folder, Play, Plus, Save, Terminal, Trash2 } from 'lucide-react';
import { authFetch } from '../lib/firebase';
import type { WorkspaceFileEntry } from '../types';

interface DeveloperViewProps {
  emergencyStopActive: boolean;
  onRefreshAudit: () => void;
  onAskSakhiCode: (prompt: string) => void;
}

export function DeveloperView({
  emergencyStopActive,
  onRefreshAudit,
  onAskSakhiCode,
}: DeveloperViewProps) {
  const [files, setFiles] = useState<WorkspaceFileEntry[]>([]);
  const [selectedPath, setSelectedPath] = useState<string>('');
  const [editorText, setEditorText] = useState<string>('');
  const [dirty, setDirty] = useState(false);

  const [newProjectName, setNewProjectName] = useState('');
  const [template, setTemplate] = useState<'python' | 'esp32' | 'arduino' | 'matlab'>('python');
  const [newFilePath, setNewFilePath] = useState('');

  const [command, setCommand] = useState('python3 --version');
  const [cmdOutput, setCmdOutput] = useState<string>('');
  const [runningCmd, setRunningCmd] = useState(false);
  const [statusNote, setStatusNote] = useState<string | null>(null);

  const loadFiles = async () => {
    const res = await authFetch('/api/workspace/files');
    if (res.ok) {
      const data = (await res.json()) as { files: WorkspaceFileEntry[] };
      setFiles(data.files || []);
    }
  };

  useEffect(() => {
    loadFiles();
  }, []);

  const openFile = async (relPath: string) => {
    const res = await authFetch(`/api/workspace/file?path=${encodeURIComponent(relPath)}`);
    if (res.ok) {
      const data = (await res.json()) as { content: string };
      setSelectedPath(relPath);
      setEditorText(data.content);
      setDirty(false);
    }
  };

  const handleSaveFile = async () => {
    if (!selectedPath) return;
    setStatusNote(null);
    const res = await authFetch('/api/workspace/file', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ path: selectedPath, content: editorText }),
    });
    const data = (await res.json()) as { files?: WorkspaceFileEntry[]; error?: string };
    if (res.ok) {
      if (data.files) setFiles(data.files);
      setDirty(false);
      setStatusNote(`Saved ${selectedPath}`);
      onRefreshAudit();
    } else {
      setStatusNote(data.error || 'Save failed');
    }
  };

  const handleScaffold = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newProjectName.trim()) return;
    setStatusNote(null);
    const res = await authFetch('/api/workspace/scaffold', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ projectName: newProjectName.trim(), template }),
    });
    const data = (await res.json()) as {
      created?: string[];
      files?: WorkspaceFileEntry[];
      error?: string;
    };
    if (res.ok) {
      setFiles(data.files || []);
      setNewProjectName('');
      setStatusNote(`Created ${data.created?.join(', ')}`);
      if (data.created?.[0]) openFile(data.created[0]);
      onRefreshAudit();
    } else {
      setStatusNote(data.error || 'Scaffold failed');
    }
  };

  const handleCreateFile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newFilePath.trim()) return;
    const res = await authFetch('/api/workspace/file', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ path: newFilePath.trim(), content: '' }),
    });
    const data = (await res.json()) as { files?: WorkspaceFileEntry[]; error?: string };
    if (res.ok) {
      setFiles(data.files || []);
      const target = newFilePath.trim();
      setNewFilePath('');
      openFile(target);
      onRefreshAudit();
    } else {
      setStatusNote(data.error || 'Unable to create file');
    }
  };

  const handleDeleteEntry = async (relPath: string) => {
    const res = await authFetch(`/api/workspace/file?path=${encodeURIComponent(relPath)}`, {
      method: 'DELETE',
    });
    const data = (await res.json()) as { files?: WorkspaceFileEntry[]; error?: string };
    if (res.ok) {
      setFiles(data.files || []);
      if (selectedPath === relPath) {
        setSelectedPath('');
        setEditorText('');
      }
      onRefreshAudit();
    } else {
      setStatusNote(data.error || 'Delete failed');
    }
  };

  const handleRunCommand = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!command.trim() || runningCmd) return;
    setRunningCmd(true);
    setCmdOutput('');
    try {
      const res = await authFetch('/api/workspace/run', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ command: command.trim() }),
      });
      const data = (await res.json()) as {
        stdout?: string;
        stderr?: string;
        exitCode?: number;
        files?: WorkspaceFileEntry[];
        error?: string;
      };
      if (res.ok) {
        if (data.files) setFiles(data.files);
        setCmdOutput(
          `[Exit ${data.exitCode ?? 0}]\n${data.stdout || ''}${data.stderr ? `\n${data.stderr}` : ''}`.trim()
        );
        onRefreshAudit();
      } else {
        setCmdOutput(`[Blocked] ${data.error || 'Command failed'}`);
      }
    } finally {
      setRunningCmd(false);
    }
  };

  return (
    <div className="flex h-full min-h-0 flex-col lg:flex-row">
      {/* Left Sandboxed Explorer & Scaffolders */}
      <div className="flex w-full shrink-0 flex-col border-b border-zinc-200 bg-white lg:w-80 lg:border-b-0 lg:border-r dark:border-neutral-800 dark:bg-black">
        <div className="border-b border-zinc-200 px-4 py-3.5 dark:border-neutral-800">
          <h1 className="font-display text-base font-semibold text-zinc-900 dark:text-zinc-100">
            ATHZ Developer Mode
          </h1>
          <p className="mt-0.5 text-xs font-mono text-zinc-500 dark:text-zinc-400">
            Sandbox: athz_workspace/
          </p>
        </div>

        {/* Project Scaffolder */}
        <form
          onSubmit={handleScaffold}
          className="space-y-2 border-b border-zinc-200 p-3.5 dark:border-neutral-800"
        >
          <p className="text-xs font-medium text-zinc-600 dark:text-zinc-400">
            Scaffold Project
          </p>
          <div className="flex gap-2">
            <input
              type="text"
              value={newProjectName}
              onChange={(e) => setNewProjectName(e.target.value)}
              placeholder="Project name…"
              className="min-h-[34px] flex-1 rounded-lg border border-zinc-200 bg-zinc-50 px-2.5 text-xs text-zinc-900 focus:border-black focus:outline-none dark:border-neutral-700 dark:bg-[#0A0A0A] dark:text-zinc-100 dark:focus:border-white"
            />
            <select
              value={template}
              onChange={(e) =>
                setTemplate(e.target.value as 'python' | 'esp32' | 'arduino' | 'matlab')
              }
              aria-label="Project template"
              className="min-h-[34px] rounded-lg border border-zinc-200 bg-zinc-50 px-2 text-xs text-zinc-800 dark:border-neutral-700 dark:bg-[#0A0A0A] dark:text-zinc-200"
            >
              <option value="python">Python</option>
              <option value="esp32">ESP32</option>
              <option value="arduino">Arduino</option>
              <option value="matlab">MATLAB</option>
            </select>
          </div>
          <button
            type="submit"
            disabled={!newProjectName.trim() || emergencyStopActive}
            className="flex min-h-[34px] w-full items-center justify-center gap-1.5 rounded-lg bg-black px-3 text-xs font-medium text-white hover:bg-neutral-800 disabled:opacity-45 dark:bg-white dark:text-black dark:hover:bg-zinc-200"
          >
            <Plus className="h-3.5 w-3.5" />
            <span>Create {template.toUpperCase()} Project</span>
          </button>
        </form>

        {/* New File */}
        <form
          onSubmit={handleCreateFile}
          className="flex gap-1.5 border-b border-zinc-200 p-3 dark:border-zinc-800"
        >
          <input
            type="text"
            value={newFilePath}
            onChange={(e) => setNewFilePath(e.target.value)}
            placeholder="New file (e.g. notes/todo.py)"
            className="min-h-[32px] flex-1 rounded-lg border border-zinc-200 bg-zinc-50 px-2.5 text-xs text-zinc-900 dark:border-neutral-800 dark:bg-[#111111] dark:text-zinc-100"
          />
          <button
            type="submit"
            disabled={!newFilePath.trim() || emergencyStopActive}
            className="rounded-lg border border-zinc-200 px-2.5 text-xs font-medium text-zinc-700 hover:bg-zinc-50 disabled:opacity-45 dark:border-zinc-700 dark:text-zinc-300 dark:hover:bg-zinc-800"
          >
            Add
          </button>
        </form>

        {/* Workspace Tree */}
        <div className="flex-1 overflow-y-auto divide-y divide-zinc-100 dark:divide-zinc-800/60 max-h-56 lg:max-h-none">
          {files.length === 0 ? (
            <div className="p-5 text-center text-xs text-zinc-500 dark:text-zinc-400">
              Workspace is empty. Scaffold a Python, ESP32, Arduino, or MATLAB project above.
            </div>
          ) : (
            files.map((entry) => (
              <div
                key={entry.relativePath}
                className={`group flex items-center justify-between gap-2 px-3 py-2 text-xs ${
                  selectedPath === entry.relativePath
                    ? 'bg-zinc-100 dark:bg-zinc-800/80'
                    : 'hover:bg-zinc-50 dark:hover:bg-zinc-800/40'
                }`}
              >
                <button
                  type="button"
                  disabled={entry.isDirectory}
                  onClick={() => openFile(entry.relativePath)}
                  className="flex min-w-0 flex-1 items-center gap-2 text-left"
                >
                  {entry.isDirectory ? (
                    <Folder className="h-3.5 w-3.5 shrink-0 text-amber-500" />
                  ) : (
                  <FileCode className="h-3.5 w-3.5 shrink-0 text-zinc-700 dark:text-zinc-300" />
                  )}
                  <span className="truncate font-mono text-zinc-800 dark:text-zinc-200">
                    {entry.relativePath}
                  </span>
                </button>
                <button
                  type="button"
                  disabled={emergencyStopActive}
                  onClick={() => handleDeleteEntry(entry.relativePath)}
                  aria-label={`Delete ${entry.relativePath}`}
                  className="opacity-0 group-hover:opacity-100 text-zinc-400 hover:text-red-500 disabled:opacity-30"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            ))
          )}
        </div>
      </div>

      {/* Right Code Editor + Sandboxed Terminal */}
      <div className="flex min-h-0 flex-1 flex-col bg-[#FAFAFA] dark:bg-black">
        {/* Editor Toolbar */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-zinc-200 bg-white px-5 py-3 dark:border-neutral-800 dark:bg-[#0A0A0A]">
          <div className="flex items-center gap-2 text-xs font-mono text-zinc-700 dark:text-zinc-300">
            <Code2 className="h-4 w-4 text-zinc-900 dark:text-zinc-100" />
            <span>{selectedPath || 'Select a file in athz_workspace'}</span>
            {dirty && <span className="text-amber-500">· unsaved</span>}
            {statusNote && <span className="text-emerald-500">· {statusNote}</span>}
          </div>

          {selectedPath && (
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() =>
                  onAskSakhiCode(
                    `Review and explain or improve the file "${selectedPath}" in my workspace:\n\n\`\`\`\n${editorText.slice(
                      0,
                      8000
                    )}\n\`\`\``
                  )
                }
                className="min-h-[34px] rounded-lg border border-zinc-200 px-3 py-1 text-xs font-medium text-zinc-700 hover:bg-zinc-50 dark:border-neutral-700 dark:text-zinc-300 dark:hover:bg-neutral-800"
              >
                Ask Developer
              </button>
              <button
                type="button"
                disabled={!dirty || emergencyStopActive}
                onClick={handleSaveFile}
                className="flex min-h-[34px] items-center gap-1.5 rounded-lg bg-black px-3 py-1 text-xs font-medium text-white hover:bg-neutral-800 disabled:opacity-45 dark:bg-white dark:text-black dark:hover:bg-zinc-200"
              >
                <Save className="h-3.5 w-3.5" />
                <span>Save</span>
              </button>
            </div>
          )}
        </div>

        {/* Editor Area */}
        <div className="min-h-0 flex-1 p-4">
          {selectedPath ? (
            <textarea
              value={editorText}
              onChange={(e) => {
                setEditorText(e.target.value);
                setDirty(true);
              }}
              spellCheck={false}
              className="h-full w-full resize-none rounded-xl border border-zinc-200 bg-white p-4 font-mono text-xs leading-relaxed text-zinc-900 focus:border-black focus:outline-none dark:border-neutral-800 dark:bg-[#0A0A0A] dark:text-zinc-100 dark:focus:border-white"
            />
          ) : (
            <div className="flex h-full flex-col items-center justify-center rounded-xl border border-zinc-200 bg-white p-8 text-center dark:border-neutral-800 dark:bg-[#0A0A0A]">
              <Code2 className="h-8 w-8 text-zinc-400" />
              <p className="mt-3 font-display text-base font-medium text-zinc-900 dark:text-zinc-100">
                Sandboxed Code & Hardware Workspace
              </p>
              <p className="mt-1 max-w-md text-xs leading-relaxed text-zinc-500 dark:text-zinc-400">
                Create Python, ESP32, Arduino, or MATLAB projects on the left, inspect or edit
                code here, and run permitted verification commands below.
              </p>
            </div>
          )}
        </div>

        {/* Sandboxed Command Runner */}
        <div className="border-t border-zinc-200 bg-white p-4 dark:border-neutral-800 dark:bg-black">
          <form onSubmit={handleRunCommand} className="flex items-center gap-2">
            <Terminal className="h-4 w-4 shrink-0 text-zinc-900 dark:text-zinc-100" />
            <input
              type="text"
              value={command}
              onChange={(e) => setCommand(e.target.value)}
              placeholder="Run permitted sandbox command (e.g., python3 sakhi_project/main.py, ls)"
              className="min-h-[36px] flex-1 rounded-lg border border-zinc-200 bg-zinc-50 px-3 font-mono text-xs text-zinc-900 focus:border-black focus:outline-none dark:border-neutral-800 dark:bg-[#0A0A0A] dark:text-zinc-100 dark:focus:border-white"
            />
            <button
              type="submit"
              disabled={!command.trim() || runningCmd || emergencyStopActive}
              className="flex min-h-[36px] items-center gap-1.5 rounded-lg bg-zinc-900 px-3.5 text-xs font-medium text-white hover:bg-zinc-800 disabled:opacity-45 dark:bg-zinc-100 dark:text-zinc-900 dark:hover:bg-zinc-200"
            >
              <Play className="h-3.5 w-3.5" />
              <span>{runningCmd ? 'Running…' : 'Execute'}</span>
            </button>
          </form>

          {cmdOutput && (
            <pre className="mt-2.5 max-h-36 overflow-y-auto rounded-lg border border-zinc-200 bg-zinc-950 p-3 font-mono text-[11px] leading-relaxed text-zinc-200 dark:border-zinc-800">
              {cmdOutput}
            </pre>
          )}
        </div>
      </div>
    </div>
  );
}
