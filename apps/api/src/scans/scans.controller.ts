
import {
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  Req,
  UseGuards,
  HttpCode,
  HttpStatus,
} from '@nestjs/common';
import { ApiTags, ApiOperation, ApiResponse, ApiBearerAuth } from '@nestjs/swagger';

import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard.js';
import { ScansService } from './scans.service.js';

interface AuthenticatedRequest {
  user: {
    id: string;
  };
}

@ApiTags('Scans')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('projects/:projectId')
export class ScansController {
  constructor(
    private readonly scansService: ScansService,
  ) {}

  // Start a scan for a project's source snapshot.
  @Post('snapshots/:snapshotId/scan')
  @ApiOperation({ summary: 'Start a security scan for a source snapshot' })
  @ApiResponse({ status: 200, description: 'Scan started' })
  scanSnapshot(
    @Req() request: AuthenticatedRequest,
    @Param('projectId', ParseUUIDPipe) projectId: string,
    @Param('snapshotId', ParseUUIDPipe) snapshotId: string,
  ) {
    return this.scansService.scanSnapshot(
      request.user.id,
      projectId,
      snapshotId,
    );
  }

  // List scans belonging to a project.
  @Get('scans')
  @ApiOperation({ summary: 'List all scans for a project' })
  findScanHistory(
    @Req() request: AuthenticatedRequest,
    @Param('projectId', ParseUUIDPipe) projectId: string,
  ) {
    return this.scansService.findScanHistory(
      request.user.id,
      projectId,
    );
  }

  // Retrieve a scan and its detection details.
  @Get('scans/:scanId')
  @ApiOperation({ summary: 'Get scan details including detections and findings' })
  findScanDetails(
    @Req() request: AuthenticatedRequest,
    @Param('projectId', ParseUUIDPipe) projectId: string,
    @Param('scanId', ParseUUIDPipe) scanId: string,
  ) {
    return this.scansService.findScanDetails(
      request.user.id,
      projectId,
      scanId,
    );
  }

  // Trigger AI feedback generation for all findings in a scan
  @Post('scans/:scanId/ai-feedback')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Generate AI feedback for all findings in a scan',
    description:
      'Triggers AI feedback generation (explanation, impact, remediation, learning) for all findings in the scan. This runs asynchronously.',
  })
  @ApiResponse({ status: 200, description: 'AI feedback generation triggered' })
  @ApiResponse({ status: 404, description: 'Scan not found' })
  async generateAiFeedback(
    @Req() request: AuthenticatedRequest,
    @Param('projectId', ParseUUIDPipe) projectId: string,
    @Param('scanId', ParseUUIDPipe) scanId: string,
  ) {
    // Verify scan belongs to project
    const scan = await this.scansService.findScanDetails(
      request.user.id,
      projectId,
      scanId,
    );

    if (!scan) {
      throw new (await import('@nestjs/common')).NotFoundException('Scan not found');
    }

    // Get all finding IDs for this scan
    const findings = await this.scansService['prisma'].finding.findMany({
      where: { scanId },
      select: { id: true },
    });

    if (findings.length === 0) {
      return {
        message: 'No findings in this scan to generate AI feedback for',
        findingCount: 0,
      };
    }

    // Trigger AI feedback generation asynchronously
    const findingIds = findings.map((f) => f.id);
    this.scansService['triggerAiFeedbackGeneration'](scanId, findingIds).catch((error) => {
      // Error is logged in the service
    });

    return {
      message: `AI feedback generation triggered for ${findingIds.length} findings`,
      findingCount: findingIds.length,
      findingIds,
    };
  }
}
