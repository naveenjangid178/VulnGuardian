"""ML-based vulnerability detector that calls the ML Service."""

import os
import httpx
from typing import Any

from security_engine.models.detection import (
    CWEInfo,
    DetectionEvidence,
    DetectionMetadata,
    DetectionResult,
    OWASPInfo,
    SourceLocation,
)

# ML Service configuration
ML_SERVICE_URL = os.getenv("ML_SERVICE_URL", "http://127.0.0.1:8001").rstrip("/")
ML_SERVICE_TIMEOUT = float(os.getenv("ML_SERVICE_TIMEOUT", "30.0"))

# Vulnerability type mapping from ML service to our slugs
VULN_TYPE_MAP = {
    "sql-injection": "sql-injection",
    "xss": "xss",
    "path-traversal": "path-traversal",
    "command-injection": "command-injection",
    "hardcoded-credentials": "hardcoded-credentials",
    "improper-authentication": "improper-authentication",
}

# CWE and OWASP mappings
VULN_CWE = {
    "sql-injection": CWEInfo(
        identifier="CWE-89",
        name="Improper Neutralization of Special Elements used in an SQL Command",
        description="The product constructs all or part of an SQL command using externally-influenced input from an upstream component, but it does not neutralize or incorrectly neutralizes special elements that could modify the intended SQL command when it is sent to a downstream component.",
    ),
    "xss": CWEInfo(
        identifier="CWE-79",
        name="Improper Neutralization of Input During Web Page Generation",
        description="The product does not neutralize or incorrectly neutralizes user-controllable input before it is placed in output that is used as a web page that is served to other users.",
    ),
    "path-traversal": CWEInfo(
        identifier="CWE-22",
        name="Improper Limitation of a Pathname to a Restricted Directory",
        description="The product uses external input to construct a pathname that is intended to identify a file or directory that is located underneath a restricted parent directory, but the product does not properly neutralize special elements within the pathname that can cause the pathname to resolve to a location that is outside of the restricted directory.",
    ),
    "command-injection": CWEInfo(
        identifier="CWE-78",
        name="Improper Neutralization of Special Elements used in an OS Command",
        description="The product constructs all or part of an OS command using externally-influenced input from an upstream component, but it does not neutralize or incorrectly neutralizes special elements that could modify the intended OS command when it is sent to a downstream component.",
    ),
    "hardcoded-credentials": CWEInfo(
        identifier="CWE-798",
        name="Use of Hard-coded Credentials",
        description="The product contains hard-coded credentials, such as a password or cryptographic key, which it uses for its own inbound authentication, outbound communication to external components, or encryption of internal data.",
    ),
    "improper-authentication": CWEInfo(
        identifier="CWE-306",
        name="Missing Authentication for Critical Function",
        description="The product does not perform any authentication for functionality that requires a provable user identity or consumes a significant amount of resources.",
    ),
}

VULN_OWASP = {
    "sql-injection": OWASPInfo(
        identifier="A03:2021",
        name="Injection",
        description="Injection flaws, such as SQL, NoSQL, OS, and LDAP injection, occur when untrusted data is sent to an interpreter as part of a command or query.",
    ),
    "xss": OWASPInfo(
        identifier="A03:2021",
        name="Injection",
        description="Injection flaws, such as SQL, NoSQL, OS, and LDAP injection, occur when untrusted data is sent to an interpreter as part of a command or query.",
    ),
    "path-traversal": OWASPInfo(
        identifier="A01:2021",
        name="Broken Access Control",
        description="Access control enforces policy such that users cannot act outside of their intended permissions.",
    ),
    "command-injection": OWASPInfo(
        identifier="A03:2021",
        name="Injection",
        description="Injection flaws, such as SQL, NoSQL, OS, and LDAP injection, occur when untrusted data is sent to an interpreter as part of a command or query.",
    ),
    "hardcoded-credentials": OWASPInfo(
        identifier="A07:2021",
        name="Identification and Authentication Failures",
        description="Confirmation of the user's identity, authentication, and session management is critical to protect against authentication-related attacks.",
    ),
    "improper-authentication": OWASPInfo(
        identifier="A07:2021",
        name="Identification and Authentication Failures",
        description="Confirmation of the user's identity, authentication, and session management is critical to protect against authentication-related attacks.",
    ),
}

VULN_TITLES = {
    "sql-injection": "SQL Injection",
    "xss": "Cross-Site Scripting (XSS)",
    "path-traversal": "Path Traversal",
    "command-injection": "Command Injection",
    "hardcoded-credentials": "Hardcoded Credentials",
    "improper-authentication": "Improper Authentication",
}

VULN_REMEDIATION = {
    "sql-injection": "Use parameterized queries (e.g., cursor.execute('... WHERE username = ?', (username,))) instead of concatenating input into SQL.",
    "xss": "Encode output for the context (HTML, JS, CSS, URL). Use safe APIs like element.textContent instead of innerHTML. Apply Content Security Policy.",
    "path-traversal": "Resolve the final path and verify it stays inside the intended base directory (e.g., resolved.is_relative_to(BASE_DIR)). Reject names containing path separators or '..', or use an allow-list of file names.",
    "command-injection": "Avoid shell execution. Pass arguments as a list (subprocess.run(['ping', '-c', '1', host])) and validate input against an allow-list.",
    "hardcoded-credentials": "Remove the secret from source control, rotate it, and load it from environment variables or a secrets manager.",
    "improper-authentication": "Implement proper authentication checks. Use established auth frameworks, validate sessions, and avoid hardcoded credentials or bypass logic.",
}

# Global synchronous HTTP client for connection pooling
_ml_client: httpx.Client | None = None


def get_ml_client() -> httpx.Client:
    """Get or create the ML service HTTP client (sync)."""
    global _ml_client
    if _ml_client is None:
        _ml_client = httpx.Client(
            timeout=httpx.Timeout(ML_SERVICE_TIMEOUT),
            limits=httpx.Limits(max_connections=10, max_keepalive_connections=5),
        )
    return _ml_client


def close_ml_client() -> None:
    """Close the ML service HTTP client."""
    global _ml_client
    if _ml_client is not None:
        _ml_client.close()
        _ml_client = None


def predict_vulnerabilities(code: str, language: str | None = None) -> dict[str, float]:
    """
    Call the ML service to predict vulnerabilities in code (synchronous).

    Returns:
        Dictionary mapping vulnerability slug to probability (0-1)
    """
    client = get_ml_client()

    print(f"[ML Detector] Calling ML service at {ML_SERVICE_URL}/predict")
    print(f"[ML Detector] Code length: {len(code)}, Language: {language}")

    try:
        response = client.post(
            f"{ML_SERVICE_URL}/predict",
            json={"code": code, "language": language},
        )
        response.raise_for_status()
        data = response.json()

        print(f"[ML Detector] Raw ML response: {data}")

        # Convert ML service response to our format
        probabilities = {}
        for pred in data.get("predictions", []):
            vuln_type = pred.get("type")
            confidence = pred.get("confidence", 0.0)
            detected = pred.get("detected", False)

            print(f"[ML Detector] Prediction: type={vuln_type}, confidence={confidence}, detected={detected}")

            # Map ML service type to our slug
            slug = VULN_TYPE_MAP.get(vuln_type)
            if slug:
                # Only include if detected or confidence > threshold
                if detected or confidence >= 0.3:
                    probabilities[slug] = confidence
                    print(f"[ML Detector] Added to probabilities: {slug} = {confidence}")

        print(f"[ML Detector] Final probabilities: {probabilities}")
        return probabilities

    except httpx.TimeoutException:
        print(f"[ML Detector] Timeout calling ML service at {ML_SERVICE_URL}")
        return {}
    except httpx.HTTPStatusError as e:
        print(f"[ML Detector] HTTP error from ML service: {e.response.status_code} - {e.response.text}")
        return {}
    except Exception as e:
        print(f"[ML Detector] Error calling ML service: {e}")
        import traceback
        traceback.print_exc()
        return {}


def detect_ml(
    source: str,
    file_path: str,
    language: str | None = None,
    threshold: float = 0.3,
) -> list[DetectionResult]:
    """
    Detect vulnerabilities using the ML service (synchronous).

    Returns:
        List of DetectionResult objects for each detected vulnerability.
    """
    print(f"[ML Detector] detect_ml called for {file_path}, language={language}, threshold={threshold}")
    probabilities = predict_vulnerabilities(source, language)

    detections = []
    for vuln_slug, confidence in probabilities.items():
        print(f"[ML Detector] Checking {vuln_slug}: confidence={confidence} >= threshold={threshold} ? {confidence >= threshold}")
        if confidence >= threshold:
            detections.append(
                DetectionResult(
                    detector_type="ML",
                    vulnerability_slug=vuln_slug,
                    file_path=file_path,
                    location=SourceLocation(
                        start_line=1,
                        start_column=1,
                        end_line=source.count("\n") + 1,
                        end_column=None,
                    ),
                    confidence=confidence,
                    evidence=DetectionEvidence(
                        type="ml-prediction",
                        message=(
                            f"ML model detected {VULN_TITLES.get(vuln_slug, vuln_slug)} "
                            f"with {confidence:.0%} confidence."
                        ),
                        source=None,
                        sink=None,
                    ),
                    metadata=DetectionMetadata(
                        analyzer="vulnguardian-ml-classifier",
                        analyzer_version="0.1.0",
                        rule_id=f"ML-{vuln_slug.upper().replace('-', '-')}",
                    ),
                    cwe=VULN_CWE.get(vuln_slug),
                    owasp=VULN_OWASP.get(vuln_slug),
                )
            )
            print(f"[ML Detector] Created detection for {vuln_slug} with confidence {confidence}")

    print(f"[ML Detector] Total ML detections for {file_path}: {len(detections)}")
    return detections