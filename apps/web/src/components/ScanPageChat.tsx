import { useCallback, useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { sendChatMessage, getVulnerabilityContext, createChatSession, getChatSession, addMessageToSession, type ChatMessage, type VulnerabilityContext } from '../api/chatbot';
import { Spinner } from './ui/Button';
import Icon from './ui/Icon';
import { cn, scrollArea } from './ui/cn';

interface ScanPageChatProps {
  projectId: string;
  scanId?: string;
  snapshotId?: string;
}

const focusRing = 'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-zinc-900 focus-visible:ring-offset-2';

const suggestedQuestions = [
  "Show me a summary of the scan results",
  "What are the critical vulnerabilities?",
  "How do I fix the SQL injection findings?",
  "Explain the XSS vulnerabilities found",
  "Give me a remediation guide",
  "Show CWE mappings for all findings",
];

export default function ScanPageChat({ projectId, scanId, /* snapshotId */ }: ScanPageChatProps) {
  const [searchParams, setSearchParams] = useSearchParams();

  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [context, setContext] = useState<VulnerabilityContext | null>(null);
  const [contextLoading, setContextLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [currentSessionId, setCurrentSessionId] = useState<string | undefined>(undefined);
  const [showSuggestions, setShowSuggestions] = useState(true);

  const inputRef = useRef<HTMLTextAreaElement>(null);

  // Load vulnerability context
  useEffect(() => {
    const loadContext = async () => {
      setContextLoading(true);
      setError(null);
      try {
        const data = await getVulnerabilityContext(projectId, scanId);
        setContext(data);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Failed to load vulnerability context');
      } finally {
        setContextLoading(false);
      }
    };
    loadContext();
  }, [projectId, scanId]);

  // Load chat session from URL param
  useEffect(() => {
    const sessionId = searchParams.get('chatSessionId');
    if (sessionId && sessionId !== currentSessionId) {
      loadChatSession(sessionId);
    }
  }, [searchParams]);

  const loadChatSession = useCallback(async (id: string) => {
    try {
      const session = await getChatSession(id);
      if (session) {
        setMessages(session.messages);
        setCurrentSessionId(session.id);
      }
    } catch (err) {
      console.error('Failed to load chat session:', err);
    }
  }, []);

  const handleSendMessage = useCallback(async (content: string) => {
    if (!content.trim() || isLoading) return;

    const userMessage: ChatMessage = { role: 'user', content: content.trim() };
    setMessages((prev) => [...prev, userMessage]);
    setShowSuggestions(false);
    setIsLoading(true);
    setError(null);

    try {
      // Create session if doesn't exist
      if (!currentSessionId) {
        const newSession = await createChatSession({
          projectId,
          scanId,
          title: content.slice(0, 50),
        });
        setCurrentSessionId(newSession.id);
        setSearchParams((prev) => {
          const next = new URLSearchParams(prev);
          next.set('chatSessionId', newSession.id);
          return next;
        }, { replace: true });
        // Notify sidebar to refresh
        window.dispatchEvent(new CustomEvent('chat-session-updated'));
      }

      const response = await sendChatMessage({
        messages: [...messages, userMessage],
        projectId,
        scanId,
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
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to send message');
    } finally {
      setIsLoading(false);
    }
  }, [messages, projectId, scanId, currentSessionId, setSearchParams]);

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

  const clearError = () => setError(null);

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

  if (!context && !contextLoading && !error) {
    return (
      <div className={cn(card, "p-6 text-center")}>
        <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-xl bg-zinc-100 text-zinc-400">
          <Icon name="shield" className="h-6 w-6" />
        </div>
        <h3 className="text-sm font-semibold text-zinc-900">No scan data available</h3>
        <p className="mt-1 text-xs text-zinc-500">
          Run a security scan to enable the Security Assistant.
        </p>
      </div>
    );
  }

  return (
    <section aria-labelledby="chat-heading" className={cn(card)}>
      <div className="flex items-start justify-between gap-3 border-b border-zinc-100 px-5 py-4">
        <div className="min-w-0">
          <h2 id="chat-heading" className="text-sm font-semibold text-zinc-900 flex items-center gap-2">
            <Icon name="shield" className="h-4 w-4 text-blue-600" />
            Security Assistant
          </h2>
          <p className="mt-0.5 text-[13px] leading-5 text-zinc-600">
            Ask questions about your scan results
          </p>
        </div>
        {currentSessionId && (
          <span className="shrink-0 rounded-md bg-blue-50 px-1.5 py-0.5 text-xs font-medium text-blue-700">
            Chat session active
          </span>
        )}
      </div>

      {error && (
        <div className="mx-4 mt-2 rounded-lg border border-red-200 bg-red-50 p-3">
          <div className="flex items-start gap-2">
            <Icon name="alert" className="h-4 w-4 shrink-0 text-red-600 mt-0.5" />
            <div className="flex-1 min-w-0">
              <p className="text-xs leading-4 text-red-700">{error}</p>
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

      <div className={cn('p-4', scrollArea)}>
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
                  {suggestedQuestions.map((question) => (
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
            {isLoading && (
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

      <div className="border-t border-zinc-200 bg-white p-3 rounded-b-xl">
        <textarea
          ref={inputRef}
          onKeyDown={handleKeyDown}
          disabled={isLoading || contextLoading}
          placeholder="Ask about vulnerabilities, remediation, or security concepts..."
          rows={1}
          className={cn(
            'w-full min-h-[44px] max-h-32 resize-none rounded-lg border bg-white px-3 py-2 text-sm text-zinc-900 placeholder:text-zinc-400 outline-none transition',
            'border-zinc-200 hover:border-zinc-300 focus:border-zinc-400 focus:ring-2 focus:ring-zinc-900/10',
            (isLoading || contextLoading) && 'opacity-50 cursor-not-allowed',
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
            disabled={isLoading || contextLoading || !inputRef.current?.value?.trim()}
            className={cn(
              'flex h-8 items-center justify-center gap-1.5 rounded-lg px-3 text-[13px] font-medium transition duration-150',
              focusRing,
              isLoading || contextLoading || !inputRef.current?.value?.trim()
                ? 'bg-zinc-100 text-zinc-400 cursor-not-allowed'
                : 'bg-zinc-900 text-white hover:bg-zinc-800',
            )}
          >
            <Icon name="arrowRight" className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>
    </section>
  );
}

const card =
  "rounded-2xl border border-zinc-200 bg-white shadow-[0_1px_2px_rgba(0,0,0,0.04)]";