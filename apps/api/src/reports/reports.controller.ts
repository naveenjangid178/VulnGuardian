import {
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import type { Response } from 'express';

import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard.js';
import { ReportsService } from './reports.service.js';
import { ReportFormat } from '../../generated/prisma/client.js';

interface AuthenticatedRequest {
  user: {
    id: string;
  };
}

@Controller('projects/:projectId')
@UseGuards(JwtAuthGuard)
export class ReportsController {
  constructor(private readonly reportsService: ReportsService) {}

  /**
   * Generate a report for a scan.
   * POST /projects/:projectId/scans/:scanId/reports?format=PDF|JSON
   */
  @Post('scans/:scanId/reports')
  async generateReport(
    @Req() request: AuthenticatedRequest,
    @Param('projectId', ParseUUIDPipe) projectId: string,
    @Param('scanId', ParseUUIDPipe) scanId: string,
    @Query('format') format: ReportFormat,
  ) {
    if (!format || !Object.values(ReportFormat).includes(format)) {
      throw new Error('Invalid format. Must be PDF or JSON');
    }

    return this.reportsService.generateReport(
      request.user.id,
      projectId,
      scanId,
      format,
    );
  }

  /**
   * List all reports for a scan.
   * GET /projects/:projectId/scans/:scanId/reports
   */
  @Get('scans/:scanId/reports')
  async listReports(
    @Req() request: AuthenticatedRequest,
    @Param('projectId', ParseUUIDPipe) projectId: string,
    @Param('scanId', ParseUUIDPipe) scanId: string,
  ) {
    return this.reportsService.listReports(request.user.id, projectId, scanId);
  }

  /**
   * Download a report.
   * GET /projects/:projectId/scans/:scanId/reports/:reportId
   */
  @Get('scans/:scanId/reports/:reportId')
  async downloadReport(
    @Req() request: AuthenticatedRequest,
    @Param('projectId', ParseUUIDPipe) projectId: string,
    @Param('scanId', ParseUUIDPipe) scanId: string,
    @Param('reportId', ParseUUIDPipe) reportId: string,
    @Res() response: Response,
  ) {
    const { filePath, format, reportId: foundReportId } =
      await this.reportsService.getReportForDownload(
        request.user.id,
        projectId,
        scanId,
        reportId,
      );

    const fileName = `scan-report-${foundReportId}.${format.toLowerCase()}`;
    const mimeType = format === ReportFormat.PDF ? 'application/pdf' : 'application/json';

    response.setHeader('Content-Type', mimeType);
    response.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);

    // Stream the file
    response.sendFile(filePath, (err) => {
      if (err) {
        console.error('Error sending file:', err);
        if (!response.headersSent) {
          response.status(500).json({ error: 'Failed to download report' });
        }
      }
    });
  }
}