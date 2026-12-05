import { IsString, IsOptional, IsUUID, IsEnum, IsArray } from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export enum ChatMessageRole {
  USER = 'user',
  ASSISTANT = 'assistant',
  SYSTEM = 'system',
}

export class ChatMessageDto {
  @ApiProperty({ enum: ChatMessageRole })
  @IsEnum(ChatMessageRole)
  role: ChatMessageRole;

  @ApiProperty()
  @IsString()
  content: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  scanId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  findingId?: string;
}

export class ChatRequestDto {
  @ApiProperty({ type: [ChatMessageDto] })
  @IsArray()
  messages: ChatMessageDto[];

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  projectId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  scanId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  sessionId?: string;
}

export class ChatResponseDto {
  @ApiProperty()
  message: string;

  @ApiPropertyOptional()
  @IsOptional()
  relatedFindings?: Array<{
    id: string;
    vulnerabilityName: string;
    severity: string;
    filePath: string;
    startLine: number;
    endLine: number;
  }>;

  @ApiPropertyOptional()
  @IsOptional()
  suggestedActions?: string[];

  @ApiPropertyOptional()
  @IsOptional()
  sessionId?: string;
}

export class VulnerabilityContextDto {
  @ApiProperty()
  scanId: string;

  @ApiProperty()
  projectId: string;

  @ApiProperty()
  projectName: string;

  @ApiProperty({ type: [Object] })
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

// Chat History DTOs
export class ChatSessionDto {
  @ApiProperty()
  id: string;

  @ApiProperty()
  title: string;

  @ApiProperty()
  projectId: string;

  @ApiProperty()
  projectName: string;

  @ApiPropertyOptional()
  @IsOptional()
  scanId?: string;

  @ApiProperty()
  createdAt: Date;

  @ApiProperty()
  updatedAt: Date;

  @ApiProperty()
  messageCount: number;
}

export class ChatHistoryResponseDto {
  @ApiProperty({ type: [ChatSessionDto] })
  sessions: ChatSessionDto[];
}

export class ChatSessionDetailDto {
  @ApiProperty()
  id: string;

  @ApiProperty()
  title: string;

  @ApiProperty()
  projectId: string;

  @ApiProperty()
  projectName: string;

  @ApiPropertyOptional()
  @IsOptional()
  scanId?: string;

  @ApiProperty()
  createdAt: Date;

  @ApiProperty()
  updatedAt: Date;

  @ApiProperty({ type: [ChatMessageDto] })
  messages: ChatMessageDto[];
}

export class CreateChatSessionDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  title?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  projectId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  scanId?: string;
}