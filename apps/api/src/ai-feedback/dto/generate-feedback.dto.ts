import { IsOptional, IsString, IsUUID } from 'class-validator';

/**
 * DTO for generating AI feedback for a finding
 */
export class GenerateFeedbackDto {
  @IsUUID()
  findingId: string;

  @IsOptional()
  @IsString()
  model?: string;

  @IsOptional()
  @IsString()
  promptVersion?: string;

  @IsOptional()
  @IsString()
  forceRegenerate?: string; // 'true' to force regeneration
}

/**
 * DTO for batch generating AI feedback
 */
export class GenerateFeedbackBatchDto {
  @IsString({ each: true })
  @IsUUID(undefined, { each: true })
  findingIds: string[];

  @IsOptional()
  @IsString()
  model?: string;

  @IsOptional()
  @IsString()
  promptVersion?: string;
}

/**
 * DTO for AI feedback response
 */
export class AiFeedbackResponseDto {
  explanation: string;
  impact: string;
  remediation: string;
  learningFeedback: string;
  model: string;
  promptVersion: string;
  createdAt: Date;
  updatedAt: Date;
}

/**
 * DTO for batch feedback response
 */
export class BatchFeedbackResponseDto {
  results: Array<{
    findingId: string;
    success: boolean;
    feedback?: AiFeedbackResponseDto;
    error?: string;
  }>;
  total: number;
  successful: number;
  failed: number;
}