import { Injectable } from '@nestjs/common';

export interface CorrelationDetection {
  id: string;
  sourceFileId: string;
  vulnerabilityId: string;
  detectorType: string;
  startLine: number;
  endLine: number;
  confidence: number;
}

export interface CorrelatedDetectionGroup {
  sourceFileId: string;
  vulnerabilityId: string;
  startLine: number;
  endLine: number;
  detections: CorrelationDetection[];
  confidence: number;
  detectorTypes: string[];
}

interface Range {
  start: number;
  end: number;
}

function rangesOverlap(range1: Range, range2: Range): boolean {
  return range1.start <= range2.end && range2.start <= range1.end;
}

function rangesAreNearby(range1: Range, range2: Range, maxDistance = 3): boolean {
  const distance = Math.max(0, Math.max(range1.start, range2.start) - Math.min(range1.end, range2.end) - 1);
  return distance <= maxDistance;
}

function mergeRanges(range1: Range, range2: Range): Range {
  return {
    start: Math.min(range1.start, range2.start),
    end: Math.max(range1.end, range2.end),
  };
}

function aggregateConfidence(confidences: number[]): number {
  if (confidences.length === 0) return 0;
  if (confidences.length === 1) return confidences[0];

  // Use probabilistic OR: 1 - product of (1 - c_i)
  // This properly combines independent detector confidences
  const combined = 1 - confidences.reduce((acc, c) => acc * (1 - c), 1);
  return Math.min(combined, 1);
}

@Injectable()
export class FindingCorrelationService {
  /**
   * Correlate detections from different detectors for the same vulnerability.
   * Handles overlapping and nearby source ranges.
   */
  correlate(detections: CorrelationDetection[]): CorrelatedDetectionGroup[] {
    // Filter valid detections
    const validDetections = detections.filter((detection) => {
      if (
        !Number.isInteger(detection.startLine) ||
        !Number.isInteger(detection.endLine) ||
        detection.startLine < 1 ||
        detection.endLine < detection.startLine ||
        !Number.isFinite(detection.confidence) ||
        detection.confidence < 0 ||
        detection.confidence > 1
      ) {
        return false;
      }
      return true;
    });

    // Group by vulnerability ID first
    const byVulnerability = new Map<string, CorrelationDetection[]>();
    for (const detection of validDetections) {
      const group = byVulnerability.get(detection.vulnerabilityId) ?? [];
      group.push(detection);
      byVulnerability.set(detection.vulnerabilityId, group);
    }

    const allGroups: CorrelatedDetectionGroup[] = [];

    // Process each vulnerability separately
    for (const [vulnerabilityId, vulnDetections] of byVulnerability) {
      // Group by source file
      const byFile = new Map<string, CorrelationDetection[]>();
      for (const detection of vulnDetections) {
        const group = byFile.get(detection.sourceFileId) ?? [];
        group.push(detection);
        byFile.set(detection.sourceFileId, group);
      }

      // Process each file's detections
      for (const [sourceFileId, fileDetections] of byFile) {
        const groups = this.correlateFileDetections(fileDetections, vulnerabilityId, sourceFileId);
        allGroups.push(...groups);
      }
    }

    return allGroups;
  }

  /**
   * Correlate detections within a single file for a single vulnerability.
   * Merges overlapping and nearby ranges.
   */
  private correlateFileDetections(
    detections: CorrelationDetection[],
    vulnerabilityId: string,
    sourceFileId: string,
  ): CorrelatedDetectionGroup[] {
    if (detections.length === 0) return [];

    // Sort by start line
    const sorted = [...detections].sort((a, b) => a.startLine - b.startLine);

    const mergedGroups: CorrelatedDetectionGroup[] = [];

    for (const detection of sorted) {
      const range: Range = { start: detection.startLine, end: detection.endLine };
      let merged = false;

      // Try to merge with existing groups
      for (const group of mergedGroups) {
        const groupRange: Range = { start: group.startLine, end: group.endLine };

        if (rangesOverlap(range, groupRange) || rangesAreNearby(range, groupRange)) {
          // Merge into this group
          const newRange = mergeRanges(groupRange, range);
          group.startLine = newRange.start;
          group.endLine = newRange.end;
          group.detections.push(detection);
          group.detectorTypes = [...new Set([...group.detectorTypes, detection.detectorType])];
          group.confidence = aggregateConfidence(group.detections.map((d) => d.confidence));
          merged = true;
          break;
        }
      }

      if (!merged) {
        // Create new group
        mergedGroups.push({
          sourceFileId,
          vulnerabilityId,
          startLine: detection.startLine,
          endLine: detection.endLine,
          detections: [detection],
          detectorTypes: [detection.detectorType],
          confidence: detection.confidence,
        });
      }
    }

    // Post-process: merge any groups that became overlapping/nearby after initial pass
    let changed = true;
    while (changed) {
      changed = false;
      for (let i = 0; i < mergedGroups.length; i++) {
        for (let j = i + 1; j < mergedGroups.length; j++) {
          const range1: Range = { start: mergedGroups[i].startLine, end: mergedGroups[i].endLine };
          const range2: Range = { start: mergedGroups[j].startLine, end: mergedGroups[j].endLine };

          if (rangesOverlap(range1, range2) || rangesAreNearby(range1, range2)) {
            // Merge group j into group i
            const newRange = mergeRanges(range1, range2);
            mergedGroups[i].startLine = newRange.start;
            mergedGroups[i].endLine = newRange.end;
            mergedGroups[i].detections.push(...mergedGroups[j].detections);
            mergedGroups[i].detectorTypes = [
              ...new Set([...mergedGroups[i].detectorTypes, ...mergedGroups[j].detectorTypes]),
            ];
            mergedGroups[i].confidence = aggregateConfidence(
              mergedGroups[i].detections.map((d) => d.confidence),
            );
            mergedGroups.splice(j, 1);
            changed = true;
            break;
          }
        }
        if (changed) break;
      }
    }

    return mergedGroups;
  }

  /**
   * Create Finding records from correlated groups and persist them to the database.
   */
  async createFindingsFromGroups(
    prisma: any,
    scanId: string,
    groups: CorrelatedDetectionGroup[],
    severityMap: Map<string, string>,
  ): Promise<any[]> {
    const findingsData = groups.map((group) => {
      const severity = severityMap.get(group.vulnerabilityId) || 'MEDIUM';
      const evidence = this.buildFindingEvidence(group);

      return {
        scanId,
        vulnerabilityId: group.vulnerabilityId,
        sourceFileId: group.sourceFileId,
        severity,
        confidence: group.confidence,
        startLine: group.startLine,
        endLine: group.endLine,
        startColumn: null,
        endColumn: null,
        evidence: evidence as any,
      };
    });

    if (findingsData.length === 0) {
      return [];
    }

    return prisma.finding.createMany({
      data: findingsData,
    });
  }

  /**
   * Build evidence object for a Finding from correlated detections.
   */
  private buildFindingEvidence(group: CorrelatedDetectionGroup): object {
    const detectionDetails = group.detections.map((d) => ({
      detectorType: d.detectorType,
      confidence: d.confidence,
      startLine: d.startLine,
      endLine: d.endLine,
    }));

    const detectorTypes = [...new Set(group.detectorTypes)];
    const hasMultipleDetectors = detectorTypes.length > 1;

    return {
      correlated: true,
      detectorTypes,
      detectionCount: group.detections.length,
      hasMultipleDetectors,
      detections: detectionDetails,
      range: {
        startLine: group.startLine,
        endLine: group.endLine,
      },
    };
  }
}