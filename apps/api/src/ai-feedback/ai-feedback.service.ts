import {
  Injectable,
  NotFoundException,
  InternalServerErrorException,
  HttpException,
  HttpStatus,
  Logger,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

import { PrismaService } from '../prisma/prisma.service.js';
import { StorageService } from '../storage/storage.service.js';
import { Prisma } from '../../generated/prisma/client.js';
import { BaseChatModel } from '@langchain/core/language_models/chat_models';
import { HumanMessage, SystemMessage } from '@langchain/core/messages';
import { LLMProviderFactory } from './llm.provider.js';

type JsonValue = Prisma.JsonValue;

interface FindingWithDetails {
  id: string;
  severity: string;
  confidence: number;
  startLine: number;
  startColumn: number | null;
  endLine: number;
  endColumn: number | null;
  evidence: JsonValue | null;
  vulnerability: {
    id: string;
    name: string;
    slug: string;
    description: string | null;
  };
  sourceFile: {
    id: string;
    path: string;
    language: string;
    storageKey: string;
  };
}

interface AiFeedbackInput {
  explanation: string;
  impact: string;
  remediation: string;
  learningFeedback: string;
}

export interface AiFeedbackResult {
  feedback: AiFeedbackInput;
  model: string;
  promptVersion: string;
}

/**
 * AI Feedback Service
 *
 * Generates educational and remediation content for security findings
 * using an LLM. This is ENRICHMENT only - not used for detection.
 *
 * The AI receives finding details and generates:
 * - Explanation: What the vulnerability is and why it matters
 * - Impact: Potential security impact if exploited
 * - Remediation: How to fix the vulnerability
 * - Learning Feedback: Educational content for developers
 */
@Injectable()
export class AiFeedbackService {
  private readonly logger = new Logger(AiFeedbackService.name);
  private readonly model: string;
  private readonly promptVersion: string;
  private readonly rateLimitDelayMs: number;
  private readonly llm: BaseChatModel;
  private lastRequestTime = 0;

  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
    private readonly config: ConfigService,
  ) {
    this.model = this.config.get<string>('LLM_MODEL') ?? this.getDefaultModel();
    this.promptVersion = this.config.get<string>('AI_FEEDBACK_PROMPT_VERSION') ?? '1.0.0';
    this.rateLimitDelayMs = Number(this.config.get<string>('AI_FEEDBACK_RATE_LIMIT_MS') ?? '1000');

    try {
      this.llm = LLMProviderFactory.createFromConfig(this.config);
      this.logger.log(`AI Feedback initialized with model: ${this.model}`);
    } catch (error) {
      this.logger.warn(`AI Feedback not configured: ${error}. Set LLM_PROVIDER and corresponding API key.`);
      this.llm = null as any;
    }
  }

  private getDefaultModel(): string {
    const provider = (this.config.get<string>('LLM_PROVIDER') ?? 'anthropic').toLowerCase();
    switch (provider) {
      case 'openai':
        return 'gpt-4o';
      case 'anthropic':
        return 'claude-3-5-sonnet-20241022';
      case 'gemini':
        return 'gemini-1.5-pro';
      default:
        return 'claude-3-5-sonnet-20241022';
    }
  }

  /**
   * Generate AI feedback for a finding
   * @param findingId - The ID of the finding to generate feedback for
   * @returns The generated AI feedback
   */
  async generateFeedback(findingId: string): Promise<AiFeedbackResult> {
    if (!this.llm) {
      throw new InternalServerErrorException(
        'AI feedback is not configured. Set LLM_PROVIDER and corresponding API key (OPENAI_API_KEY, ANTHROPIC_API_KEY, or GEMINI_API_KEY).',
      );
    }

    // Fetch finding with all related data
    const finding = await this.getFindingWithDetails(findingId);
    if (!finding) {
      throw new NotFoundException(`Finding not found: ${findingId}`);
    }

    // Check if feedback already exists for this model/prompt version
    const existingFeedback = await this.prisma.aIFeedback.findFirst({
      where: {
        findingId,
        model: this.model,
        promptVersion: this.promptVersion,
      },
    });

    if (existingFeedback) {
      this.logger.log(`AI feedback already exists for finding ${findingId}, returning cached`);
      return {
        feedback: {
          explanation: existingFeedback.explanation ?? '',
          impact: existingFeedback.impact ?? '',
          remediation: existingFeedback.remediation ?? '',
          learningFeedback: existingFeedback.learningFeedback ?? '',
        },
        model: existingFeedback.model,
        promptVersion: existingFeedback.promptVersion,
      };
    }

    // Get source code snippet for context
    const codeSnippet = await this.getCodeSnippet(finding);

    // Generate AI feedback
    const feedback = await this.callLlm(finding, codeSnippet);

    // Store in database
    const stored = await this.prisma.aIFeedback.create({
      data: {
        findingId,
        model: this.model,
        promptVersion: this.promptVersion,
        explanation: feedback.explanation,
        impact: feedback.impact,
        remediation: feedback.remediation,
        learningFeedback: feedback.learningFeedback,
      },
    });

    this.logger.log(`Generated AI feedback for finding ${findingId} using model ${this.model} v${this.promptVersion}`);

    return {
      feedback,
      model: stored.model,
      promptVersion: stored.promptVersion,
    };
  }

  /**
   * Generate AI feedback for multiple findings in batch
   * @param findingIds - Array of finding IDs
   * @returns Array of generated feedback results
   */
  async generateFeedbackBatch(findingIds: string[]): Promise<AiFeedbackResult[]> {
    const results: AiFeedbackResult[] = [];

    for (const findingId of findingIds) {
      try {
        const result = await this.generateFeedback(findingId);
        results.push(result);
      } catch (error) {
        this.logger.error(`Failed to generate AI feedback for finding ${findingId}: ${error}`);
        // Continue with other findings
      }
    }

    return results;
  }

  /**
   * Get existing AI feedback for a finding
   * @param findingId - The ID of the finding
   * @returns The AI feedback or null if not found
   */
  async getFeedback(findingId: string) {
    return this.prisma.aIFeedback.findFirst({
      where: { findingId },
      orderBy: { createdAt: 'desc' },
    });
  }

  /**
   * Get AI feedback for a finding with specific model/prompt version
   * @param findingId - The ID of the finding
   * @param model - The model name
   * @param promptVersion - The prompt version
   * @returns The AI feedback or null if not found
   */
  async getFeedbackByVersion(
    findingId: string,
    model: string,
    promptVersion: string,
  ) {
    return this.prisma.aIFeedback.findFirst({
      where: {
        findingId,
        model,
        promptVersion,
      },
    });
  }

  /**
   * Regenerate AI feedback for a finding (force new generation)
   * @param findingId - The ID of the finding
   * @returns The newly generated AI feedback
   */
  async regenerateFeedback(findingId: string): Promise<AiFeedbackResult> {
    // Delete existing feedback for this model/prompt version
    await this.prisma.aIFeedback.deleteMany({
      where: {
        findingId,
        model: this.model,
        promptVersion: this.promptVersion,
      },
    });

    return this.generateFeedback(findingId);
  }

  /**
   * Fetch finding with all related details needed for AI generation
   */
  private async getFindingWithDetails(findingId: string): Promise<FindingWithDetails | null> {
    return this.prisma.finding.findUnique({
      where: { id: findingId },
      select: {
        id: true,
        severity: true,
        confidence: true,
        startLine: true,
        startColumn: true,
        endLine: true,
        endColumn: true,
        evidence: true,
        vulnerability: {
          select: {
            id: true,
            name: true,
            slug: true,
            description: true,
          },
        },
        sourceFile: {
          select: {
            id: true,
            path: true,
            language: true,
            storageKey: true,
          },
        },
      },
    });
  }

  /**
   * Extract code snippet around the finding location
   */
  private async getCodeSnippet(finding: FindingWithDetails): Promise<string> {
    try {
      const content = await this.storage.read(finding.sourceFile.storageKey);
      const lines = content.toString('utf8').split('\n');

      // Get context: 5 lines before and after the finding
      const start = Math.max(0, finding.startLine - 6);
      const end = Math.min(lines.length, finding.endLine + 5);

      const snippetLines = lines.slice(start, end).map((line, index) => {
        const lineNumber = start + index + 1;
        const marker = lineNumber >= finding.startLine && lineNumber <= finding.endLine ? '>>>' : '   ';
        return `${marker} ${lineNumber.toString().padStart(4)}: ${line}`;
      });

      return snippetLines.join('\n');
    } catch (error) {
      this.logger.warn(`Could not read source file for finding context: ${error}`);
      return 'Source code unavailable';
    }
  }

  /**
   * Build the prompt for the LLM
   */
  private buildPrompt(finding: FindingWithDetails, codeSnippet: string): string {
    return `You are a security expert helping developers understand and fix vulnerabilities in their code.

## Finding Details
- **Vulnerability**: ${finding.vulnerability.name} (${finding.vulnerability.slug})
- **Severity**: ${finding.severity}
- **Confidence**: ${(finding.confidence * 100).toFixed(1)}%
- **File**: ${finding.sourceFile.path}
- **Language**: ${finding.sourceFile.language}
- **Lines**: ${finding.startLine}-${finding.endLine}

## Vulnerability Description
${finding.vulnerability.description ?? 'No description available.'}

## Code Context
\`\`\`${finding.sourceFile.language}
${codeSnippet}
\`\`\`

## Evidence
${JSON.stringify(finding.evidence, null, 2)}

## Task
Generate the following four sections. Be concise, practical, and educational.

### 1. Explanation
Explain what this vulnerability is in plain language. Why does it occur? What makes this code pattern dangerous?

### 2. Impact
Describe the potential security impact if this vulnerability is exploited. What could an attacker do? What data or systems are at risk?

### 3. Remediation
Provide specific, actionable steps to fix this vulnerability. Include code examples if helpful. Focus on the most secure approach.

### 4. Learning Feedback
Educational content for the developer: What security principle does this relate to? How can they avoid this pattern in the future? Any related best practices or secure coding guidelines?

---
Format your response as JSON with these exact keys: "explanation", "impact", "remediation", "learningFeedback"`;
  }

  /**
   * Call the LLM using LangChain with rate limiting and safe JSON parsing
   */
  private async callLlm(finding: FindingWithDetails, codeSnippet: string): Promise<AiFeedbackInput> {
    // Rate limiting
    const now = Date.now();
    const timeSinceLastRequest = now - this.lastRequestTime;
    if (timeSinceLastRequest < this.rateLimitDelayMs) {
      await this.sleep(this.rateLimitDelayMs - timeSinceLastRequest);
    }
    this.lastRequestTime = Date.now();

    const prompt = this.buildPrompt(finding, codeSnippet);

    try {
      // Build messages for LangChain
      const systemMessage = new SystemMessage(
        'You are a security expert. Generate clear, accurate, and actionable security feedback. Always respond with valid JSON only - no markdown, no code blocks, no extra text.'
      );
      const humanMessage = new HumanMessage(prompt);

      // Call the LLM directly (Gemini now enforces JSON via responseSchema)
      const response = await this.llm.invoke([systemMessage, humanMessage]);

      // Safely parse the response content
      const rawContent = response.content as string;
      let feedback: AiFeedbackInput;

      try {
        feedback = this.parseJsonSafely(rawContent);
      } catch (parseError) {
        // Log raw response for debugging
        this.logger.error(`JSON parse failed. Raw response: ${rawContent.substring(0, 500)}...`);
        throw new InternalServerErrorException(`Failed to parse AI response as JSON: ${parseError instanceof Error ? parseError.message : String(parseError)}`);
      }

      // Validate required fields
      if (
        !feedback.explanation ||
        !feedback.impact ||
        !feedback.remediation ||
        !feedback.learningFeedback
      ) {
        throw new InternalServerErrorException('AI response missing required fields');
      }

      return feedback;
    } catch (error) {
      // Handle rate limiting errors from different providers
      const errorMessage = error instanceof Error ? error.message : String(error);
      this.logger.error(`LLM call failed: ${errorMessage}`);

      if (
        errorMessage.includes('rate limit') ||
        errorMessage.includes('429') ||
        errorMessage.includes('quota')
      ) {
        throw new HttpException('AI service rate limit exceeded. Please try again later.', HttpStatus.TOO_MANY_REQUESTS);
      }

      throw new InternalServerErrorException('Failed to generate AI feedback');
    }
  }

  /**
   * Safely parse JSON from LLM response, handling common issues like markdown code blocks
   */
  private parseJsonSafely(rawContent: string): AiFeedbackInput {
    if (!rawContent || typeof rawContent !== 'string') {
      throw new Error('Empty or invalid response content');
    }

    let cleaned = rawContent.trim();

    // Remove markdown code fences if present (e.g., ```json\n...\n``` or ```\n...\n```)
    const codeFenceMatch = cleaned.match(/^```(?:json)?\s*\n?([\s\S]*?)\n?```$/);
    if (codeFenceMatch) {
      cleaned = codeFenceMatch[1].trim();
    }

    // Parse JSON
    const parsed = JSON.parse(cleaned);

    // Validate structure
    if (typeof parsed !== 'object' || parsed === null) {
      throw new Error('Parsed JSON is not an object');
    }

    // Ensure all required fields are strings (code snippets in remediation will be properly escaped)
    const requiredFields: (keyof AiFeedbackInput)[] = ['explanation', 'impact', 'remediation', 'learningFeedback'];
    for (const field of requiredFields) {
      if (typeof parsed[field] !== 'string') {
        throw new Error(`Field "${field}" is not a string: ${typeof parsed[field]}`);
      }
    }

    return parsed as AiFeedbackInput;
  }

  private sleep(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }
}