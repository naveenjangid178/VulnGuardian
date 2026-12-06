import { useEffect, useState } from 'react';
import { getChatHistory, deleteChatSession, type ChatSession } from '../api/chatbot';
import Icon from './ui/Icon';
import { cn, scrollArea } from './ui/cn';

/**
 * Groups sessions by date relative to today
 * Returns sections: Today, Yesterday, Previous 7 Days, Older
 */
function groupSessionsByDate(sessions: ChatSession[]) {
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const yesterday = new Date(today);
  yesterday.setDate(yesterday.getDate() - 1);
  const sevenDaysAgo = new Date(today);
  sevenDaysAgo.setDate(sevenDaysAgo.getDate() - 7);

  const groups: Record<string, ChatSession[]> = {
    today: [],
    yesterday: [],
    previous7Days: [],
    older: [],
  };

  for (const session of sessions) {
    const sessionDate = new Date(session.updatedAt);
    const sessionDay = new Date(sessionDate.getFullYear(), sessionDate.getMonth(), sessionDate.getDate());

    if (sessionDay.getTime() === today.getTime()) {
      groups.today.push(session);
    } else if (sessionDay.getTime() === yesterday.getTime()) {
      groups.yesterday.push(session);
    } else if (sessionDay >= sevenDaysAgo) {
      groups.previous7Days.push(session);
    } else {
      groups.older.push(session);
    }
  }

  // Sort each group by updatedAt descending (most recent first)
  for (const key of Object.keys(groups)) {
    groups[key].sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime());
  }

  return groups;
}

function formatTime(dateString: string) {
  try {
    const date = new Date(dateString);
    return date.toLocaleTimeString(undefined, {
      hour: 'numeric',
      minute: '2-digit',
      hour12: true,
    });
  } catch {
    return '';
  }
}

interface ChatHistorySidebarProps {
  projectId?: string;
  onSelectSession: (session: ChatSession) => void;
  onClose: () => void;
  currentSessionId?: string;
}

const focusRing = 'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-zinc-900 focus-visible:ring-offset-2';

const sectionLabels: Record<string, { label: string; date?: Date }> = {
  today: { label: 'Today' },
  yesterday: { label: 'Yesterday' },
  previous7Days: { label: 'Previous 7 Days' },
  older: { label: 'Older' },
};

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
  const [collapsedSections, setCollapsedSections] = useState<Set<string>>(new Set());

  // Load sessions on mount and when projectId changes
  useEffect(() => {
    let mounted = true;
    const load = async () => {
      setLoading(true);
      setError(null);
      try {
        const data = await getChatHistory(projectId);
        if (mounted) {
          setSessions(data.sessions);
        }
      } catch (err) {
        if (mounted) {
          setError(err instanceof Error ? err.message : 'Failed to load chat history');
        }
      } finally {
        if (mounted) {
          setLoading(false);
        }
      }
    };
    load();
    return () => { mounted = false; };
  }, [projectId]);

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

  const toggleSection = (sectionKey: string) => {
    setCollapsedSections((prev) => {
      const next = new Set(prev);
      if (next.has(sectionKey)) {
        next.delete(sectionKey);
      } else {
        next.add(sectionKey);
      }
      return next;
    });
  };

  const handleNewChat = () => {
    onSelectSession({
      id: 'new',
      title: 'New Chat',
      projectId: projectId || '',
      projectName: '',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      messageCount: 0,
    } as ChatSession);
  };

  if (loading) {
    return (
      <div className="flex h-full flex-col border-l border-zinc-200 bg-white">
        <div className="flex h-12 shrink-0 items-center justify-between border-b border-zinc-200 px-3">
          <div className="flex items-center gap-2">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-zinc-100">
              <Icon name="book" className="h-4 w-4 text-zinc-500" />
            </div>
            <h2 className="text-sm font-semibold text-zinc-900">Chat History</h2>
          </div>
          <div className="flex h-4 w-4 animate-pulse rounded bg-zinc-200" />
        </div>
        <div className="flex-1 overflow-y-auto p-3 space-y-4">
          {/* New Chat Button Skeleton */}
          <div className="h-10 animate-pulse rounded-lg bg-zinc-100" />
          {/* Section skeletons */}
          {[1, 2].map((i) => (
            <div key={i} className="space-y-2">
              <div className="h-5 animate-pulse rounded bg-zinc-100 w-3/4" />
              {[1, 2].map((j) => (
                <div key={j} className="h-14 animate-pulse rounded-lg bg-zinc-100" />
              ))}
            </div>
          ))}
        </div>
      </div>
    );
  }

  const groupedSessions = groupSessionsByDate(sessions);
  const hasSessions = sessions.length > 0;

  return (
    <div className="flex h-full flex-col border-l border-zinc-200 bg-white">
      {/* Header */}
      <div className="flex h-12 shrink-0 items-center justify-between border-b border-zinc-200 px-3">
        <div className="flex items-center gap-2">
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-zinc-100">
            <Icon name="book" className="h-4 w-4 text-zinc-600" />
          </div>
          <h2 className="text-sm font-semibold text-zinc-900">Chat History</h2>
        </div>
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

        {/* New Chat Button - Always at top */}
        <button
          type="button"
          onClick={handleNewChat}
          className={cn(
            'flex w-full items-center justify-center gap-2 rounded-lg px-3 py-2.5 text-sm font-medium transition duration-150',
            'bg-zinc-900 text-white hover:bg-zinc-800',
            focusRing,
          )}
        >
          <Icon name="plus" className="h-4 w-4" />
          New Chat
        </button>

        {hasSessions ? (
          <div className="mt-4 space-y-4">
            {Object.entries(groupedSessions).map(([sectionKey, sectionSessions]) => {
              if (sectionSessions.length === 0) return null;

              const sectionInfo = sectionLabels[sectionKey];
              const isCollapsed = collapsedSections.has(sectionKey);

              return (
                <div key={sectionKey} className="space-y-1">
                  {/* Section Header */}
                  <button
                    type="button"
                    onClick={() => toggleSection(sectionKey)}
                    className={cn(
                      'flex w-full items-center gap-2 px-1 py-1.5 text-left transition duration-150',
                      'text-xs font-medium text-zinc-500 hover:text-zinc-700',
                      focusRing,
                    )}
                    aria-expanded={!isCollapsed}
                  >
                    <Icon
                      name="chevronRight"
                      className={cn(
                        'h-3.5 w-3.5 shrink-0 text-zinc-400 transition-transform duration-150',
                        isCollapsed && 'rotate-90',
                      )}
                    />
                    <span className="truncate">{sectionInfo.label}</span>
                    <span className="ml-auto flex h-5 min-w-[1.5rem] items-center justify-center rounded-full bg-zinc-100 text-[10px] font-medium text-zinc-600">
                      {sectionSessions.length}
                    </span>
                  </button>

                  {/* Session Items */}
                  {!isCollapsed && (
                    <div className="space-y-0.5 pl-6">
                      {sectionSessions.map((session) => (
                        <button
                          key={session.id}
                          type="button"
                          onClick={() => handleSelect(session)}
                          onContextMenu={(e) => e.preventDefault()}
                          className={cn(
                            'relative w-full text-left rounded-lg px-3 py-2 transition duration-150',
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
                              <div className="mt-1 flex items-center gap-1.5 text-[11px] text-zinc-500">
                                {session.projectName && (
                                  <>
                                    <Icon name="folder" className="h-3 w-3 shrink-0 text-zinc-400" />
                                    <span className="truncate">{session.projectName}</span>
                                  </>
                                )}
                                {session.projectName && <span className="text-zinc-300">·</span>}
                                <span className="text-zinc-400">{formatTime(session.updatedAt)}</span>
                              </div>
                            </div>

                            {/* Action buttons on hover / when not current */}
                            {currentSessionId !== session.id && !deletingId && (
                              <button
                                type="button"
                                onClick={(e) => handleDelete(e, session.id)}
                                disabled={deletingId === session.id}
                                aria-label="Delete chat session"
                                className={cn(
                                  'flex h-6 w-6 shrink-0 items-center justify-center rounded text-zinc-400 transition duration-150 opacity-0 group-hover:opacity-100 hover:bg-zinc-100 hover:text-red-600',
                                  focusRing,
                                  deletingId === session.id && 'opacity-50 cursor-not-allowed',
                                )}
                              >
                                <Icon name="trash" className="h-3.5 w-3.5" />
                              </button>
                            )}

                            {/* Active indicator */}
                            {currentSessionId === session.id && (
                              <span className="flex h-6 w-6 shrink-0 items-center justify-center">
                                <div className="h-1.5 w-1.5 rounded-full bg-blue-600" />
                              </span>
                            )}
                          </div>

                          {/* Metadata line */}
                          <div className="mt-1.5 flex items-center gap-1.5 text-[10px] text-zinc-400">
                            <span>{session.messageCount} {session.messageCount === 1 ? 'message' : 'messages'}</span>
                            {session.scanId && (
                              <>
                                <span className="text-zinc-300">·</span>
                                <span className="font-mono">Scan: {session.scanId.slice(0, 8)}</span>
                              </>
                            )}
                          </div>
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        ) : (
          // Empty state
          <div className="mt-6 flex flex-col items-center justify-center gap-2 px-4 text-center text-zinc-500">
            <div className="flex h-12 w-12 items-center justify-center rounded-full bg-zinc-100">
              <Icon name="book" className="h-6 w-6 text-zinc-300" />
            </div>
            <p className="text-sm font-medium text-zinc-700">No chat history yet</p>
            <p className="text-xs text-zinc-500 max-w-[200px]">
              Start a conversation with the Security Assistant to see your history here.
            </p>
          </div>
        )}
      </div>
    </div>
  );
}