import { apiRequest } from './client';

export interface ChatMessage {
  role: 'user' | 'assistant' | 'system';
  content: string;
  scanId?: string;
  findingId?: string;
}

export interface ChatRequest {
  messages: ChatMessage[];
  projectId?: string;
  scanId?: string;
  sessionId?: string;
}

export interface RelatedFinding {
  id: string;
  vulnerabilityName: string;
  severity: string;
  filePath: string;
  startLine: number;
  endLine: number;
}

export interface ChatResponse {
  message: string;
  relatedFindings?: RelatedFinding[];
  suggestedActions?: string[];
  sessionId?: string;
}

export interface VulnerabilityContext {
  scanId: string;
  projectId: string;
  projectName: string;
  findings: Array<{
    id: string;
    vulnerabilityName: string;
    vulnerabilitySlug: string;
    severity: string;
    confidence: number;
    filePath: string;
    fileLanguage: string;
    startLine: number;
    endLine: number;
    detectorTypes: string[];
    evidence: any;
    aiFeedback?: {
      explanation: string;
      impact: string;
      remediation: string;
      learningFeedback: string;
    };
  }>;
}

// Chat History Types
export interface ChatSession {
  id: string;
  title: string;
  projectId: string;
  projectName: string;
  scanId?: string;
  createdAt: string;
  updatedAt: string;
  messageCount: number;
}

export interface ChatHistoryResponse {
  sessions: ChatSession[];
}

export interface ChatSessionDetail {
  id: string;
  title: string;
  projectId: string;
  projectName: string;
  scanId?: string;
  createdAt: string;
  updatedAt: string;
  messages: ChatMessage[];
}

export interface CreateChatSessionRequest {
  title?: string;
  projectId?: string;
  scanId?: string;
}

// Original functions
export async function sendChatMessage(
  request: ChatRequest,
): Promise<ChatResponse> {
  return apiRequest<ChatResponse>('/chatbot/chat', {
    config: {
      method: 'POST',
      data: request,
    },
  });
}

export async function getVulnerabilityContext(
  projectId?: string,
  scanId?: string,
): Promise<VulnerabilityContext | null> {
  const params = new URLSearchParams();
  if (projectId) params.append('projectId', projectId);
  if (scanId) params.append('scanId', scanId);

  return apiRequest<VulnerabilityContext | null>(
    `/chatbot/context?${params.toString()}`,
  );
}

// Chat History Functions
export async function createChatSession(
  request: CreateChatSessionRequest,
): Promise<ChatSession> {
  return apiRequest<ChatSession>('/chatbot/sessions', {
    config: {
      method: 'POST',
      data: request,
    },
  });
}

export async function getChatHistory(
  projectId?: string,
): Promise<ChatHistoryResponse> {
  const params = new URLSearchParams();
  if (projectId) params.append('projectId', projectId);

  return apiRequest<ChatHistoryResponse>(
    `/chatbot/sessions?${params.toString()}`,
  );
}

export async function getChatSession(
  sessionId: string,
): Promise<ChatSessionDetail | null> {
  return apiRequest<ChatSessionDetail | null>(
    `/chatbot/sessions/${sessionId}`,
  );
}

export async function addMessageToSession(
  sessionId: string,
  message: ChatMessage,
): Promise<void> {
  return apiRequest<void>(`/chatbot/sessions/${sessionId}/messages`, {
    config: {
      method: 'POST',
      data: message,
    },
  });
}

export async function updateChatSession(
  sessionId: string,
  title: string,
): Promise<void> {
  return apiRequest<void>(`/chatbot/sessions/${sessionId}`, {
    config: {
      method: 'PATCH',
      data: { title },
    },
  });
}

export async function deleteChatSession(
  sessionId: string,
): Promise<void> {
  return apiRequest<void>(`/chatbot/sessions/${sessionId}`, {
    config: {
      method: 'DELETE',
    },
  });
}