import {
  Injectable,
  NotFoundException,
  ForbiddenException,
  Logger,
} from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service.js';
import {
  ChatRequestDto,
  ChatResponseDto,
  ChatMessageDto,
  ChatMessageRole,
  VulnerabilityContextDto,
  ChatSessionDto,
  ChatHistoryResponseDto,
  ChatSessionDetailDto,
  CreateChatSessionDto,
} from './chatbot.dto.js';

@Injectable()
export class ChatbotService {
  private readonly logger = new Logger(ChatbotService.name);

  // System prompt for the chatbot
  private readonly SYSTEM_PROMPT = `You are VulnGuardian's Security Assistant, an AI specialized in helping developers understand and fix security vulnerabilities in their code.

Your capabilities:
1. Explain vulnerabilities found in the user's scans
2. Provide remediation guidance with code examples
3. Answer questions about specific findings
4. Explain security concepts (CWE, OWASP, etc.)
4. Help prioritize vulnerabilities by severity and impact

Guidelines:
- Only discuss vulnerabilities from the user's scans
- Reference specific findings by file, line numbers, and vulnerability type
- Provide actionable, practical advice
- Use the AI feedback data when available
- If asked about something not in the scan data, politely redirect to scan-related topics
- Be concise but thorough
- Always mention the specific finding ID when referencing a vulnerability`;

  constructor(private readonly prisma: PrismaService) {}

  // ==================== CHAT HISTORY METHODS ====================

  /**
   * Create a new chat session
   */
  async createChatSession(
    userId: string,
    dto: CreateChatSessionDto,
  ): Promise<ChatSessionDto> {
    // Verify user has access to the project
    if (dto.projectId) {
      const project = await this.prisma.project.findFirst({
        where: {
          id: dto.projectId,
          OR: [
            { ownerId: userId },
            { members: { some: { userId } } },
          ],
        },
      });
      if (!project) {
        throw new ForbiddenException('You do not have access to this project');
      }
    }

    // Verify user has access to the scan
    if (dto.scanId) {
      const scan = await this.prisma.scan.findFirst({
        where: {
          id: dto.scanId,
          project: {
            OR: [
              { ownerId: userId },
              { members: { some: { userId } } },
            ],
          },
        },
        include: { project: true },
      });
      if (!scan) {
        throw new ForbiddenException('You do not have access to this scan');
      }
      // If scanId provided but not projectId, use the scan's project
      if (!dto.projectId) {
        dto.projectId = scan.projectId;
      }
    }

    const session = await this.prisma.chatSession.create({
      data: {
        userId,
        projectId: dto.projectId,
        scanId: dto.scanId,
        title: dto.title || 'New Chat',
        messages: [],
      },
      include: {
        project: { select: { name: true } },
        scan: { select: { id: true } },
      },
    });

    return this.mapSessionToDto(session);
  }

  /**
   * Get chat history for a user (list of sessions)
   */
  async getChatHistory(
    userId: string,
    projectId?: string,
  ): Promise<ChatHistoryResponseDto> {
    const where: any = { userId };
    if (projectId) {
      where.projectId = projectId;
    }

    const sessions = await this.prisma.chatSession.findMany({
      where,
      orderBy: { updatedAt: 'desc' },
      include: {
        project: { select: { name: true } },
        scan: { select: { id: true } },
      },
    });

    return {
      sessions: sessions.map((s) => this.mapSessionToDto(s)),
    };
  }

  /**
   * Get a specific chat session with messages
   */
  async getChatSession(
    userId: string,
    sessionId: string,
  ): Promise<ChatSessionDetailDto | null> {
    const session = await this.prisma.chatSession.findFirst({
      where: { id: sessionId, userId },
      include: {
        project: { select: { name: true } },
        scan: { select: { id: true } },
      },
    });

    if (!session) {
      return null;
    }

    const messages = (session.messages as any[]) || [];

    return {
      id: session.id,
      title: session.title,
      projectId: session.projectId || '',
      projectName: session.project?.name || '',
      scanId: session.scanId ?? undefined,
      createdAt: session.createdAt,
      updatedAt: session.updatedAt,
      messages: messages.map((m) => ({
        role: m.role,
        content: m.content,
        scanId: m.scanId ?? undefined,
        findingId: m.findingId ?? undefined,
      })),
    };
  }

  /**
   * Add a message to a chat session
   */
  async addMessageToSession(
    userId: string,
    sessionId: string,
    message: ChatMessageDto,
  ): Promise<void> {
    const session = await this.prisma.chatSession.findFirst({
      where: { id: sessionId, userId },
    });

    if (!session) {
      throw new NotFoundException('Chat session not found');
    }

    const messages = (session.messages as any[]) || [];
    messages.push(message);

    await this.prisma.chatSession.update({
      where: { id: sessionId },
      data: {
        messages,
        updatedAt: new Date(),
      },
    });
  }

  /**
   * Update session title
   */
  async updateSessionTitle(
    userId: string,
    sessionId: string,
    title: string,
  ): Promise<void> {
    const session = await this.prisma.chatSession.findFirst({
      where: { id: sessionId, userId },
    });

    if (!session) {
      throw new NotFoundException('Chat session not found');
    }

    await this.prisma.chatSession.update({
      where: { id: sessionId },
      data: { title },
    });
  }

  /**
   * Delete a chat session
   */
  async deleteChatSession(
    userId: string,
    sessionId: string,
  ): Promise<void> {
    const session = await this.prisma.chatSession.findFirst({
      where: { id: sessionId, userId },
    });

    if (!session) {
      throw new NotFoundException('Chat session not found');
    }

    await this.prisma.chatSession.delete({
      where: { id: sessionId },
    });
  }

  private mapSessionToDto(session: any): ChatSessionDto {
    const messages = (session.messages as any[]) || [];
    return {
      id: session.id,
      title: session.title,
      projectId: session.projectId || '',
      projectName: session.project?.name || '',
      scanId: session.scanId ?? undefined,
      createdAt: session.createdAt,
      updatedAt: session.updatedAt,
      messageCount: messages.length,
    };
  }

  /**
   * Get vulnerability context for a user's project/scan
   */
  async getVulnerabilityContext(
    userId: string,
    projectId?: string,
    scanId?: string,
  ): Promise<VulnerabilityContextDto | null> {
    // Build where clause for scans
    const scanWhere: any = {
      project: {
        OR: [
          { ownerId: userId },
          { members: { some: { userId } } },
        ],
      },
    };

    if (projectId) {
      scanWhere.projectId = projectId;
    }
    if (scanId) {
      scanWhere.id = scanId;
    }

    // Get the latest scan with findings
    const scan = await this.prisma.scan.findFirst({
      where: scanWhere,
      orderBy: { createdAt: 'desc' },
      select: {
        id: true,
        projectId: true,
        status: true,
        project: {
          select: { name: true },
        },
        findings: {
          where: {
            // Only include findings with some confidence
            confidence: { gte: 0.1 },
          },
          orderBy: [
            { severity: 'desc' },
            { confidence: 'desc' },
          ],
          select: {
            id: true,
            severity: true,
            confidence: true,
            startLine: true,
            endLine: true,
            evidence: true,
            vulnerability: {
              select: {
                name: true,
                slug: true,
                description: true,
              },
            },
            sourceFile: {
              select: {
                path: true,
                language: true,
              },
            },
            aiFeedback: {
              select: {
                explanation: true,
                impact: true,
                remediation: true,
                learningFeedback: true,
              },
            },
          },
        },
      },
    });

    if (!scan || scan.findings.length === 0) {
      return null;
    }

    return {
      scanId: scan.id,
      projectId: scan.projectId,
      projectName: scan.project.name,
      findings: scan.findings.map((f: any) => ({
        id: f.id,
        vulnerabilityName: f.vulnerability.name,
        vulnerabilitySlug: f.vulnerability.slug,
        severity: f.severity,
        confidence: f.confidence,
        filePath: f.sourceFile.path,
        fileLanguage: f.sourceFile.language,
        startLine: f.startLine,
        endLine: f.endLine,
        detectorTypes: f.evidence?.detectorTypes || [],
        evidence: f.evidence,
        aiFeedback: f.aiFeedback
          ? {
              explanation: f.aiFeedback.explanation,
              impact: f.aiFeedback.impact,
              remediation: f.aiFeedback.remediation,
              learningFeedback: f.aiFeedback.learningFeedback,
            }
          : undefined,
      })),
    };
  }

  /**
   * Generate a response based on user message and vulnerability context
   */
  async generateResponse(
    userId: string,
    request: ChatRequestDto,
  ): Promise<ChatResponseDto> {
    // Get vulnerability context
    const context = await this.getVulnerabilityContext(
      userId,
      request.projectId,
      request.scanId,
    );

    if (!context) {
      return {
        message:
          "I don't see any vulnerability scan data for your project yet. Please run a scan first, then I'll be able to help you understand and fix the vulnerabilities found.",
        suggestedActions: [
          'Create a project',
          'Upload source code',
          'Run a vulnerability scan',
        ],
      };
    }

    // Get the latest user message
    const userMessage = request.messages
      .filter((m: ChatMessageDto) => m.role === ChatMessageRole.USER)
      .pop();

    if (!userMessage) {
      return {
        message: 'How can I help you with your vulnerability scan results?',
      };
    }

    // Generate response based on context and user query
    const response = await this.processUserQuery(userMessage.content, context);

    return response;
  }

  /**
   * Check if the query is related to security/vulnerability topics
   * Returns true if the query appears to be about the scan context
   */
  private isSecurityRelatedQuery(query: string, context: VulnerabilityContextDto): boolean {
    const lowerQuery = query.toLowerCase();

    // Security-related keywords that indicate the user is asking about vulnerabilities
    const securityKeywords = [
      'vulnerab', 'security', 'scan', 'finding', 'finding',
      'sql inject', 'xss', 'cross-site', 'path travers', 'command inject',
      'hardcod', 'credential', 'auth', 'cwe', 'owasp', 'remediat',
      'fix', 'patch', 'mitigat', 'secure', 'exploit', 'attack',
      'severity', 'critical', 'high', 'medium', 'low', 'confidence',
      'detector', 'detect', 'analyz', 'report', 'summary', 'overview',
      'file', 'line', 'code', 'source', 'repository', 'project',
      'patch', 'sanitiz', 'validat', 'escap', 'parameteriz', 'prepar',
      'injection', 'traversal', 'bypass', 'escalat', 'privileg'
    ];

    // Check for security-related keywords
    for (const keyword of securityKeywords) {
      if (lowerQuery.includes(keyword)) {
        return true;
      }
    }

    // Check for specific vulnerability types from the context
    for (const finding of context.findings) {
      if (
        lowerQuery.includes(finding.vulnerabilitySlug.toLowerCase()) ||
        lowerQuery.includes(finding.vulnerabilityName.toLowerCase()) ||
        lowerQuery.includes(finding.filePath.toLowerCase())
      ) {
        return true;
      }
    }

    // Check for finding ID pattern (e.g., "finding-abc123")
    if (/finding[-\s]?[a-f0-9-]{8,}/i.test(query)) {
      return true;
    }

    // Check for file references (e.g., "auth.ts", "main.py")
    if (/\w+\.\w+/.test(query)) {
      const fileMatch = query.match(/(\w+\.\w+)/);
      if (fileMatch) {
        const fileFindings = context.findings.filter((f: any) =>
          f.filePath.toLowerCase().includes(fileMatch[1].toLowerCase()),
        );
        if (fileFindings.length > 0) {
          return true;
        }
      }
    }

    return false;
  }

  /**
   * Process user query and generate contextual response
   */
  private async processUserQuery(
    query: string,
    context: VulnerabilityContextDto,
  ): Promise<ChatResponseDto> {
    const lowerQuery = query.toLowerCase();

    // Check if query is related to security/vulnerabilities
    // If not, politely redirect to scan-related topics
    if (!this.isSecurityRelatedQuery(query, context)) {
      return {
        message:
          "I'm here to help you with your vulnerability scan results. I can assist with:\n\n" +
          "- **Scan summaries** and vulnerability overviews\n" +
          "- **Finding details** (by file, type, or severity)\n" +
          "- **Remediation guidance** with code examples\n" +
          "- **CWE/OWASP mappings** and security standards\n" +
          "- **Priority recommendations** for fixing issues\n\n" +
          "Could you ask me something related to your security scan? For example:\n" +
          '- "Show me the scan summary"\n' +
          '- "What are the critical vulnerabilities?"\n' +
          '- "How do I fix the SQL injection findings?"\n' +
          '- "Explain the findings in auth.ts"',
        suggestedActions: [
          'Show scan summary',
          'List critical vulnerabilities',
          'Get remediation guide',
          'Show CWE mappings',
        ],
      };
    }

    // Check for specific finding references
    const findingIdMatch = query.match(
      /finding[-\s]?([a-f0-9-]{8,})/i,
    );
    if (findingIdMatch) {
      const finding = context.findings.find((f: any) =>
        f.id.startsWith(findingIdMatch[1]),
      );
      if (finding) {
        return this.generateFindingResponse(finding);
      }
    }

    // Check for vulnerability type queries
    for (const finding of context.findings) {
      if (
        lowerQuery.includes(finding.vulnerabilitySlug.toLowerCase()) ||
        lowerQuery.includes(finding.vulnerabilityName.toLowerCase())
      ) {
        return this.generateFindingResponse(finding);
      }
    }

    // Check for file references
    const fileMatch = query.match(/(\w+\.\w+)/);
    if (fileMatch) {
      const fileFindings = context.findings.filter((f: any) =>
        f.filePath.includes(fileMatch[1]),
      );
      if (fileFindings.length > 0) {
        return this.generateFileResponse(fileMatch[1], fileFindings);
      }
    }

    // Intent-based responses
    if (lowerQuery.includes('summary') || lowerQuery.includes('overview')) {
      return this.generateSummaryResponse(context);
    }

    if (
      lowerQuery.includes('fix') ||
      lowerQuery.includes('remediat') ||
      lowerQuery.includes('how to')
    ) {
      return this.generateRemediationResponse(context);
    }

    if (
      lowerQuery.includes('severity') ||
      lowerQuery.includes('priority') ||
      lowerQuery.includes('critical') ||
      lowerQuery.includes('high')
    ) {
      return this.generateSeverityResponse(context);
    }

    if (
      lowerQuery.includes('explain') ||
      lowerQuery.includes('what is') ||
      lowerQuery.includes('why')
    ) {
      return this.generateExplanationResponse(context);
    }

    if (
      lowerQuery.includes('cwe') ||
      lowerQuery.includes('owasp') ||
      lowerQuery.includes('standard')
    ) {
      return this.generateStandardsResponse(context);
    }

    // Default response with context awareness
    return this.generateDefaultResponse(context, query);
  }

  private generateFindingResponse(finding: any): ChatResponseDto {
    const aiFeedback = finding.aiFeedback;
    const detectorInfo = finding.detectorTypes.length > 1
      ? ` (detected by: ${finding.detectorTypes.join(', ')})`
      : '';

    let message = `## Finding: ${finding.vulnerabilityName} (${finding.severity})\n\n`;
    message += `**File:** ${finding.filePath} (lines ${finding.startLine}-${finding.endLine})\n`;
    message += `**Confidence:** ${(finding.confidence * 100).toFixed(1)}%${detectorInfo}\n\n`;

    if (aiFeedback) {
      message += `### Explanation\n${aiFeedback.explanation}\n\n`;
      message += `### Impact\n${aiFeedback.impact}\n\n`;
      message += `### Remediation\n${aiFeedback.remediation}\n\n`;
      message += `### Learning\n${aiFeedback.learningFeedback}\n\n`;
    } else {
      message += `Run AI feedback generation for detailed remediation guidance.\n\n`;
    }

    return {
      message,
      relatedFindings: [{
        id: finding.id,
        vulnerabilityName: finding.vulnerabilityName,
        severity: finding.severity,
        filePath: finding.filePath,
        startLine: finding.startLine,
        endLine: finding.endLine,
      }],
      suggestedActions: [
        'View finding details',
        'Generate AI feedback',
        'See remediation code example',
      ],
    };
  }

  private generateFileResponse(
    fileName: string,
    findings: any[],
  ): ChatResponseDto {
    const critical = findings.filter((f) => f.severity === 'CRITICAL').length;
    const high = findings.filter((f) => f.severity === 'HIGH').length;
    const medium = findings.filter((f) => f.severity === 'MEDIUM').length;
    const low = findings.filter((f) => f.severity === 'LOW').length;

    let message = `## Vulnerabilities in ${fileName}\n\n`;
    message += `**Total:** ${findings.length} findings `;
    message += `(Critical: ${critical}, High: ${high}, Medium: ${medium}, Low: ${low})\n\n`;

    for (const finding of findings.slice(0, 5)) {
      message += `- **${finding.vulnerabilityName}** (${finding.severity}) - lines ${finding.startLine}-${finding.endLine}\n`;
    }

    if (findings.length > 5) {
      message += `\n... and ${findings.length - 5} more findings.`;
    }

    return {
      message,
      relatedFindings: findings.slice(0, 10).map((f) => ({
        id: f.id,
        vulnerabilityName: f.vulnerabilityName,
        severity: f.severity,
        filePath: f.filePath,
        startLine: f.startLine,
        endLine: f.endLine,
      })),
      suggestedActions: [
        'View all findings in this file',
        'Get remediation for specific vulnerability',
      ],
    };
  }

  private generateSummaryResponse(context: VulnerabilityContextDto): ChatResponseDto {
    const total = context.findings.length;
    const critical = context.findings.filter((f: any) => f.severity === 'CRITICAL').length;
    const high = context.findings.filter((f: any) => f.severity === 'HIGH').length;
    const medium = context.findings.filter((f: any) => f.severity === 'MEDIUM').length;
    const low = context.findings.filter((f: any) => f.severity === 'LOW').length;

    const vulnTypes = new Map<string, number>();
    for (const f of context.findings) {
      vulnTypes.set(f.vulnerabilitySlug, (vulnTypes.get(f.vulnerabilitySlug) || 0) + 1);
    }

    let message = `## Scan Summary for ${context.projectName}\n\n`;
    message += `**Scan ID:** ${context.scanId}\n`;
    message += `**Total Findings:** ${total}\n\n`;
    message += `### By Severity\n`;
    message += `- Critical: ${critical}\n`;
    message += `- High: ${high}\n`;
    message += `- Medium: ${medium}\n`;
    message += `- Low: ${low}\n\n`;
    message += `### By Vulnerability Type\n`;
    for (const [type, count] of vulnTypes) {
      message += `- ${type}: ${count}\n`;
    }

    return {
      message,
      relatedFindings: context.findings.slice(0, 5).map((f: any) => ({
        id: f.id,
        vulnerabilityName: f.vulnerabilityName,
        severity: f.severity,
        filePath: f.filePath,
        startLine: f.startLine,
        endLine: f.endLine,
      })),
      suggestedActions: [
        'Show critical findings first',
        'Get remediation for high severity issues',
        'View findings by vulnerability type',
      ],
    };
  }

  private generateRemediationResponse(context: VulnerabilityContextDto): ChatResponseDto {
    // Prioritize by severity
    const priorityFindings = context.findings
      .filter((f: any) => f.severity === 'CRITICAL' || f.severity === 'HIGH')
      .slice(0, 3);

    if (priorityFindings.length === 0) {
      return {
        message:
          'No critical or high severity findings to prioritize. All findings are medium or low severity.',
        relatedFindings: context.findings.slice(0, 3).map((f: any) => ({
          id: f.id,
          vulnerabilityName: f.vulnerabilityName,
          severity: f.severity,
          filePath: f.filePath,
          startLine: f.startLine,
          endLine: f.endLine,
        })),
        suggestedActions: ['View all findings', 'Run AI feedback generation'],
      };
    }

    let message = `## Priority Remediation Guide\n\n`;
    message += `Focus on these **${priorityFindings.length} critical/high** findings first:\n\n`;

    for (const finding of priorityFindings) {
      message += `### ${finding.vulnerabilityName} (${finding.severity})\n`;
      message += `**File:** ${finding.filePath}:${finding.startLine}-${finding.endLine}\n`;
      if (finding.aiFeedback?.remediation) {
        message += `**Fix:** ${finding.aiFeedback.remediation.substring(0, 300)}...\n`;
      } else {
        message += `Run AI feedback for detailed remediation.\n`;
      }
      message += '\n';
    }

    return {
      message,
      relatedFindings: priorityFindings.map((f: any) => ({
        id: f.id,
        vulnerabilityName: f.vulnerabilityName,
        severity: f.severity,
        filePath: f.filePath,
        startLine: f.startLine,
        endLine: f.endLine,
      })),
      suggestedActions: [
        'Get full remediation for each finding',
        'View code context for each finding',
      ],
    };
  }

  private generateSeverityResponse(context: VulnerabilityContextDto): ChatResponseDto {
    const severityOrder = ['CRITICAL', 'HIGH', 'MEDIUM', 'LOW'];
    let message = `## Findings by Severity\n\n`;

    for (const severity of severityOrder) {
      const findings = context.findings.filter((f: any) => f.severity === severity);
      if (findings.length === 0) continue;

      message += `### ${severity} (${findings.length})\n`;
      for (const finding of findings.slice(0, 3)) {
        message += `- **${finding.vulnerabilityName}** in ${finding.filePath}:${finding.startLine}\n`;
      }
      if (findings.length > 3) {
        message += `  ... and ${findings.length - 3} more\n`;
      }
      message += '\n';
    }

    return {
      message,
      relatedFindings: context.findings.slice(0, 10).map((f: any) => ({
        id: f.id,
        vulnerabilityName: f.vulnerabilityName,
        severity: f.severity,
        filePath: f.filePath,
        startLine: f.startLine,
        endLine: f.endLine,
      })),
      suggestedActions: [
        'Show critical findings details',
        'Get remediation for high severity',
      ],
    };
  }

  private generateExplanationResponse(context: VulnerabilityContextDto): ChatResponseDto {
    // Group by vulnerability type
    const byType = new Map<string, any[]>();
    for (const f of context.findings) {
      if (!byType.has(f.vulnerabilitySlug)) {
        byType.set(f.vulnerabilitySlug, []);
      }
      byType.get(f.vulnerabilitySlug)!.push(f);
    }

    let message = `## Vulnerability Explanations\n\n`;

    for (const [type, findings] of byType) {
      const example = findings[0];
      message += `### ${example.vulnerabilityName}\n`;
      message += `**Found:** ${findings.length} time(s)\n`;

      if (example.aiFeedback?.explanation) {
        message += `${example.aiFeedback.explanation.substring(0, 400)}...\n`;
      } else {
        message += `A ${example.vulnerabilityName.toLowerCase()} vulnerability was detected. `;
        message += `Run AI feedback for detailed explanation.\n`;
      }
      message += '\n';
    }

    return {
      message,
      relatedFindings: context.findings.slice(0, 5).map((f: any) => ({
        id: f.id,
        vulnerabilityName: f.vulnerabilityName,
        severity: f.severity,
        filePath: f.filePath,
        startLine: f.startLine,
        endLine: f.endLine,
      })),
      suggestedActions: [
        'Get detailed explanation for specific type',
        'View code examples for each vulnerability',
      ],
    };
  }

  private generateStandardsResponse(context: VulnerabilityContextDto): ChatResponseDto {
    const cweMap = new Map<string, { cwe: string; owasp: string }>();

    for (const f of context.findings) {
      const evidence = f.evidence;
      if (evidence) {
        // Try to extract CWE/OWASP from evidence or use known mappings
        const key = f.vulnerabilitySlug;
        if (!cweMap.has(key)) {
          const cweMapKnown: Record<string, { cwe: string; owasp: string }> = {
            'sql-injection': { cwe: 'CWE-89', owasp: 'A03:2021 (Injection)' },
            'xss': { cwe: 'CWE-79', owasp: 'A07:2021 (Auth Failures)' },
            'path-traversal': { cwe: 'CWE-22', owasp: 'A01:2021 (Broken Access Control)' },
            'command-injection': { cwe: 'CWE-78', owasp: 'A03:2021 (Injection)' },
            'hardcoded-credentials': { cwe: 'CWE-798', owasp: 'A07:2021 (Auth Failures)' },
            'improper-authentication': { cwe: 'CWE-306', owasp: 'A01:2021, A07:2021' },
          };
          cweMap.set(key, cweMapKnown[key] || { cwe: 'Unknown', owasp: 'Unknown' });
        }
      }
    }

    let message = `## CWE & OWASP Mappings\n\n`;

    for (const [type, mapping] of cweMap) {
      const findings = context.findings.filter((f: any) => f.vulnerabilitySlug === type);
      message += `### ${type}\n`;
      message += `**CWE:** ${mapping.cwe}\n`;
      message += `**OWASP:** ${mapping.owasp}\n`;
      message += `**Occurrences:** ${findings.length}\n\n`;
    }

    return {
      message,
      relatedFindings: [],
      suggestedActions: [
        'View CWE details on MITRE',
        'See OWASP Top 10 references',
      ],
    };
  }

  private generateDefaultResponse(
    context: VulnerabilityContextDto,
    query: string,
  ): ChatResponseDto {
    const total = context.findings.length;
    const critical = context.findings.filter((f) => f.severity === 'CRITICAL').length;
    const high = context.findings.filter((f) => f.severity === 'HIGH').length;

    let message = `I can help you with your scan results for **${context.projectName}**.\n\n`;
    message += `**Scan Overview:** ${total} findings (${critical} Critical, ${high} High)\n\n`;
    message += `You can ask me things like:\n`;
    message += `- "Show me the summary"\n`;
    message += `- "What are the critical vulnerabilities?"\n`;
    message += `- "How do I fix SQL injection?"\n`;
    message += `- "Explain the findings in auth.ts"\n`;
    message += `- "Show CWE mappings"\n`;
    message += `- "Give me a remediation guide"\n\n`;
    message += `What would you like to know?`;

    return {
      message,
      relatedFindings: context.findings.slice(0, 3).map((f: any) => ({
        id: f.id,
        vulnerabilityName: f.vulnerabilityName,
        severity: f.severity,
        filePath: f.filePath,
        startLine: f.startLine,
        endLine: f.endLine,
      })),
      suggestedActions: [
        'Show scan summary',
        'List critical vulnerabilities',
        'Get remediation guide',
      ],
    };
  }
}