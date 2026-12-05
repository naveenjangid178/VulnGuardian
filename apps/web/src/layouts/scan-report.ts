export type ScanCompletedDetail = {
  result: unknown;
  projectId?: string;
  projectName?: string;
  fileName?: string;
};

export type Finding = {
  id: string;
  title: string;
  severity: string;
  description: string;
  file: string;
  line: string;
  cwe: string;
  cweDescription?: string;
  owasp?: string;
  owaspDescription?: string;
  evidence: string;
  remediation: string;
  category: string;
  confidence: number | null;
  aiFeedback?: {
    explanation?: string;
    impact?: string;
    remediation?: string;
    learningFeedback?: string;
    model?: string;
    promptVersion?: string;
  };
};

type DataObject = Record<string, unknown>;

export const SCAN_EVENT = "vulnguardian:scan-completed";
export const WORKSPACE_EVENT = "vulnguardian:workspace-update";

function isObject(value: unknown): value is DataObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readValue(object: DataObject, keys: string[]): unknown {
  for (const key of keys) {
    const value = object[key];
    if (value !== undefined && value !== null && value !== "") return value;
  }
  return undefined;
}

function readText(
  object: DataObject,
  keys: string[],
  fallback = "",
): string {
  const value = readValue(object, keys);
  if (typeof value === "string" || typeof value === "number") {
    return String(value);
  }
  return fallback;
}

function readArray(value: unknown): unknown[] | null {
  return Array.isArray(value) ? value : null;
}

/* ---------- Locating data in the response ---------- */

export function findFindingsArray(result: unknown): unknown[] | null {
  // The scanner returns a bare array of findings.
  if (Array.isArray(result)) return result;
  if (!isObject(result)) return null;

  for (const key of [
    "findings",
    "detections",
    "vulnerabilities",
    "issues",
    "results",
  ]) {
    const value = readArray(result[key]);
    if (value !== null) return value;
  }

  for (const key of ["data", "result", "scan", "analysis"]) {
    const nested = result[key];
    if (!Array.isArray(nested) && !isObject(nested)) continue;

    const findings = findFindingsArray(nested);
    if (findings !== null) return findings;
  }

  return null;
}

export function getScanStatus(result: unknown): string {
  if (Array.isArray(result)) return "COMPLETED";
  if (!isObject(result)) return "UNKNOWN";

  const direct = readText(result, ["status", "scan_status", "scanStatus"]);
  if (direct) return direct.toUpperCase();

  for (const key of ["data", "result", "scan"]) {
    const nested = result[key];
    if (Array.isArray(nested) || isObject(nested)) {
      const status = getScanStatus(nested);
      if (status !== "UNKNOWN") return status;
    }
  }

  // A recognised findings list with no status means results were returned.
  return findFindingsArray(result) !== null ? "COMPLETED" : "UNKNOWN";
}

function filePathOf(value: unknown): string {
  if (!isObject(value)) return "";
  return readText(value, ["file_path", "filePath", "filename", "file", "path"]);
}

export function getFilesAnalyzed(result: unknown): number | null {
  if (isObject(result)) {
    const value = readValue(result, [
      "files_analyzed",
      "filesAnalyzed",
      "analyzed_files",
      "files_scanned",
    ]);

    if (typeof value === "number" && Number.isFinite(value)) return value;

    if (typeof value === "string" && value.trim() !== "") {
      const parsed = Number(value);
      if (Number.isFinite(parsed)) return parsed;
    }

    for (const key of ["data", "result", "scan"]) {
      const nested = result[key];
      if (Array.isArray(nested) || isObject(nested)) {
        const count = getFilesAnalyzed(nested);
        if (count !== null) return count;
      }
    }
  }

  // The API does not report a file count: fall back to the number of
  // distinct files that have findings.
  const findings = findFindingsArray(result);
  if (findings === null) return null;

  const files = new Set(findings.map(filePathOf).filter(Boolean));
  return files.size > 0 ? files.size : null;
}

/* ---------- Severity / vulnerability knowledge ---------- */

function normalizeSeverity(value: string): string {
  const normalized = value.trim().toUpperCase();

  if (["CRITICAL", "SEVERE"].includes(normalized)) return "CRITICAL";
  if (["HIGH", "ERROR"].includes(normalized)) return "HIGH";
  if (["MEDIUM", "MODERATE", "WARNING"].includes(normalized)) return "MEDIUM";
  if (["LOW", "MINOR"].includes(normalized)) return "LOW";
  if (["INFO", "INFORMATIONAL", "INFORMATION"].includes(normalized)) {
    return "INFO";
  }

  return normalized || "UNSPECIFIED";
}

// The detector sends no severity, CWE or fix text, so these are derived
// from the vulnerability slug. Adjust to match your own policy.
const VULN_INFO: Record<
  string,
  { title: string; severity: string; cwe: string; remediation: string }
> = {
  "path-traversal": {
    title: "Path traversal",
    severity: "HIGH",
    cwe: "CWE-22",
    remediation:
      "Resolve the final path and verify it stays inside the intended base directory (for example resolved.is_relative_to(BASE_DIR)). Reject names containing path separators or '..', or use an allow-list of file names.",
  },
  "hardcoded-credentials": {
    title: "Hardcoded credentials",
    severity: "HIGH",
    cwe: "CWE-798",
    remediation:
      "Remove the secret from source control, rotate it, and load it from environment variables or a secrets manager.",
  },
  "sql-injection": {
    title: "SQL injection",
    severity: "CRITICAL",
    cwe: "CWE-89",
    remediation:
      "Use parameterized queries (for example cursor.execute('... WHERE username = ?', (username,))) instead of concatenating input into SQL.",
  },
  "command-injection": {
    title: "Command injection",
    severity: "CRITICAL",
    cwe: "CWE-78",
    remediation:
      "Avoid shell execution. Pass arguments as a list (subprocess.run(['ping', '-c', '1', host])) and validate input against an allow-list.",
  },
};

function titleCase(slug: string): string {
  return slug.replace(/[-_]+/g, " ").replace(/^\w/, (c) => c.toUpperCase());
}

function severityFromConfidence(confidence: number | null): string {
  if (confidence === null) return "UNSPECIFIED";
  if (confidence >= 0.9) return "HIGH";
  if (confidence >= 0.7) return "MEDIUM";
  return "LOW";
}

/* ---------- Normalizer ---------- */

export function normalizeFinding(value: unknown, index: number): Finding {
  const item = isObject(value) ? value : {};
  const location = isObject(item.location) ? item.location : {};
  const evidenceObject = isObject(item.evidence) ? item.evidence : {};
  const metadata = isObject(item.metadata) ? item.metadata : {};
  const remediationObject = isObject(item.remediation) ? item.remediation : {};
  const rule = isObject(item.rule) ? item.rule : {};
  const source = isObject(item.source) ? item.source : {};
  const vulnerability = isObject(item.vulnerability) ? item.vulnerability : {};
  const cweObject = isObject(item.cwe) ? item.cwe : isObject(vulnerability.cwe) ? vulnerability.cwe : {};
  const owaspObject = isObject(item.owasp) ? item.owasp : isObject(vulnerability.owasp) ? vulnerability.owasp : {};
  const aiFeedbackObject = isObject(item.aiFeedback) ? item.aiFeedback : isObject(item.ai_feedback) ? item.ai_feedback : {};

  // New API fields (from updated scan response)
  const vulnerabilitySlug = readText(item, ["vulnerabilitySlug", "vulnerability_slug"]);
  const vulnerabilityName = readText(item, ["vulnerabilityName", "vulnerability_name"]);
  const filePath = readText(item, ["filePath", "file_path"]);
  // const fileLanguage = readText(item, ["fileLanguage", "file_language"]); // unused but kept for future use
  const startLineValue = readValue(item, ["startLine", "start_line"]);
  const endLineValue = readValue(item, ["endLine", "end_line"]);
  const detectorTypes = readValue(item, ["detectorTypes", "detector_types"]);
  const detectionCount = readValue(item, ["detectionCount", "detection_count"]);

  const slug = vulnerabilitySlug || readText(item, ["vulnerability_slug", "vulnerabilitySlug"]);
  const info = VULN_INFO[slug];
  const ruleId =
    readText(metadata, ["rule_id", "ruleId"]) ||
    readText(item, ["rule_id", "ruleId"]) ||
    readText(rule, ["id"]);

  const confidenceValue = readValue(item, ["confidence"]);
  const confidence =
    typeof confidenceValue === "number" && Number.isFinite(confidenceValue)
      ? confidenceValue
      : null;

  /* File and line */
  const file =
    filePath ||
    readText(item, ["file_path", "filePath", "filename", "file", "path"]) ||
    readText(location, ["file_path", "filePath", "file", "path"]) ||
    readText(source, ["file", "path", "filename"]) ||
    "File not specified";

  const lineValue =
    startLineValue ??
    readValue(location, ["start_line", "line", "line_number", "lineNumber"]) ??
    readValue(item, ["line", "line_number", "lineNumber", "start_line"]);

  /* Title - use vulnerability name, slug, or rule name */
  const title =
    vulnerabilityName ||
    readText(item, ["title", "name", "rule_name"]) ||
    info?.title ||
    (slug ? titleCase(slug) : "") ||
    readText(rule, ["name", "title", "id"]) ||
    readText(item, ["message", "vulnerability_type", "type"]) ||
    "Security finding";

  /* Severity - use explicit severity from vulnerability or confidence-based */
  const explicitSeverity = readText(item, [
    "severity",
    "risk_level",
    "riskLevel",
    "priority",
  ]);
  const severity = explicitSeverity
    ? normalizeSeverity(explicitSeverity)
    : (info?.severity ?? severityFromConfidence(confidence));

  /* Description */
  const description =
    readText(item, ["description", "details", "explanation", "summary"]) ||
    readText(evidenceObject, ["message"]) ||
    readText(rule, ["description"]);

  /* CWE */
  const cwe =
    readText(item, ["cwe", "cwe_id", "cweId", "weakness"]) ||
    readText(rule, ["cwe", "cwe_id", "cweId"]) ||
    readText(cweObject, ["identifier", "id", "cwe_id", "cweId"]) ||
    info?.cwe ||
    "";

  const cweDescription =
    readText(cweObject, ["description", "name"]) ||
    (cwe ? getCWEDescription(cwe) : "");

  /* OWASP */
  const owasp =
    readText(item, ["owasp", "owasp_category", "owaspCategory"]) ||
    readText(owaspObject, ["identifier", "id", "owasp_category"]) ||
    "";

  const owaspDescription =
    readText(owaspObject, ["description", "name"]) ||
    (owasp ? getOWASPDescription(owasp) : "");

  /* Evidence (always a string for rendering) */
  let evidence = "";
  if (typeof item.evidence === "string") {
    evidence = item.evidence;
  } else if (isObject(item.evidence)) {
    const lines: string[] = [];
    const code = readText(evidenceObject, ["code", "snippet", "text", "value"]);
    if (code) lines.push(code);

    const type = readText(evidenceObject, ["type"]);
    if (type) lines.push(`Type: ${type}`);

    const src = readText(evidenceObject, ["source"]);
    if (src) lines.push(`Source: ${src}`);

    const sink = readText(evidenceObject, ["sink"]);
    if (sink) lines.push(`Sink: ${sink}`);

    if (evidenceObject.flow !== undefined && evidenceObject.flow !== null) {
      lines.push(
        `Flow: ${
          typeof evidenceObject.flow === "string"
            ? evidenceObject.flow
            : JSON.stringify(evidenceObject.flow)
        }`,
      );
    }

    const startLine = readText(location, ["start_line"]) || String(startLineValue ?? "");
    if (startLine) {
      const startCol = readText(location, ["start_column"], "?");
      const endLine = readText(location, ["end_line"], startLine) || String(endLineValue ?? startLine);
      const endCol = readText(location, ["end_column"], "?");
      lines.push(`Range: ${startLine}:${startCol} - ${endLine}:${endCol}`);
    }

    // Add detector types if available
    if (detectorTypes && Array.isArray(detectorTypes) && detectorTypes.length > 0) {
      lines.push(`Detectors: ${detectorTypes.join(", ")}`);
    }
    if (detectionCount && typeof detectionCount === "number" && detectionCount > 1) {
      lines.push(`Correlated detections: ${detectionCount}`);
    }

    evidence = lines.join("\n");
  } else {
    evidence = readText(item, [
      "code_snippet",
      "codeSnippet",
      "matched_code",
      "snippet",
    ]);
  }

  /* Remediation */
  const remediation =
    readText(item, [
      "remediation",
      "recommendation",
      "fix",
      "suggestion",
      "solution",
    ]) ||
    readText(remediationObject, [
      "description",
      "recommendation",
      "fix",
      "suggestion",
    ]) ||
    info?.remediation ||
    "";

  const category =
    readText(item, ["category", "vulnerabilityType"]) ||
    (detectorTypes && Array.isArray(detectorTypes) ? detectorTypes[0] : "") ||
    ruleId ||
    readText(item, ["detector_type"]) ||
    readText(rule, ["category"]);

  /* AI Feedback */
  const aiFeedback = isObject(aiFeedbackObject) && Object.keys(aiFeedbackObject).length > 0
    ? {
        explanation: readText(aiFeedbackObject, ["explanation"]),
        impact: readText(aiFeedbackObject, ["impact"]),
        remediation: readText(aiFeedbackObject, ["remediation"]),
        learningFeedback: readText(aiFeedbackObject, ["learningFeedback", "learning_feedback"]),
        model: readText(aiFeedbackObject, ["model"]),
        promptVersion: readText(aiFeedbackObject, ["promptVersion", "prompt_version"]),
      }
    : undefined;

  return {
    id:
      readText(item, ["id", "finding_id", "findingId"]) ||
      `${ruleId || slug || "finding"}:${file}:${lineValue ?? "?"}:${index}`,
    title,
    severity,
    description,
    file,
    line: lineValue === undefined ? "" : String(lineValue),
    cwe,
    cweDescription,
    owasp,
    owaspDescription,
    evidence,
    remediation,
    category,
    confidence,
    aiFeedback,
  };
}

/* CWE and OWASP description helpers */
const CWE_DESCRIPTIONS: Record<string, string> = {
  "CWE-89": "The product constructs all or part of an SQL command using externally-influenced input from an upstream component, but it does not neutralize or incorrectly neutralizes special elements that could modify the intended SQL command when it is sent to a downstream component.",
  "CWE-79": "The product does not neutralize or incorrectly neutralizes user-controllable input before it is placed in output that is used as a web page that is served to other users.",
  "CWE-22": "The product uses external input to construct a pathname that is intended to identify a file or directory that is located underneath a restricted parent directory, but the product does not properly neutralize special elements within the pathname that can cause the pathname to resolve to a location that is outside of the restricted directory.",
  "CWE-78": "The product constructs all or part of an OS command using externally-influenced input from an upstream component, but it does not neutralize or incorrectly neutralizes special elements that could modify the intended OS command when it is sent to a downstream component.",
  "CWE-798": "The product contains hard-coded credentials, such as a password or cryptographic key, which it uses for its own inbound authentication, outbound communication to external components, or encryption of internal data.",
  "CWE-306": "The product does not perform any authentication for functionality that requires a provable user identity or consumes a significant amount of resources.",
};

const OWASP_DESCRIPTIONS: Record<string, string> = {
  "A03:2021": "Injection flaws, such as SQL, NoSQL, OS, and LDAP injection, occur when untrusted data is sent to an interpreter as part of a command or query. The attacker's hostile data can trick the interpreter into executing unintended commands or accessing data without proper authorization.",
  "A01:2021": "Access control enforces policy such that users cannot act outside of their intended permissions. Failures typically lead to unauthorized information disclosure, modification, or destruction of all data or performing a business function outside the user's limits.",
  "A07:2021": "Confirmation of the user's identity, authentication, and session management is critical to protect against authentication-related attacks. This category includes weaknesses related to credential stuffing, weak passwords, and session fixation.",
};

function getCWEDescription(cwe: string): string {
  return CWE_DESCRIPTIONS[cwe] || "";
}

function getOWASPDescription(owasp: string): string {
  return OWASP_DESCRIPTIONS[owasp] || "";
}

/* ---------- Status helpers ---------- */

export function isFinishedStatus(status: string): boolean {
  return [
    "COMPLETED",
    "COMPLETE",
    "SUCCESS",
    "SUCCEEDED",
    "FINISHED",
    "FAILED",
    "ERROR",
    "CANCELLED",
    "CANCELED",
  ].includes(status.toUpperCase());
}

export function statusLabel(status: string): string {
  const normalized = status.toUpperCase();

  if (
    ["COMPLETED", "COMPLETE", "SUCCESS", "SUCCEEDED", "FINISHED"].includes(
      normalized,
    )
  ) {
    return "Completed";
  }

  if (["QUEUED", "PENDING", "CREATED"].includes(normalized)) return "Queued";

  if (["RUNNING", "PROCESSING", "IN_PROGRESS"].includes(normalized)) {
    return "In progress";
  }

  if (["FAILED", "ERROR"].includes(normalized)) return "Failed";
  if (["CANCELLED", "CANCELED"].includes(normalized)) return "Cancelled";

  return status === "UNKNOWN" ? "Status unavailable" : status;
}

/* Light-theme badge styles */

export function severityClasses(severity: string): string {
  switch (severity) {
    case "CRITICAL":
      return "border-red-200 bg-red-50 text-red-700";
    case "HIGH":
      return "border-orange-200 bg-orange-50 text-orange-700";
    case "MEDIUM":
      return "border-amber-200 bg-amber-50 text-amber-700";
    case "LOW":
      return "border-sky-200 bg-sky-50 text-sky-700";
    case "INFO":
      return "border-zinc-200 bg-zinc-100 text-zinc-600";
    default:
      return "border-zinc-200 bg-zinc-100 text-zinc-600";
  }
}

export function severityDot(severity: string): string {
  switch (severity) {
    case "CRITICAL":
      return "bg-red-500";
    case "HIGH":
      return "bg-orange-500";
    case "MEDIUM":
      return "bg-amber-500";
    case "LOW":
      return "bg-sky-500";
    default:
      return "bg-zinc-400";
  }
}

export function statusClasses(status: string): string {
  const normalized = status.toUpperCase();

  if (
    ["COMPLETED", "COMPLETE", "SUCCESS", "SUCCEEDED", "FINISHED"].includes(
      normalized,
    )
  ) {
    return "border-emerald-200 bg-emerald-50 text-emerald-700";
  }

  if (["FAILED", "ERROR"].includes(normalized)) {
    return "border-red-200 bg-red-50 text-red-700";
  }

  if (
    ["RUNNING", "PROCESSING", "IN_PROGRESS", "QUEUED", "PENDING"].includes(
      normalized,
    )
  ) {
    return "border-sky-200 bg-sky-50 text-sky-700";
  }

  return "border-zinc-200 bg-zinc-100 text-zinc-600";
}