import { useEffect, useRef, useState } from 'react';
import { BookOpen, Plus, Search, Trash2, Upload } from 'lucide-react';
import { formatRelativeDay } from '../hooks/usePersistentState';
import { authFetch } from '../lib/firebase';
import type { DocumentRecord, RagCitation } from '../types';

interface KnowledgeViewProps {
  documents: DocumentRecord[];
  online: boolean;
  onUploadDocument: (file: File) => Promise<void>;
  onToggleContext: (doc: DocumentRecord) => void;
  onDeleteDocument: (id: string) => void;
}

export function KnowledgeView({
  documents,
  online,
  onUploadDocument,
  onToggleContext,
  onDeleteDocument,
}: KnowledgeViewProps) {
  const [selectedId, setSelectedId] = useState<string>(documents[0]?.id || '');
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [ragQuery, setRagQuery] = useState('');
  const [ragResults, setRagResults] = useState<RagCitation[] | null>(null);
  const [searching, setSearching] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (documents.length > 0 && !documents.some((d) => d.id === selectedId)) {
      setSelectedId(documents[0].id);
    } else if (documents.length === 0) {
      setSelectedId('');
    }
  }, [documents, selectedId]);

  const activeDoc = documents.find((d) => d.id === selectedId) || null;

  const handleFiles = async (files: FileList | null) => {
    const file = files?.[0];
    if (!file) return;
    setUploading(true);
    setError(null);
    try {
      await onUploadDocument(file);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to parse document.');
    } finally {
      setUploading(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handleRagSearch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!ragQuery.trim()) {
      setRagResults(null);
      return;
    }
    setSearching(true);
    try {
      const res = await authFetch('/api/knowledge/search', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ query: ragQuery.trim(), online }),
      });
      const data = (await res.json()) as { citations?: RagCitation[] };
      setRagResults(data.citations || []);
    } finally {
      setSearching(false);
    }
  };

  return (
    <div className="flex h-full min-h-0 flex-col md:flex-row">
      {/* Left Document Index */}
      <div className="flex w-full shrink-0 flex-col border-b border-zinc-200 bg-white md:w-84 md:border-b-0 md:border-r dark:border-neutral-800 dark:bg-black">
        <div className="flex items-center justify-between gap-3 border-b border-zinc-200 px-4 py-3.5 dark:border-neutral-800">
          <div>
            <h1 className="font-display text-base font-semibold text-zinc-900 dark:text-zinc-100">
              ATHZ Knowledge Brain
            </h1>
            <p className="text-xs font-mono tabular-nums text-zinc-500 dark:text-zinc-400">
              {documents.filter((d) => d.includeInContext).length} indexed · RAG active
            </p>
          </div>

          <input
            ref={fileInputRef}
            type="file"
            accept=".pdf,.docx,.txt,.csv,.md,.json,.ts,.tsx,.js,.jsx,.py,.java,.go,.rs,.cpp,.c,.h,.css,.html,.sql,.yml,.yaml"
            onChange={(e) => handleFiles(e.target.files)}
            className="hidden"
          />
          <button
            type="button"
            disabled={uploading}
            onClick={() => fileInputRef.current?.click()}
            className="flex min-h-[36px] items-center gap-1.5 rounded-lg bg-black px-3 py-1.5 text-xs font-medium text-white hover:bg-neutral-800 disabled:opacity-50 dark:bg-white dark:text-black dark:hover:bg-zinc-200 whitespace-nowrap shrink-0"
          >
            <Plus className="h-3.5 w-3.5" />
            <span>{uploading ? 'Indexing…' : 'Index File'}</span>
          </button>
        </div>

        {/* Semantic RAG Query */}
        <form
          onSubmit={handleRagSearch}
          className="border-b border-zinc-200 p-3 dark:border-zinc-800"
        >
          <div className="flex gap-1.5">
            <div className="relative flex-1">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-zinc-400" />
              <input
                type="search"
                value={ragQuery}
                onChange={(e) => {
                  setRagQuery(e.target.value);
                  if (!e.target.value.trim()) setRagResults(null);
                }}
                placeholder="Query Knowledge Brain (RAG)…"
                className="min-h-[40px] sm:min-h-[34px] w-full rounded-lg border border-zinc-200 bg-zinc-50 pl-8 pr-2 text-base sm:text-xs text-zinc-900 placeholder:text-zinc-400 focus:border-black focus:outline-none dark:border-neutral-800 dark:bg-[#0A0A0A] dark:text-zinc-100 dark:focus:border-white"
              />
            </div>
            <button
              type="submit"
              disabled={searching || !ragQuery.trim()}
              className="min-h-[40px] sm:min-h-[34px] rounded-lg border border-zinc-200 px-3 text-xs font-medium text-zinc-700 hover:bg-zinc-50 disabled:opacity-45 dark:border-zinc-700 dark:text-zinc-300 dark:hover:bg-zinc-800"
            >
              {searching ? '…' : 'Find'}
            </button>
          </div>
        </form>

        {error && (
          <div className="border-b border-red-500/30 bg-red-500/10 px-4 py-2 text-xs text-red-400">
            {error}
          </div>
        )}

        <div className="flex-1 overflow-y-auto divide-y divide-zinc-100 dark:divide-zinc-800/70 max-h-60 md:max-h-none">
          {documents.length === 0 ? (
            <div className="p-6 text-center text-xs text-zinc-500 dark:text-zinc-400">
              Upload PDF, DOCX, TXT, CSV, or code files to chunk and embed them for RAG retrieval.
            </div>
          ) : (
            documents.map((doc) => {
              const selected = doc.id === activeDoc?.id;
              return (
                <button
                  key={doc.id}
                  type="button"
                  onClick={() => setSelectedId(doc.id)}
                  className={`flex w-full flex-col items-start px-4 py-3 text-left transition-colors ${
                    selected
                      ? 'bg-zinc-100 dark:bg-zinc-800/80'
                      : 'hover:bg-zinc-50 dark:hover:bg-zinc-800/40'
                  }`}
                >
                  <span className="w-full truncate font-display text-sm font-medium text-zinc-900 dark:text-zinc-100">
                    {doc.name}
                  </span>
                  <span className="mt-1 text-xs text-zinc-500 dark:text-zinc-400">
                    <span className="font-mono tabular-nums">{doc.chunkCount} chunks</span>
                    <span aria-hidden="true"> · </span>
                    <span>{doc.indexedWithEmbeddings ? 'Vector + Lexical' : 'Lexical'}</span>
                    <span aria-hidden="true"> · </span>
                    <span className="font-mono tabular-nums">
                      {formatRelativeDay(doc.createdAt)}
                    </span>
                  </span>
                </button>
              );
            })
          )}
        </div>
      </div>

      {/* Right Inspector / RAG Search Hits */}
      <div className="flex min-h-0 flex-1 flex-col bg-[#FAFAFA] dark:bg-black">
        {ragResults !== null ? (
          <div className="flex-1 overflow-y-auto p-6">
            <div className="mx-auto max-w-3xl space-y-4">
              <div className="flex items-center justify-between">
                <h2 className="font-display text-base font-semibold text-zinc-900 dark:text-zinc-100">
                  RAG Retrieval Results ({ragResults.length})
                </h2>
                <button
                  type="button"
                  onClick={() => setRagResults(null)}
                  className="text-xs font-medium text-zinc-900 hover:underline dark:text-zinc-200"
                >
                  Back to document viewer
                </button>
              </div>
              {ragResults.length === 0 ? (
                <p className="text-sm text-zinc-500 dark:text-zinc-400">
                  No relevant chunks found for that query in active Knowledge Brain documents.
                </p>
              ) : (
                ragResults.map((hit, idx) => (
                  <div
                    key={`${hit.documentId}_${hit.chunkIndex}`}
                    className="rounded-xl border border-zinc-200 bg-white p-4 dark:border-neutral-800 dark:bg-[#0A0A0A]"
                  >
                    <div className="flex items-center justify-between text-xs font-medium text-zinc-800 dark:text-zinc-200">
                      <span>
                        [{idx + 1}] {hit.documentName} · Chunk {hit.chunkIndex + 1}
                      </span>
                      <span className="font-mono tabular-nums text-zinc-600 dark:text-zinc-300">
                        score {hit.score}
                      </span>
                    </div>
                    <p className="mt-2 text-sm leading-relaxed text-zinc-600 dark:text-zinc-300">
                      {hit.snippet}
                    </p>
                  </div>
                ))
              )}
            </div>
          </div>
        ) : activeDoc ? (
          <>
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-zinc-200 bg-white px-6 py-3.5 dark:border-neutral-800 dark:bg-[#0A0A0A]">
              <div className="min-w-0 flex-1">
                <h2 className="truncate font-display text-base font-semibold text-zinc-900 dark:text-zinc-100">
                  {activeDoc.name}
                </h2>
                <p className="mt-0.5 text-xs text-zinc-500 dark:text-zinc-400">
                  {activeDoc.summary}
                </p>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                <label className="flex min-h-[36px] cursor-pointer items-center gap-2 rounded-lg border border-zinc-200 px-3 py-1.5 text-xs font-medium text-zinc-700 hover:bg-zinc-50 dark:border-neutral-700 dark:text-zinc-300 dark:hover:bg-neutral-800 whitespace-nowrap">
                  <input
                    type="checkbox"
                    checked={activeDoc.includeInContext}
                    onChange={() => onToggleContext(activeDoc)}
                    className="h-3.5 w-3.5 accent-black dark:accent-white"
                  />
                  <span>Active in RAG</span>
                </label>

                <button
                  type="button"
                  onClick={() => onDeleteDocument(activeDoc.id)}
                  aria-label="Delete document"
                  className="flex h-9 w-9 items-center justify-center rounded-lg text-zinc-400 hover:bg-zinc-100 hover:text-red-500 dark:hover:bg-neutral-800 dark:hover:text-red-400"
                >
                  <Trash2 className="h-4 w-4" />
                </button>
              </div>
            </div>

            <div className="flex-1 overflow-y-auto p-6">
              <div className="mx-auto max-w-3xl rounded-xl border border-zinc-200 bg-white p-5 dark:border-neutral-800 dark:bg-[#0A0A0A]">
                <pre className="whitespace-pre-wrap break-words font-mono text-xs leading-relaxed text-zinc-700 dark:text-zinc-300">
                  {activeDoc.extractedText}
                </pre>
              </div>
            </div>
          </>
        ) : (
          <div className="flex h-full flex-col items-center justify-center p-8 text-center">
            <BookOpen className="h-8 w-8 text-zinc-400" />
            <h2 className="mt-3 font-display text-lg font-medium text-zinc-900 dark:text-zinc-100">
              ATHZ Knowledge Brain (RAG)
            </h2>
            <p className="mt-1 max-w-md text-sm text-zinc-500 dark:text-zinc-400">
              Index PDF, DOCX, TXT, CSV, and source-code files into SQLite with semantic vector
              embeddings and offline keyword fallback so SAKHI cites your exact notes.
            </p>
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="mt-5 flex min-h-[40px] items-center gap-2 rounded-lg bg-black px-4 py-2 text-sm font-medium text-white hover:bg-neutral-800 dark:bg-white dark:text-black dark:hover:bg-zinc-200"
            >
              <Upload className="h-4 w-4" />
              <span>Index First Document</span>
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
