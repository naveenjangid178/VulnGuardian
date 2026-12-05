import { useCallback, useEffect, useState } from 'react';
import { getChatHistory, deleteChatSession, type ChatSession } from '../api/chatbot';
import Icon from './ui/Icon';
import { cn, scrollArea } from './ui/cn';

function formatDate(dateString: string) {
  try {
    const date = new Date(dateString);
    const now = new Date();
    const diffMs = now.getTime() - date.getTime();
    const diffMins = Math.floor(diffMs / 60000);
    const diffHours = Math.floor(diffMs / 3600000);
    const diffDays = Math.floor(diffMs / 86400000);

    if (diffMins < 1) return "Just now";
    if (diffMins < 60) return `${diffMins}m ago`;
    if (diffHours < 24) return `${diffHours}h ago`;
    if (diffDays < 7) return `${diffDays}d ago`;
    return date.toLocaleDateString();
  } catch {
    return "";
  }
}

interface ChatHistorySidebarProps {
  projectId?: string;
  onSelectSession: (session: ChatSession) => void;
  onClose: () => void;
  currentSessionId?: string;
}

const focusRing = 'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-zinc-900 focus-visible:ring-offset-2';

export default function ChatHistorySidebar({
  projectId,
  onSelectSession,
  onClose,
  currentSessionId,
}: ChatHistorySidebarProps) {
  const [sessions, setSessions] = useState<ChatSession[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  const loadSessions = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await getChatHistory(projectId);
      setSessions(data.sessions);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load chat history');
    } finally {
      setLoading(false);
    }
  }, [projectId]);

  useEffect(() => {
    loadSessions();
  }, [loadSessions]);

  const handleSelect = (session: ChatSession) => {
    onSelectSession(session);
  };

  const handleDelete = async (e: React.MouseEvent, sessionId: string) => {
    e.stopPropagation();
    setDeletingId(sessionId);
    try {
      await deleteChatSession(sessionId);
      setSessions((prev) => prev.filter((s) => s.id !== sessionId));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete session');
    } finally {
      setDeletingId(null);
    }
  };

  if (loading) {
    return (
      <div className="flex h-full flex-col border-l border-zinc-200 bg-white">
        <div className="flex h-12 shrink-0 items-center justify-between border-b border-zinc-200 px-3">
          <h2 className="text-sm font-semibold text-zinc-900">Chat History</h2>
          <div className="flex h-4 w-4 animate-pulse rounded bg-zinc-200" />
        </div>
        <div className="flex-1 overflow-y-auto p-3 space-y-2">
          {[1, 2, 3].map((i) => (
            <div key={i} className="h-20 animate-pulse rounded-lg bg-zinc-100" />
          ))}
        </div>
      </div>
    );
  }

  return (
    <div className="flex h-full flex-col border-l border-zinc-200 bg-white">
      {/* Header */}
      <div className="flex h-12 shrink-0 items-center justify-between border-b border-zinc-200 px-3">
        <h2 className="text-sm font-semibold text-zinc-900">Chat History</h2>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close chat history"
          className={cn(
            'flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-zinc-500 transition duration-150 hover:bg-zinc-100 hover:text-zinc-900',
            focusRing,
          )}
        >
          <Icon name="x" className="h-4 w-4" />
        </button>
      </div>

      {/* Sessions List */}
      <div className={cn('flex-1 min-h-0 overflow-y-auto p-3', scrollArea)}>
        {error && (
          <div className="mb-3 rounded-lg border border-red-200 bg-red-50 p-3">
            <p className="text-xs leading-4 text-red-700">{error}</p>
          </div>
        )}

        {sessions.length === 0 ? (
          <div className="flex h-full flex-col items-center justify-center gap-2 text-center px-4 text-zinc-500">
            <Icon name="book" className="h-8 w-8 text-zinc-300" />
            <p className="text-sm">No chat history yet</p>
            <p className="text-xs">
              Start a conversation with the Security Assistant
            </p>
          </div>
        ) : (
          <div className="space-y-1">
            {sessions.map((session) => (
              <button
                key={session.id}
                type="button"
                onClick={() => handleSelect(session)}
                className={cn(
                  'w-full text-left rounded-lg px-3 py-2.5 transition duration-150',
                  'hover:bg-zinc-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-zinc-900',
                  currentSessionId === session.id
                    ? 'bg-blue-50 text-zinc-900'
                    : 'text-zinc-700 hover:text-zinc-900',
                )}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium">
                      {session.title || 'Untitled Chat'}
                    </p>
                    <div className="mt-0.5 flex items-center gap-2 text-[11px] text-zinc-500">
                      {session.projectName && (
                        <>
                          <Icon name="folder" className="h-3 w-3 shrink-0" />
                          <span className="truncate">{session.projectName}</span>
                        </>
                      )}
                      <span className="text-zinc-400">·</span>
                      <span>{formatDate(session.updatedAt)}</span>
                    </div>
                  </div>
                  {currentSessionId !== session.id && !deletingId && (
                    <button
                      type="button"
                      onClick={(e) => handleDelete(e, session.id)}
                      disabled={deletingId === session.id}
                      aria-label="Delete chat session"
                      className={cn(
                        'flex h-6 w-6 shrink-0 items-center justify-center rounded text-zinc-400 transition duration-150 hover:bg-zinc-100 hover:text-red-600',
                        focusRing,
                        deletingId === session.id && 'opacity-50 cursor-not-allowed',
                      )}
                    >
                      <Icon name="trash" className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
                <div className="mt-1.5 flex items-center gap-1.5 text-[10px] text-zinc-400">
                  <span>{session.messageCount} messages</span>
                  {session.scanId && (
                    <>
                      <span>·</span>
                      <span>Scan: {session.scanId.slice(0, 8)}</span>
                    </>
                  )}
                </div>
              </button>
            ))}
          </div>
        )}
      </div>

      {/* New Chat Button */}
      <div className="shrink-0 border-t border-zinc-200 p-3">
        <button
          type="button"
          onClick={() => onSelectSession({ id: 'new', title: 'New Chat', projectId: '', projectName: '', createdAt: '', updatedAt: '', messageCount: 0 } as ChatSession)}
          className={cn(
            'flex w-full items-center justify-center gap-2 rounded-lg px-3 py-2 text-sm font-medium text-zinc-700 transition duration-150 hover:bg-zinc-100 hover:text-zinc-900',
            focusRing,
          )}
        >
          <Icon name="plus" className="h-4 w-4" />
          New Chat
        </button>
      </div>
    </div>
  );
}