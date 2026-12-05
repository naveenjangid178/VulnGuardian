import {
  Controller,
  Post,
  Body,
  Get,
  Query,
  UseGuards,
  Request,
  HttpCode,
  HttpStatus,
  Param,
  Delete,
  Patch,
} from '@nestjs/common';
import { ApiTags, ApiOperation, ApiBearerAuth, ApiResponse, ApiParam } from '@nestjs/swagger';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard.js';
import { ChatbotService } from './chatbot.service.js';
import {
  ChatRequestDto,
  ChatResponseDto,
  VulnerabilityContextDto,
  ChatHistoryResponseDto,
  ChatSessionDetailDto,
  ChatSessionDto,
  CreateChatSessionDto,
} from './chatbot.dto.js';

@ApiTags('Chatbot')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('chatbot')
export class ChatbotController {
  constructor(private readonly chatbotService: ChatbotService) {}

  @Post('chat')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Send a message to the security chatbot',
    description:
      'Process a chat message and return a context-aware response based on the user\'s vulnerability scan data',
  })
  @ApiResponse({
    status: 200,
    description: 'Chatbot response with vulnerability context',
    type: ChatResponseDto,
  })
  @ApiResponse({ status: 401, description: 'Unauthorized' })
  async chat(
    @Request() req: any,
    @Body() chatRequest: ChatRequestDto,
  ): Promise<ChatResponseDto> {
    const userId = req.user.sub;
    return this.chatbotService.generateResponse(userId, chatRequest);
  }

  @Get('context')
  @ApiOperation({
    summary: 'Get vulnerability context for chatbot',
    description:
      'Retrieve the vulnerability scan data that the chatbot uses for context-aware responses',
  })
  @ApiResponse({
    status: 200,
    description: 'Vulnerability context with findings',
    type: VulnerabilityContextDto,
  })
  @ApiResponse({ status: 404, description: 'No scan data found' })
  async getContext(
    @Request() req: any,
    @Query('projectId') projectId?: string,
    @Query('scanId') scanId?: string,
  ): Promise<VulnerabilityContextDto | null> {
    const userId = req.user.sub;
    return this.chatbotService.getVulnerabilityContext(
      userId,
      projectId,
      scanId,
    );
  }

  // ==================== CHAT HISTORY ENDPOINTS ====================

  @Post('sessions')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({
    summary: 'Create a new chat session',
    description: 'Create a new chat session for the security assistant',
  })
  @ApiResponse({
    status: 201,
    description: 'Created chat session',
    type: ChatSessionDto,
  })
  @ApiResponse({ status: 403, description: 'Forbidden' })
  async createSession(
    @Request() req: any,
    @Body() dto: CreateChatSessionDto,
  ): Promise<ChatSessionDto> {
    const userId = req.user.sub;
    return this.chatbotService.createChatSession(userId, dto);
  }

  @Get('sessions')
  @ApiOperation({
    summary: 'Get chat history',
    description: 'Retrieve all chat sessions for the user, optionally filtered by project',
  })
  @ApiResponse({
    status: 200,
    description: 'List of chat sessions',
    type: ChatHistoryResponseDto,
  })
  async getHistory(
    @Request() req: any,
    @Query('projectId') projectId?: string,
  ): Promise<ChatHistoryResponseDto> {
    const userId = req.user.sub;
    return this.chatbotService.getChatHistory(userId, projectId);
  }

  @Get('sessions/:sessionId')
  @ApiOperation({
    summary: 'Get chat session details',
    description: 'Retrieve a specific chat session with all messages',
  })
  @ApiResponse({
    status: 200,
    description: 'Chat session with messages',
    type: ChatSessionDetailDto,
  })
  @ApiResponse({ status: 404, description: 'Session not found' })
  @ApiParam({ name: 'sessionId', description: 'Chat session ID' })
  async getSession(
    @Request() req: any,
    @Param('sessionId') sessionId: string,
  ): Promise<ChatSessionDetailDto | null> {
    const userId = req.user.sub;
    return this.chatbotService.getChatSession(userId, sessionId);
  }

  @Post('sessions/:sessionId/messages')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Add a message to a chat session',
    description: 'Add a message to an existing chat session',
  })
  @ApiResponse({ status: 200, description: 'Message added' })
  @ApiResponse({ status: 404, description: 'Session not found' })
  @ApiParam({ name: 'sessionId', description: 'Chat session ID' })
  async addMessage(
    @Request() req: any,
    @Param('sessionId') sessionId: string,
    @Body() message: any,
  ): Promise<void> {
    const userId = req.user.sub;
    return this.chatbotService.addMessageToSession(userId, sessionId, message);
  }

  @Patch('sessions/:sessionId')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Update chat session',
    description: 'Update chat session title',
  })
  @ApiResponse({ status: 200, description: 'Session updated' })
  @ApiResponse({ status: 404, description: 'Session not found' })
  @ApiParam({ name: 'sessionId', description: 'Chat session ID' })
  async updateSession(
    @Request() req: any,
    @Param('sessionId') sessionId: string,
    @Body() dto: { title: string },
  ): Promise<void> {
    const userId = req.user.sub;
    return this.chatbotService.updateSessionTitle(userId, sessionId, dto.title);
  }

  @Delete('sessions/:sessionId')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Delete chat session',
    description: 'Delete a chat session and all its messages',
  })
  @ApiResponse({ status: 200, description: 'Session deleted' })
  @ApiResponse({ status: 404, description: 'Session not found' })
  @ApiParam({ name: 'sessionId', description: 'Chat session ID' })
  async deleteSession(
    @Request() req: any,
    @Param('sessionId') sessionId: string,
  ): Promise<void> {
    const userId = req.user.sub;
    return this.chatbotService.deleteChatSession(userId, sessionId);
  }
}