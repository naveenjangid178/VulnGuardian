import {
  Controller,
  Get,
  Post,
  Param,
  Body,
  ParseUUIDPipe,
  HttpCode,
  HttpStatus,
  UseGuards,
  Req,
} from '@nestjs/common';
import { ApiTags, ApiOperation, ApiResponse, ApiBearerAuth } from '@nestjs/swagger';

import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard.js';

import { AiFeedbackService } from './ai-feedback.service.js';
import { GenerateFeedbackDto, GenerateFeedbackBatchDto } from './dto/generate-feedback.dto.js';
import { AiFeedbackResult } from './ai-feedback.service.js';

interface AuthenticatedRequest {
  user: {
    id: string;
  };
}

@ApiTags('AI Feedback')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('projects/:projectId')
export class AiFeedbackController {
  constructor(private readonly aiFeedbackService: AiFeedbackService) {}

  /**
   * Generate AI feedback for a specific finding
   * POST /projects/:projectId/findings/:findingId/ai-feedback
   */
  @Post('findings/:findingId/ai-feedback')
  @ApiOperation({
    summary: 'Generate AI feedback for a finding',
    description:
      'Generates explanation, impact analysis, remediation guidance, and learning feedback for a security finding using an LLM. This is enrichment only - not used for detection.',
  })
  @ApiResponse({
    status: 200,
    description: 'AI feedback generated successfully',
    schema: {
      type: 'object',
      properties: {
        feedback: {
          type: 'object',
          properties: {
            explanation: { type: 'string' },
            impact: { type: 'string' },
            remediation: { type: 'string' },
            learningFeedback: { type: 'string' },
          },
        },
        model: { type: 'string' },
        promptVersion: { type: 'string' },
      },
    },
  })
  @ApiResponse({ status: 404, description: 'Finding not found' })
  @ApiResponse({ status: 429, description: 'AI service rate limit exceeded' })
  @ApiResponse({ status: 500, description: 'AI service error' })
  @HttpCode(HttpStatus.OK)
  async generateFeedback(
    @Req() request: AuthenticatedRequest,
    @Param('projectId', ParseUUIDPipe) projectId: string,
    @Param('findingId', ParseUUIDPipe) findingId: string,
    @Body() dto: GenerateFeedbackDto,
  ): Promise<AiFeedbackResult> {
    // Verify the finding belongs to the project (via scan)
    const finding = await this.aiFeedbackService['prisma'].finding.findFirst({
      where: {
        id: findingId,
        scan: { projectId },
      },
      select: { id: true },
    });

    if (!finding) {
      throw new (await import('@nestjs/common')).NotFoundException('Finding not found in this project');
    }

    // If forceRegenerate is true, delete existing and regenerate
    if (dto.forceRegenerate === 'true') {
      return this.aiFeedbackService.regenerateFeedback(findingId);
    }

    // Otherwise, generate (will return cached if exists)
    return this.aiFeedbackService.generateFeedback(findingId);
  }

  /**
   * Get existing AI feedback for a finding
   * GET /projects/:projectId/findings/:findingId/ai-feedback
   */
  @Get('findings/:findingId/ai-feedback')
  @ApiOperation({
    summary: 'Get AI feedback for a finding',
    description: 'Retrieves existing AI feedback for a finding if it has been generated.',
  })
  @ApiResponse({
    status: 200,
    description: 'AI feedback retrieved successfully',
  })
  @ApiResponse({ status: 404, description: 'Finding or feedback not found' })
  async getFeedback(
    @Req() request: AuthenticatedRequest,
    @Param('projectId', ParseUUIDPipe) projectId: string,
    @Param('findingId', ParseUUIDPipe) findingId: string,
  ) {
    const finding = await this.aiFeedbackService['prisma'].finding.findFirst({
      where: {
        id: findingId,
        scan: { projectId },
      },
      select: { id: true },
    });

    if (!finding) {
      throw new (await import('@nestjs/common')).NotFoundException('Finding not found in this project');
    }

    const feedback = await this.aiFeedbackService.getFeedback(findingId);

    if (!feedback) {
      throw new (await import('@nestjs/common')).NotFoundException(
        'AI feedback not generated yet. Call POST to generate.',
      );
    }

    return feedback;
  }

  /**
   * Batch generate AI feedback for multiple findings
   * POST /projects/:projectId/findings/ai-feedback/batch
   */
  @Post('findings/ai-feedback/batch')
  @ApiOperation({
    summary: 'Batch generate AI feedback for multiple findings',
    description:
      'Generates AI feedback for multiple findings in a single request. Useful after a scan completes to generate feedback for all findings.',
  })
  @ApiResponse({
    status: 200,
    description: 'Batch AI feedback generation completed',
    schema: {
      type: 'object',
      properties: {
        results: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              findingId: { type: 'string' },
              success: { type: 'boolean' },
              feedback: { type: 'object' },
              error: { type: 'string' },
            },
          },
        },
        total: { type: 'number' },
        successful: { type: 'number' },
        failed: { type: 'number' },
      },
    },
  })
  @HttpCode(HttpStatus.OK)
  async generateFeedbackBatch(
    @Req() request: AuthenticatedRequest,
    @Param('projectId', ParseUUIDPipe) projectId: string,
    @Body() dto: GenerateFeedbackBatchDto,
  ) {
    // Verify all findings belong to the project
    const findings = await this.aiFeedbackService['prisma'].finding.findMany({
      where: {
        id: { in: dto.findingIds },
        scan: { projectId },
      },
      select: { id: true },
    });

    const validFindingIds = findings.map((f) => f.id);
    const invalidIds = dto.findingIds.filter((id) => !validFindingIds.includes(id));

    if (invalidIds.length > 0) {
      throw new (await import('@nestjs/common')).BadRequestException(
        `Findings not found in this project: ${invalidIds.join(', ')}`,
      );
    }

    const results = await this.aiFeedbackService.generateFeedbackBatch(validFindingIds);

    return {
      results: validFindingIds.map((findingId, index) => {
        const result = results[index];
        if (result) {
          return {
            findingId,
            success: true,
            feedback: {
              ...result.feedback,
              model: result.model,
              promptVersion: result.promptVersion,
            },
          };
        }
        return {
          findingId,
          success: false,
          error: 'Generation failed',
        };
      }),
      total: validFindingIds.length,
      successful: results.length,
      failed: validFindingIds.length - results.length,
    };
  }
}