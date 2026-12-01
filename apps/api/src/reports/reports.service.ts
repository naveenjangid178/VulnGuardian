import {
  Injectable,
  NotFoundException,
  InternalServerErrorException,
  BadRequestException,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { writeFile, mkdir } from 'node:fs/promises';
import { join, dirname, resolve, relative, sep } from 'node:path';

import { PrismaService } from '../prisma/prisma.service.js';
import { ReportFormat, ReportStatus } from '../../generated/prisma/client.js';

interface FindingWithRelations {
  id: string;
  severity: string;
  confidence: number;
  startLine: number;
  startColumn: number | null;
  endLine: number;
  endColumn: number | null;
  evidence: any;
  sourceFile: {
    path: string;
    language: string;
  };
  vulnerability: {
    name: string;
    slug: string;
    description: string | null;
  };
}

interface ScanWithFindings {
  id: string;
  status: string;
  scannerVersion: string | null;
  modelVersion: string | null;
  startedAt: Date | null;
  completedAt: Date | null;
  createdAt: Date;
  snapshot: {
    id: string;
    version: number;
    contentHash: string;
  };
  project: {
    id: string;
    name: string;
  };
  findings: FindingWithRelations[];
}

@Injectable()
export class ReportsService {
  private readonly basePath = resolve(
    process.env.STORAGE_BASE_PATH ?? resolve(process.cwd(), 'storage'),
  );

  constructor(private readonly prisma: PrismaService) {}

  /**
   * Generate a report for a scan.
   */
  async generateReport(
    userId: string,
    projectId: string,
    scanId: string,
    format: ReportFormat,
  ): Promise<{ reportId: string; format: ReportFormat }> {
    // Verify user has access to the project
    const project = await this.prisma.project.findFirst({
      where: {
        id: projectId,
        OR: [{ ownerId: userId }, { members: { some: { userId } } }],
      },
      select: { id: true },
    });

    if (!project) {
      throw new NotFoundException('Project not found');
    }

    // Verify scan belongs to project
    const scan = await this.prisma.scan.findFirst({
      where: {
        id: scanId,
        projectId,
      },
      select: { id: true, status: true },
    });

    if (!scan) {
      throw new NotFoundException('Scan not found');
    }

    if (scan.status !== 'COMPLETED') {
      throw new BadRequestException('Report can only be generated for completed scans');
    }

    // Create report record
    const reportId = randomUUID();
    const storageKey = `reports/${projectId}/${scanId}/${reportId}.${format.toLowerCase()}`;

    const report = await this.prisma.report.create({
      data: {
        id: reportId,
        scanId,
        format,
        status: ReportStatus.QUEUED,
        storageKey,
      },
    });

    // Generate report asynchronously
    this.generateReportAsync(reportId, scanId, format).catch(async (error) => {
      await this.prisma.report.update({
        where: { id: reportId },
        data: {
          status: ReportStatus.FAILED,
        },
      });
      console.error(`Report generation failed for ${reportId}:`, error);
    });

    return { reportId: report.id, format: report.format };
  }

  /**
   * Generate report content asynchronously.
   */
  private async generateReportAsync(
    reportId: string,
    scanId: string,
    format: ReportFormat,
  ): Promise<void> {
    await this.prisma.report.update({
      where: { id: reportId },
      data: { status: ReportStatus.GENERATING },
    });

    const scan = await this.getScanWithFindings(scanId);

    let content: Buffer;
    let mimeType: string;

    if (format === ReportFormat.PDF) {
      content = await this.generatePDFReport(scan);
      mimeType = 'application/pdf';
    } else {
      content = await this.generateJSONReport(scan);
      mimeType = 'application/json';
    }

    const report = await this.prisma.report.findUnique({
      where: { id: reportId },
      select: { storageKey: true },
    });

    if (!report || !report.storageKey) {
      throw new InternalServerErrorException('Report storage key not found');
    }

    await this.saveReportFile(report.storageKey, content);

    await this.prisma.report.update({
      where: { id: reportId },
      data: {
        status: ReportStatus.COMPLETED,
        generatedAt: new Date(),
      },
    });
  }

  /**
   * Get scan with all findings and relations.
   */
  private async getScanWithFindings(scanId: string): Promise<ScanWithFindings> {
    const scan = await this.prisma.scan.findUnique({
      where: { id: scanId },
      include: {
        snapshot: {
          select: { id: true, version: true, contentHash: true },
        },
        project: {
          select: { id: true, name: true },
        },
        findings: {
          orderBy: [
            { severity: 'desc' },
            { confidence: 'desc' },
            { createdAt: 'asc' },
          ],
          include: {
            sourceFile: {
              select: { path: true, language: true },
            },
            vulnerability: {
              select: { name: true, slug: true, description: true },
            },
          },
        },
      },
    });

    if (!scan) {
      throw new NotFoundException('Scan not found');
    }

    return scan as unknown as ScanWithFindings;
  }

  /**
   * Generate PDF report using a simple text-based approach.
   * For production, consider using pdfkit or puppeteer.
   */
  private async generatePDFReport(scan: ScanWithFindings): Promise<Buffer> {
    // Since we don't have pdfkit installed, we'll generate a structured text report
    // that can be converted to PDF. In production, you'd use pdfkit or puppeteer.
    const lines: string[] = [];

    lines.push('VULNGUARDIAN SECURITY SCAN REPORT');
    lines.push('='.repeat(60));
    lines.push('');
    lines.push(`Project: ${scan.project.name}`);
    lines.push(`Scan ID: ${scan.id}`);
    lines.push(`Snapshot Version: ${scan.snapshot.version}`);
    lines.push(`Content Hash: ${scan.snapshot.contentHash}`);
    lines.push(`Scan Status: ${scan.status}`);
    lines.push(`Scanner Version: ${scan.scannerVersion || 'N/A'}`);
    lines.push(`Model Version: ${scan.modelVersion || 'N/A'}`);
    lines.push(`Started: ${scan.startedAt?.toISOString() || 'N/A'}`);
    lines.push(`Completed: ${scan.completedAt?.toISOString() || 'N/A'}`);
    lines.push(`Report Generated: ${new Date().toISOString()}`);
    lines.push('');
    lines.push('FINDINGS SUMMARY');
    lines.push('-'.repeat(60));

    const severityCounts = scan.findings.reduce((acc, f) => {
      acc[f.severity] = (acc[f.severity] || 0) + 1;
      return acc;
    }, {} as Record<string, number>);

    lines.push(`Total Findings: ${scan.findings.length}`);
    for (const [severity, count] of Object.entries(severityCounts)) {
      lines.push(`  ${severity}: ${count}`);
    }
    lines.push('');

    if (scan.findings.length === 0) {
      lines.push('No vulnerabilities found.');
    } else {
      lines.push('DETAILED FINDINGS');
      lines.push('='.repeat(60));

      for (let i = 0; i < scan.findings.length; i++) {
        const finding = scan.findings[i];
        lines.push('');
        lines.push(`Finding #${i + 1}`);
        lines.push('-'.repeat(40));
        lines.push(`ID: ${finding.id}`);
        lines.push(`Vulnerability: ${finding.vulnerability.name} (${finding.vulnerability.slug})`);
        lines.push(`Severity: ${finding.severity}`);
        lines.push(`Confidence: ${(finding.confidence * 100).toFixed(1)}%`);
        lines.push(`File: ${finding.sourceFile.path}`);
        lines.push(`Language: ${finding.sourceFile.language}`);
        lines.push(`Location: Lines ${finding.startLine}-${finding.endLine}`);
        if (finding.startColumn && finding.endColumn) {
          lines.push(`  Columns ${finding.startColumn}-${finding.endColumn}`);
        }
        lines.push(`Description: ${finding.vulnerability.description || 'N/A'}`);

        if (finding.evidence) {
          lines.push('Evidence:');
          const evidence = finding.evidence as any;
          if (evidence.correlated) {
            lines.push(`  Correlated from ${evidence.detectionCount} detections`);
            lines.push(`  Detectors: ${evidence.detectorTypes.join(', ')}`);
            lines.push(`  Multiple Detectors: ${evidence.hasMultipleDetectors ? 'Yes' : 'No'}`);
          }
          if (evidence.detections) {
            for (const det of evidence.detections) {
              lines.push(
                `  - ${det.detectorType}: confidence ${(det.confidence * 100).toFixed(1)}% (lines ${det.startLine}-${det.endLine})`,
              );
            }
          }
        }
      }
    }

    lines.push('');
    lines.push('='.repeat(60));
    lines.push('END OF REPORT');

    const content = lines.join('\n');
    return Buffer.from(content, 'utf-8');
  }

  /**
   * Generate JSON report.
   */
  private async generateJSONReport(scan: ScanWithFindings): Promise<Buffer> {
    const report = {
      metadata: {
        projectName: scan.project.name,
        projectId: scan.project.id,
        scanId: scan.id,
        snapshotVersion: scan.snapshot.version,
        contentHash: scan.snapshot.contentHash,
        scanStatus: scan.status,
        scannerVersion: scan.scannerVersion,
        modelVersion: scan.modelVersion,
        startedAt: scan.startedAt?.toISOString(),
        completedAt: scan.completedAt?.toISOString(),
        generatedAt: new Date().toISOString(),
      },
      summary: {
        totalFindings: scan.findings.length,
        bySeverity: scan.findings.reduce((acc, f) => {
          acc[f.severity] = (acc[f.severity] || 0) + 1;
          return acc;
        }, {} as Record<string, number>),
      },
      findings: scan.findings.map((finding) => ({
        id: finding.id,
        vulnerability: {
          name: finding.vulnerability.name,
          slug: finding.vulnerability.slug,
          description: finding.vulnerability.description,
        },
        severity: finding.severity,
        confidence: finding.confidence,
        location: {
          file: finding.sourceFile.path,
          language: finding.sourceFile.language,
          startLine: finding.startLine,
          startColumn: finding.startColumn,
          endLine: finding.endLine,
          endColumn: finding.endColumn,
        },
        evidence: finding.evidence,
      })),
    };

    return Buffer.from(JSON.stringify(report, null, 2), 'utf-8');
  }

  /**
   * Save report file to storage.
   */
  private async saveReportFile(storageKey: string, content: Buffer): Promise<void> {
    const filePath = this.resolveStoragePath(storageKey);

    try {
      await mkdir(dirname(filePath), { recursive: true });
      await writeFile(filePath, content);
    } catch {
      throw new InternalServerErrorException('Failed to save report file');
    }
  }

  /**
   * Resolve storage path safely.
   */
  private resolveStoragePath(storageKey: string): string {
    if (!storageKey || !storageKey.trim()) {
      throw new BadRequestException('Storage key is required');
    }

    const normalizedKey = storageKey.trim().replace(/\\/g, '/');
    const segments = normalizedKey.split('/');

    if (
      normalizedKey.startsWith('/') ||
      segments.some((segment) => segment === '..' || segment === '.' || segment === '')
    ) {
      throw new BadRequestException('Invalid storage key');
    }

    const filePath = resolve(this.basePath, ...segments);
    const relativePath = relative(this.basePath, filePath);

    if (relativePath === '..' || relativePath.startsWith(`..${sep}`)) {
      throw new BadRequestException('Invalid storage key');
    }

    return filePath;
  }

  /**
   * List reports for a scan.
   */
  async listReports(userId: string, projectId: string, scanId: string) {
    // Verify user has access to the project
    const project = await this.prisma.project.findFirst({
      where: {
        id: projectId,
        OR: [{ ownerId: userId }, { members: { some: { userId } } }],
      },
      select: { id: true },
    });

    if (!project) {
      throw new NotFoundException('Project not found');
    }

    // Verify scan belongs to project
    const scan = await this.prisma.scan.findFirst({
      where: { id: scanId, projectId },
      select: { id: true },
    });

    if (!scan) {
      throw new NotFoundException('Scan not found');
    }

    return this.prisma.report.findMany({
      where: { scanId },
      orderBy: { createdAt: 'desc' },
      select: {
        id: true,
        format: true,
        status: true,
        generatedAt: true,
        createdAt: true,
        updatedAt: true,
      },
    });
  }

  /**
   * Get report for download.
   */
  async getReportForDownload(userId: string, projectId: string, scanId: string, reportId: string) {
    // Verify user has access to the project
    const project = await this.prisma.project.findFirst({
      where: {
        id: projectId,
        OR: [{ ownerId: userId }, { members: { some: { userId } } }],
      },
      select: { id: true },
    });

    if (!project) {
      throw new NotFoundException('Project not found');
    }

    // Verify scan belongs to project
    const scan = await this.prisma.scan.findFirst({
      where: { id: scanId, projectId },
      select: { id: true },
    });

    if (!scan) {
      throw new NotFoundException('Scan not found');
    }

    const report = await this.prisma.report.findFirst({
      where: { id: reportId, scanId },
      select: {
        id: true,
        format: true,
        status: true,
        storageKey: true,
        generatedAt: true,
      },
    });

    if (!report) {
      throw new NotFoundException('Report not found');
    }

    if (report.status !== ReportStatus.COMPLETED) {
      throw new BadRequestException('Report is not ready for download');
    }

    if (!report.storageKey) {
      throw new InternalServerErrorException('Report file not found');
    }

    const filePath = this.resolveStoragePath(report.storageKey);

    return {
      filePath,
      format: report.format,
      reportId: report.id,
    };
  }
}