import {
  FindingCorrelationService,
  type CorrelationDetection,
} from './finding-correlation.service.js';

describe('FindingCorrelationService', () => {
  let service: FindingCorrelationService;

  const makeDetection = (
    overrides: Partial<CorrelationDetection> = {},
  ): CorrelationDetection => ({
    id: 'detection-1',
    sourceFileId: 'file-1',
    vulnerabilityId: 'sql-injection',
    detectorType: 'STATIC',
    startLine: 10,
    endLine: 12,
    confidence: 0.8,
    ...overrides,
  });

  beforeEach(() => {
    service = new FindingCorrelationService();
  });

  it('groups detections with the same file, vulnerability, and range', () => {
    const detections = [
      makeDetection({ id: 'detection-1', detectorType: 'STATIC' }),
      makeDetection({
        id: 'detection-2',
        detectorType: 'ML',
        confidence: 0.7,
      }),
    ];

    const result = service.correlate(detections);

    expect(result).toHaveLength(1);
    expect(result[0].detections).toHaveLength(2);
    expect(result[0].confidence).toBeGreaterThan(0.8); // Probabilistic OR should be > max
    expect(result[0].detectorTypes).toContain('STATIC');
    expect(result[0].detectorTypes).toContain('ML');
  });

  it('keeps different files separate', () => {
    const result = service.correlate([
      makeDetection({ id: 'd1' }),
      makeDetection({ id: 'd2', sourceFileId: 'file-2' }),
    ]);

    expect(result).toHaveLength(2);
  });

  it('keeps different vulnerability types separate', () => {
    const result = service.correlate([
      makeDetection({ id: 'd1' }),
      makeDetection({
        id: 'd2',
        vulnerabilityId: 'xss',
      }),
    ]);

    expect(result).toHaveLength(2);
  });

  it('keeps different line ranges separate when not overlapping', () => {
    const result = service.correlate([
      makeDetection({ id: 'd1' }),
      makeDetection({
        id: 'd2',
        startLine: 20,
        endLine: 22,
      }),
    ]);

    expect(result).toHaveLength(2);
  });

  it('merges overlapping ranges', () => {
    const result = service.correlate([
      makeDetection({ id: 'd1', startLine: 10, endLine: 15 }),
      makeDetection({
        id: 'd2',
        startLine: 13,
        endLine: 18,
        confidence: 0.7,
      }),
    ]);

    expect(result).toHaveLength(1);
    expect(result[0].startLine).toBe(10);
    expect(result[0].endLine).toBe(18);
    expect(result[0].detections).toHaveLength(2);
  });

  it('merges nearby ranges (within 3 lines)', () => {
    const result = service.correlate([
      makeDetection({ id: 'd1', startLine: 10, endLine: 12 }),
      makeDetection({
        id: 'd2',
        startLine: 15,
        endLine: 17,
        confidence: 0.7,
      }),
    ]);

    expect(result).toHaveLength(1);
    expect(result[0].startLine).toBe(10);
    expect(result[0].endLine).toBe(17);
  });

  it('keeps ranges separate when gap is more than 3 lines', () => {
    const result = service.correlate([
      makeDetection({ id: 'd1', startLine: 10, endLine: 12 }),
      makeDetection({
        id: 'd2',
        startLine: 17,
        endLine: 19,
        confidence: 0.7,
      }),
    ]);

    expect(result).toHaveLength(2);
  });

  it('aggregates confidence using probabilistic OR', () => {
    const result = service.correlate([
      makeDetection({ id: 'd1', confidence: 0.8 }),
      makeDetection({ id: 'd2', confidence: 0.7 }),
      makeDetection({ id: 'd3', confidence: 0.6 }),
    ]);

    // 1 - (1-0.8)(1-0.7)(1-0.6) = 1 - 0.2*0.3*0.4 = 1 - 0.024 = 0.976
    expect(result[0].confidence).toBeCloseTo(0.976, 3);
  });

  it('ignores invalid confidence and line ranges', () => {
    const result = service.correlate([
      makeDetection({ id: 'valid' }),
      makeDetection({ id: 'bad-confidence', confidence: 1.5 }),
      makeDetection({ id: 'bad-line', startLine: 0 }),
    ]);

    expect(result).toHaveLength(1);
    expect(result[0].detections[0].id).toBe('valid');
  });

  it('returns an empty array when no detections exist', () => {
    expect(service.correlate([])).toEqual([]);
  });

  it('returns empty array when all detections are invalid', () => {
    const result = service.correlate([
      makeDetection({ id: 'bad1', confidence: -0.1 }),
      makeDetection({ id: 'bad2', startLine: 5, endLine: 3 }),
    ]);

    expect(result).toEqual([]);
  });

  it('handles multiple files with overlapping ranges separately', () => {
    const result = service.correlate([
      makeDetection({ id: 'd1', sourceFileId: 'file-1', startLine: 10, endLine: 15 }),
      makeDetection({ id: 'd2', sourceFileId: 'file-1', startLine: 13, endLine: 18 }),
      makeDetection({ id: 'd3', sourceFileId: 'file-2', startLine: 10, endLine: 15 }),
      makeDetection({ id: 'd4', sourceFileId: 'file-2', startLine: 13, endLine: 18 }),
    ]);

    expect(result).toHaveLength(2);
    expect(result[0].detections).toHaveLength(2);
    expect(result[1].detections).toHaveLength(2);
  });

  it('includes all unique detector types in group', () => {
    const result = service.correlate([
      makeDetection({ id: 'd1', detectorType: 'STATIC' }),
      makeDetection({ id: 'd2', detectorType: 'ML' }),
      makeDetection({ id: 'd3', detectorType: 'AST' }),
      makeDetection({ id: 'd4', detectorType: 'SAST_RULE' }),
    ]);

    expect(result[0].detectorTypes).toEqual(
      expect.arrayContaining(['STATIC', 'ML', 'AST', 'SAST_RULE']),
    );
  });
});