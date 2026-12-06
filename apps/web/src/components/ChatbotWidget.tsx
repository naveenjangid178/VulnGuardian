import { useCallback, useEffect, useRef, useState } from 'react';
import { sendChatMessage, getVulnerabilityContext, createChatSession, getChatSession, addMessageToSession, type ChatMessage, type VulnerabilityContext } from '../api/chatbot';
import Icon from './ui/Icon';
import { cn, scrollArea } from './ui/cn';

interface ChatbotWidgetProps {
  projectId?: string;
  scanId?: string;
  sessionId?: string;
}

const focusRing = 'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-zinc-900 focus-visible:ring-offset-2';

export default function ChatbotWidget({ projectId, scanId, sessionId }: ChatbotWidgetProps) {
  const [isOpen, setIsOpen] = useState(false);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [context, setContext] = useState<VulnerabilityContext | null>(null);
  const [contextLoading, setContextLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [currentSessionId, setCurrentSessionId] = useState<string | undefined>(sessionId);

  const messagesEndRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const isFirstOpen = useRef(true);

  // Scroll to bottom when messages change
  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages]);

  // Load vulnerability context when widget opens
  const loadContext = useCallback(async () => {
    if (!projectId && !scanId) return;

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
  }, [projectId, scanId]);

  // Load chat session if sessionId provided
  useEffect(() => {
    if (sessionId && sessionId !== currentSessionId) {
      setCurrentSessionId(sessionId);
      loadChatSession(sessionId);
    }
  }, [sessionId]);

  const loadChatSession = useCallback(async (id: string) => {
    try {
      const session = await getChatSession(id);
      if (session) {
        setMessages(session.messages);
      }
    } catch (err) {
      console.error('Failed to load chat session:', err);
    }
  }, []);

  // Load context on first open
  useEffect(() => {
    if (isOpen && isFirstOpen.current) {
      isFirstOpen.current = false;
      loadContext();
    }
  }, [isOpen, loadContext]);

  // Send message to chatbot
  const handleSendMessage = useCallback(async (content: string) => {
    if (!content.trim() || isLoading) return;

    const userMessage: ChatMessage = { role: 'user', content: content.trim() };
    setMessages((prev) => [...prev, userMessage]);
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
  }, [messages, projectId, scanId, isLoading]);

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

  const handleClose = () => {
    setIsOpen(false);
  };

  const handleOpen = () => {
    setIsOpen(true);
  };

  const clearError = () => setError(null);

  // Render markdown-like content
  const renderMessageContent = (content: string) => {
    const lines = content.split('\n');
    return (
      <div className="prose prose-zinc max-w-none text-sm">
        {lines.map((line, index) => {
          // Handle headings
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
          // Handle bold text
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
          // Handle bullet points
          if (line.trim().startsWith('- ') || line.trim().startsWith('* ')) {
            return (
              <li key={index} className="text-zinc-700 leading-6 ml-4 mb-1 list-disc">
                {line.trim().slice(2)}
              </li>
            );
          }
          // Handle empty lines
          if (!line.trim()) {
            return <br key={index} />;
          }
          // Regular paragraph
          return (
            <p key={index} className="text-zinc-700 leading-6 mb-2">
              {line}
            </p>
          );
        })}
      </div>
    );
  };

  if (!isOpen) {
    return (
      <button
        type="button"
        onClick={handleOpen}
        aria-label="Open security assistant"
        className={cn(
          'fixed bottom-4 right-4 z-50 flex h-12 w-12 items-center justify-center rounded-full bg-zinc-900 text-white shadow-lg transition-all duration-200 hover:bg-zinc-800 hover:scale-105',
          focusRing,
        )}
      >
        <Icon name="shield" className="h-6 w-6" />
      </button>
    );
  }

  return (
    <div className="fixed bottom-4 right-4 z-50 flex flex-col-reverse gap-2">
      {/* Chat Window */}
      <div className="hidden w-[360px] max-w-[calc(100vw-2rem)] flex-col overflow-hidden rounded-xl border border-zinc-200 bg-white shadow-xl lg:block">
        {/* Header */}
        <div className="flex h-12 shrink-0 items-center justify-between gap-2 border-b border-zinc-200 bg-white px-4 rounded-t-xl">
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
                  : 'No scan data available'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={handleClose}
            aria-label="Close chat"
            className={cn(
              'flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-zinc-500 transition duration-150 hover:bg-zinc-100 hover:text-zinc-900',
              focusRing,
            )}
          >
            <Icon name="x" className="h-4 w-4" />
          </button>
        </div>

        {/* Error Banner */}
        {error && (
          <div className="mx-3 mt-2 rounded-lg border border-red-200 bg-red-50 p-3">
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

        {/* Messages Area */}
        <div
          className={cn(
            'flex-1 min-h-0 overflow-y-auto p-4',
            scrollArea,
          )}
          ref={messagesEndRef}
        >
          {messages.length === 0 ? (
            <div className="flex h-full flex-col items-center justify-center gap-3 text-center px-4">
              <div className="flex h-12 w-12 items-center justify-center rounded-full bg-zinc-100 text-zinc-400">
                <Icon name="shield" className="h-6 w-6" />
              </div>
              <div>
                <p className="text-sm font-medium text-zinc-900">
                  How can I help with your vulnerabilities?
                </p>
                <p className="text-xs text-zinc-500 mt-1">
                  Ask about findings, remediation, or security concepts
                </p>
              </div>
              <div className="w-full space-y-1.5 pt-2">
                <button
                  type="button"
                  onClick={() => handleSendMessage('Show me the scan summary')}
                  className={cn(
                    'w-full text-left rounded-lg border border-zinc-200 bg-white px-3 py-2 text-xs text-zinc-700 transition hover:border-zinc-300 hover:bg-zinc-50',
                    focusRing,
                  )}
                >
                  Show scan summary
                </button>
                <button
                  type="button"
                  onClick={() => handleSendMessage('What are the critical vulnerabilities?')}
                  className={cn(
                    'w-full text-left rounded-lg border border-zinc-200 bg-white px-3 py-2 text-xs text-zinc-700 transition hover:border-zinc-300 hover:bg-zinc-50',
                    focusRing,
                  )}
                >
                  Show critical findings
                </button>
                <button
                  type="button"
                  onClick={() => handleSendMessage('How do I fix the vulnerabilities?')}
                  className={cn(
                    'w-full text-left rounded-lg border border-zinc-200 bg-white px-3 py-2 text-xs text-zinc-700 transition hover:border-zinc-300 hover:bg-zinc-50',
                    focusRing,
                  )}
                >
                  Get remediation guide
                </button>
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
                      'max-w-[80%] rounded-2xl px-4 py-2',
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
                  <div className="max-w-[80%] rounded-2xl rounded-tl-sm bg-zinc-100 px-4 py-2">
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
            disabled={isLoading}
            placeholder="Ask about vulnerabilities, remediation, or security concepts..."
            rows={1}
            className={cn(
              'w-full min-h-[44px] max-h-32 resize-none rounded-lg border bg-white px-3 py-2 text-sm text-zinc-900 placeholder:text-zinc-400 outline-none transition',
              'border-zinc-200 hover:border-zinc-300 focus:border-zinc-400 focus:ring-2 focus:ring-zinc-900/10',
              isLoading && 'opacity-50 cursor-not-allowed',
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
              disabled={isLoading || !inputRef.current?.value?.trim()}
              className={cn(
                'flex h-8 items-center justify-center gap-1.5 rounded-lg px-3 text-[13px] font-medium transition duration-150',
                focusRing,
                isLoading || !inputRef.current?.value?.trim()
                  ? 'bg-zinc-100 text-zinc-400 cursor-not-allowed'
                  : 'bg-zinc-900 text-white hover:bg-zinc-800',
              )}
            >
              <Icon name="arrowRight" className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      </div>

      {/* Floating button when closed */}
      <button
        type="button"
        onClick={handleOpen}
        aria-label="Open security assistant"
        className={cn(
          'fixed bottom-4 right-4 z-50 flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-zinc-900 text-white shadow-lg transition-all duration-200 hover:bg-zinc-800 hover:scale-105',
          focusRing,
        )}
      >
        <Icon name="shield" className="h-6 w-6" />
      </button>
    </div>
  );
}