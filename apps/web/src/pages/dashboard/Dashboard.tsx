import { useCallback, useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";

import type { User } from "../../api/auth";
import { clearAuth, getStoredUser } from "../../api/auth-storage";
import { Spinner } from "../../components/ui/Button";
import Icon, { type IconName } from "../../components/ui/Icon";
import { cn, scrollArea } from "../../components/ui/cn";
import { getChatHistory, sendChatMessage, createChatSession, getVulnerabilityContext, addMessageToSession, type ChatMessage, type ChatSession, type VulnerabilityContext } from "../../api/chatbot";

/*
  Dashboard standards
  - Sits inside the workspace's centered column: no page background,
    no outer padding, no page-level max-width beyond the 768px content.
  - Vertically centered like a chat home screen.
  - Cards: white, hairline border, 12px radius. Selected = blue border + soft ring.
  - Composer: 16px radius, focus ring on the container, Ctrl/⌘ + Enter submits.
  - Actions: 16px radius, hairline border, hover elevation.
*/

const actions: {
  id: string;
  title: string;
  description: string;
  icon: IconName;
}[] = [
  {
    id: "scan",
    title: "Scan code",
    description: "Find potential security issues",
    icon: "search",
  },
  {
    id: "review",
    title: "Review findings",
    description: "Understand security risks",
    icon: "alert",
  },
  {
    id: "learn",
    title: "Learn security",
    description: "Explore secure coding",
    icon: "book",
  },
];

const suggestedPrompts = [
  "Show me a summary of my latest scan",
  "What are the critical vulnerabilities?",
  "How do I fix SQL injection?",
  "Explain the findings in my project",
  "Give me a remediation guide",
  "Show CWE mappings for my findings",
];

function getFirstName(email: string) {
  const local = email.split("@")[0] ?? "";
  const first = local.split(/[._-]/)[0] ?? "";

  if (!first) return "Developer";

  return first.charAt(0).toUpperCase() + first.slice(1);
}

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

const focusRing = 'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-zinc-900 focus-visible:ring-offset-2';

export default function Dashboard() {
  const navigate = useNavigate();

  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);
  const [chatSessions, setChatSessions] = useState<ChatSession[]>([]);
  const [chatLoading, setChatLoading] = useState(true);

  // Chat state
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [isChatLoading, setIsChatLoading] = useState(false);
  const [context, setContext] = useState<VulnerabilityContext | null>(null);
  const [contextLoading, setContextLoading] = useState(true);
  const [chatError, setChatError] = useState<string | null>(null);
  const [currentSessionId, setCurrentSessionId] = useState<string | undefined>(undefined);
  const [showSuggestions, setShowSuggestions] = useState(true);

  const inputRef = useRef<HTMLTextAreaElement>(null);
  const messagesEndRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const accessToken = localStorage.getItem("accessToken");
    const storedUser = getStoredUser();

    if (accessToken && storedUser) {
      setUser(storedUser);
      setLoading(false);
      return;
    }

    clearAuth();
    navigate("/login", { replace: true });
  }, [navigate]);

  // Load chat history
  useEffect(() => {
    if (!user) return;
    loadChatHistory();
  }, [user]);

  const loadChatHistory = async () => {
    try {
      const data = await getChatHistory();
      setChatSessions(data.sessions.slice(0, 5)); // Show latest 5
    } catch (err) {
      console.error('Failed to load chat history:', err);
    } finally {
      setChatLoading(false);
    }
  };

  // Load vulnerability context for chat
  const loadContext = useCallback(async () => {
    setContextLoading(true);
    setChatError(null);
    try {
      const data = await getVulnerabilityContext();
      setContext(data);
    } catch (err) {
      setChatError(err instanceof Error ? err.message : 'Failed to load vulnerability context');
    } finally {
      setContextLoading(false);
    }
  }, []);

  useEffect(() => {
    loadContext();
  }, [loadContext]);

  // Scroll to bottom when messages change
  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages]);

  const handleSendMessage = useCallback(async (content: string) => {
    if (!content.trim() || isChatLoading) return;

    const userMessage: ChatMessage = { role: 'user', content: content.trim() };
    setMessages((prev) => [...prev, userMessage]);
    setShowSuggestions(false);
    setIsChatLoading(true);
    setChatError(null);

    try {
      // Create session if doesn't exist
      if (!currentSessionId) {
        const newSession = await createChatSession({
          title: content.slice(0, 50),
        });
        setCurrentSessionId(newSession.id);
        // Notify sidebar to refresh
        window.dispatchEvent(new CustomEvent('chat-session-updated'));
      }

      const response = await sendChatMessage({
        messages: [...messages, userMessage],
        sessionId: currentSessionId,
      });

      const assistantMessage: ChatMessage = {
        role: 'assistant',
        content: response.message,
      };

      const updatedMessages = [...messages, userMessage, assistantMessage];
      setMessages(updatedMessages);

      // Save messages to session
      if (currentSessionId) {
        await addMessageToSession(currentSessionId, userMessage);
        await addMessageToSession(currentSessionId, assistantMessage);
      }
      // Refresh chat history to show new session
      loadChatHistory();
    } catch (err) {
      setChatError(err instanceof Error ? err.message : 'Failed to send message');
    } finally {
      setIsChatLoading(false);
    }
  }, [messages, currentSessionId, loadChatHistory]);

  const handleSuggestionClick = (question: string) => {
    handleSendMessage(question);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      const content = e.currentTarget.value;
      if (content.trim()) {
        handleSendMessage(content);
        e.currentTarget.value = '';
      }
    }
  };

  const clearError = () => setChatError(null);

  // Render markdown-like content
  const renderMessageContent = (content: string) => {
    const lines = content.split('\n');
    return (
      <div className="prose prose-zinc max-w-none text-sm">
        {lines.map((line, index) => {
          if (line.startsWith('### ')) {
            return (
              <h3 key={index} className="text-base font-semibold text-zinc-900 mt-3 mb-1.5">
                {line.slice(4)}
              </h3>
            );
          }
          if (line.startsWith('## ')) {
            return (
              <h2 key={index} className="text-lg font-semibold text-zinc-900 mt-4 mb-2">
                {line.slice(3)}
              </h2>
            );
          }
          if (line.includes('**')) {
            const parts = line.split('**');
            return (
              <p key={index} className="text-zinc-700 leading-6 mb-1">
                {parts.map((part, i) =>
                  i % 2 === 1 ? (
                    <strong key={i} className="font-semibold text-zinc-900">
                      {part}
                    </strong>
                  ) : (
                    part
                  )
                )}
              </p>
            );
          }
          if (line.trim().startsWith('- ') || line.trim().startsWith('* ')) {
            return (
              <li key={index} className="text-zinc-700 leading-6 ml-4 mb-1 list-disc">
                {line.trim().slice(2)}
              </li>
            );
          }
          if (!line.trim()) {
            return <br key={index} />;
          }
          return (
            <p key={index} className="text-zinc-700 leading-6 mb-2">
              {line}
            </p>
          );
        })}
      </div>
    );
  };

  if (loading) {
    return (
      <div className="flex min-h-[50vh] items-center justify-center">
        <div
          role="status"
          className="flex items-center gap-2.5 text-sm text-zinc-500"
        >
          <Spinner />
          Loading your workspace…
        </div>
      </div>
    );
  }

  if (!user) return null;

  const firstName = getFirstName(user.email);

  return (
    <div className="mx-auto flex min-h-[calc(100dvh-7.5rem)] w-full max-w-3xl flex-col justify-center">
      {/* Greeting */}
      <div className="text-center">
        <div
          aria-hidden="true"
          className="mx-auto mb-5 flex h-12 w-12 items-center justify-center rounded-2xl border border-zinc-200 bg-white text-blue-600 shadow-[0_1px_2px_rgba(0,0,0,0.04),0_6px_16px_-8px_rgba(0,0,0,0.12)]"
        >
          <Icon name="shield" className="h-6 w-6" />
        </div>

        <p className="text-sm text-zinc-500">
          Welcome back, {firstName}
        </p>

        <h1 className="mt-1.5 text-3xl font-semibold tracking-[-0.03em] text-zinc-900 sm:text-[2rem] sm:leading-10">
          What are we securing today?
        </h1>

        <p className="mx-auto mt-3 max-w-md text-sm leading-6 text-zinc-500">
          Analyze source code, investigate vulnerabilities, and build
          safer software.
        </p>
      </div>

      {/* Quick actions */}
      <div
        role="group"
        aria-label="Quick actions"
        className="mt-9 grid grid-cols-1 gap-3 sm:grid-cols-3"
      >
        {actions.map((action) => (
          <button
            key={action.id}
            type="button"
            onClick={() => {
              if (action.id === "scan") {
                navigate("/projects");
              } else {
                handleSuggestionClick(
                  action.id === "review"
                    ? "Help me review a security finding"
                    : "Help me learn secure coding practices",
                );
              }
            }}
            className={cn(
              "group flex items-start gap-3 rounded-xl border bg-white p-4 text-left shadow-[0_1px_2px_rgba(0,0,0,0.04)] transition duration-150 focus-visible:outline-none focus-visible:ring-4 sm:flex-col sm:gap-0",
              "border-zinc-200 hover:border-zinc-300 hover:shadow-[0_2px_8px_-2px_rgba(0,0,0,0.08)] focus-visible:border-zinc-400 focus-visible:ring-zinc-900/5",
            )}
          >
            <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-zinc-100 text-zinc-600 group-hover:text-zinc-900 transition duration-150">
              <Icon name={action.icon} className="h-[18px] w-[18px]" />
            </span>

            <span className="min-w-0 sm:mt-3.5">
              <span className="block text-sm font-medium text-zinc-900">
                {action.title}
              </span>

              <span className="mt-0.5 block text-xs leading-5 text-zinc-500">
                {action.description}
              </span>
            </span>
          </button>
        ))}
      </div>

      {/* Suggested Prompts - click to send directly to chat */}
      <div className="mt-6">
        <p className="mb-3 text-sm font-medium text-zinc-700">Quick questions for Security Assistant</p>
        <div className="flex flex-wrap gap-2">
          {suggestedPrompts.map((suggestion) => (
            <button
              key={suggestion}
              type="button"
              onClick={() => handleSuggestionClick(suggestion)}
              className={cn(
                "rounded-lg border border-zinc-200 bg-white px-3 py-1.5 text-xs text-zinc-700 transition duration-150 hover:border-zinc-300 hover:bg-zinc-50",
                "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-zinc-900 focus-visible:ring-offset-2",
              )}
            >
              {suggestion}
            </button>
          ))}
        </div>
      </div>

      {/* Security Assistant Chat */}
      <div className="mt-6 flex-1 min-h-0 flex flex-col rounded-xl border border-zinc-200 bg-white shadow-[0_1px_2px_rgba(0,0,0,0.04)] overflow-hidden">
        {/* Chat Header */}
        <div className="flex items-center justify-between gap-3 border-b border-zinc-100 px-4 py-3">
          <div className="flex items-center gap-2">
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-blue-100 text-blue-600">
              <Icon name="shield" className="h-4 w-4" />
            </div>
            <div>
              <p className="text-sm font-semibold text-zinc-900">Security Assistant</p>
              <p className="text-[11px] text-zinc-500">
                {contextLoading
                  ? 'Loading scan data...'
                  : context
                  ? `${context.findings.length} findings in ${context.projectName}`
                  : 'No scan data available. Run a scan to enable contextual responses.'}
              </p>
            </div>
          </div>
          {currentSessionId && (
            <span className="shrink-0 rounded-md bg-blue-50 px-1.5 py-0.5 text-xs font-medium text-blue-700">
              Chat session active
            </span>
          )}
        </div>

        {/* Error Banner */}
        {chatError && (
          <div className="mx-4 mt-2 rounded-lg border border-red-200 bg-red-50 p-3">
            <div className="flex items-start gap-2">
              <Icon name="alert" className="h-4 w-4 shrink-0 text-red-600 mt-0.5" />
              <div className="flex-1 min-w-0">
                <p className="text-xs leading-4 text-red-700">{chatError}</p>
                <button
                  type="button"
                  onClick={clearError}
                  className="mt-1 rounded text-xs font-medium text-red-700 underline hover:text-red-900"
                >
                  Dismiss
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Messages Area */}
        <div
          className={cn(
            'flex-1 min-h-0 overflow-y-auto p-4',
            scrollArea,
          )}
          ref={messagesEndRef}
        >
          {contextLoading ? (
            <div className="flex h-40 items-center justify-center">
              <div className="flex items-center gap-2.5 text-sm text-zinc-500">
                <Spinner />
                Loading scan context…
              </div>
            </div>
          ) : messages.length === 0 ? (
            <div className="space-y-4">
              {showSuggestions && (
                <div>
                  <p className="mb-3 text-sm font-medium text-zinc-700">Suggested questions</p>
                  <div className="flex flex-wrap gap-2">
                    {suggestedPrompts.map((question) => (
                      <button
                        key={question}
                        type="button"
                        onClick={() => handleSuggestionClick(question)}
                        className={cn(
                          "rounded-lg border border-zinc-200 bg-white px-3 py-1.5 text-xs text-zinc-700 transition duration-150 hover:border-zinc-300 hover:bg-zinc-50",
                          focusRing,
                        )}
                      >
                        {question}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              <div className="flex h-24 items-center justify-center">
                <div className="text-center text-zinc-500">
                  <Icon name="shield" className="mx-auto mb-2 h-8 w-8 text-zinc-300" />
                  <p className="text-sm font-medium text-zinc-900">
                    How can I help with your vulnerabilities?
                  </p>
                  <p className="mt-1 text-xs">
                    Ask about findings, remediation, or security concepts
                  </p>
                </div>
              </div>
            </div>
          ) : (
            <div className="space-y-4">
              {messages.map((message, index) => (
                <div
                  key={index}
                  className={cn(
                    'flex gap-2',
                    message.role === 'user' ? 'justify-end' : '',
                  )}
                >
                  <div
                    className={cn(
                      'max-w-[85%] rounded-2xl px-4 py-2',
                      message.role === 'user'
                        ? 'rounded-tr-sm bg-zinc-900 text-white'
                        : 'rounded-tl-sm bg-zinc-100 text-zinc-900',
                    )}
                  >
                    {message.role === 'assistant' ? (
                      renderMessageContent(message.content)
                    ) : (
                      <p className="text-sm leading-5 whitespace-pre-wrap">{message.content}</p>
                    )}
                  </div>
                </div>
              ))}
              {isChatLoading && (
                <div className="flex gap-2 justify-start">
                  <div className="max-w-[85%] rounded-2xl rounded-tl-sm bg-zinc-100 px-4 py-2">
                    <div className="flex gap-1">
                      <span className="relative flex h-4 w-4">
                        <span className="absolute top-1/2 left-1/2 h-1.5 w-1.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-zinc-400 animate-bounce" style={{ animationDelay: '0ms' }} />
                        <span className="absolute top-1/2 left-1/2 h-1.5 w-1.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-zinc-400 animate-bounce" style={{ animationDelay: '150ms' }} />
                        <span className="absolute top-1/2 left-1/2 h-1.5 w-1.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-zinc-400 animate-bounce" style={{ animationDelay: '300ms' }} />
                      </span>
                    </div>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Input Area */}
        <div className="border-t border-zinc-200 bg-white p-3 rounded-b-xl">
          <textarea
            ref={inputRef}
            onKeyDown={handleKeyDown}
            disabled={isChatLoading || contextLoading}
            placeholder="Ask about vulnerabilities, remediation, or security concepts..."
            rows={1}
            className={cn(
              'w-full min-h-[44px] max-h-32 resize-none rounded-lg border bg-white px-3 py-2 text-sm text-zinc-900 placeholder:text-zinc-400 outline-none transition',
              'border-zinc-200 hover:border-zinc-300 focus:border-zinc-400 focus:ring-2 focus:ring-zinc-900/10',
              (isChatLoading || contextLoading) && 'opacity-50 cursor-not-allowed',
            )}
            aria-label="Chat message"
          />
          <div className="flex items-center justify-end gap-2 mt-2">
            <button
              type="button"
              onClick={() => {
                const content = inputRef.current?.value;
                if (content?.trim()) {
                  handleSendMessage(content);
                  inputRef.current!.value = '';
                }
              }}
              disabled={isChatLoading || contextLoading || !inputRef.current?.value?.trim()}
              className={cn(
                'flex h-8 items-center justify-center gap-1.5 rounded-lg px-3 text-[13px] font-medium transition duration-150',
                focusRing,
                isChatLoading || contextLoading || !inputRef.current?.value?.trim()
                  ? 'bg-zinc-100 text-zinc-400 cursor-not-allowed'
                  : 'bg-zinc-900 text-white hover:bg-zinc-800',
              )}
            >
              <Icon name="arrowRight" className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      </div>

      {/* Recent Chat History (Collapsible) */}
      {(chatSessions.length > 0 || chatLoading) && (
        <div className="mt-6 rounded-xl border border-zinc-200 bg-white p-4 shadow-[0_1px_2px_rgba(0,0,0,0.04)]">
          <div className="flex items-center justify-between mb-3">
            <h2 className="text-sm font-semibold text-zinc-900">Recent Chats</h2>
            <button
              type="button"
              onClick={() => navigate("/projects?chat=history")}
              className="text-xs font-medium text-blue-600 hover:text-blue-700 underline"
            >
              View all
            </button>
          </div>

          {chatLoading ? (
            <div className="space-y-2">
              {[1, 2, 3].map((i) => (
                <div key={i} className="h-16 animate-pulse rounded-lg bg-zinc-100" />
              ))}
            </div>
          ) : chatSessions.length === 0 ? (
            <p className="text-sm text-zinc-500 text-center py-4">
              No chat history yet. Start a conversation with the Security Assistant!
            </p>
          ) : (
            <div className="space-y-2">
              {chatSessions.map((session) => (
                <button
                  key={session.id}
                  type="button"
                  onClick={() => navigate(`/projects?chat=session&sessionId=${session.id}`)}
                  className={cn(
                    "w-full text-left rounded-lg px-3 py-2.5 transition duration-150",
                    "hover:bg-zinc-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-zinc-900",
                    "text-zinc-700 hover:text-zinc-900",
                  )}
                >
                  <p className="truncate text-sm font-medium">{session.title || 'Untitled Chat'}</p>
                  <div className="mt-0.5 flex items-center gap-2 text-[11px] text-zinc-500">
                    {session.projectName && (
                      <>
                        <Icon name="folder" className="h-3 w-3 shrink-0" />
                        <span className="truncate">{session.projectName}</span>
                      </>
                    )}
                    <span className="text-zinc-400">·</span>
                    <span>{formatDate(session.updatedAt)}</span>
                    <span className="text-zinc-400">·</span>
                    <span>{session.messageCount} messages</span>
                  </div>
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      <p className="mt-4 text-center text-xs leading-5 text-zinc-400">
        Security findings come from the analysis pipeline. AI
        explanations will be connected separately.
      </p>
    </div>
  );
}