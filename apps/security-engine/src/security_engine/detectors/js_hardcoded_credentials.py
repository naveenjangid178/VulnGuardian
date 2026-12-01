"""Tree-sitter based heuristic detection for JavaScript/TypeScript Hardcoded Credentials."""

import re

from security_engine.models.detection import (
    DetectionEvidence,
    DetectionMetadata,
    DetectionResult,
    SourceLocation,
)
from security_engine.detectors.js_utils import (
    parse_javascript,
    walk_tree,
    get_node_text,
    get_identifier_name,
    get_string_value,
    node_to_source_location,
    get_variable_declarator_name,
    get_variable_declarator_value,
    get_assignment_left,
    get_assignment_right,
)

RULE_ID = "JS-HARDCODED-CREDENTIAL-001"
ANALYZER_VERSION = "0.1.0"
ANALYZER = "vulnguardian-js-ts"

CREDENTIAL_NAMES = {
    "password",
    "passwd",
    "pwd",
    "secret",
    "api_key",
    "apikey",
    "access_token",
    "auth_token",
    "client_secret",
    "private_key",
    "db_password",
    "database_password",
    "jwt_secret",
    "session_secret",
    "encryption_key",
    "api_secret",
    "client_id",
    "client_secret",
}

PLACEHOLDERS = {
    "",
    "password",
    "your_password",
    "your_secret",
    "your_api_key",
    "your_token",
    "change_me",
    "changeme",
    "example",
    "placeholder",
    "none",
    "null",
    "todo",
    "xxx",
    "redacted",
    "your_password_here",
    "your_api_key_here",
    "your_secret_here",
    "insert_password_here",
    "insert_api_key_here",
    "insert_secret_here",
}


def _normalize_name(name: str) -> str:
    """Normalize camelCase and punctuation in variable names."""
    name = re.sub(r"([a-z0-9])([A-Z])", r"\1_\2", name)
    return re.sub(r"[^a-zA-Z0-9]+", "_", name).lower().strip("_")


def _is_credential_name(name: str) -> bool:
    """Check whether a variable name suggests a credential."""
    normalized = _normalize_name(name)
    parts = set(normalized.split("_"))

    return (
        normalized in CREDENTIAL_NAMES
        or "password" in parts
        or "passwd" in parts
        or "secret" in parts
        or "token" in parts
        or "private_key" in normalized
        or ("api" in parts and "key" in parts)
        or ("client" in parts and "secret" in parts)
        or ("access" in parts and "token" in parts)
        or ("auth" in parts and "token" in parts)
        or ("jwt" in parts and "secret" in parts)
        or ("session" in parts and "secret" in parts)
        or ("encryption" in parts and "key" in parts)
    )


def _get_string_value_from_node(node, source: str) -> str | None:
    """Return a literal string value from various string node types."""
    if node is None:
        return None

    if node.type == "string":
        text = get_node_text(node, source)
        return text[1:-1]  # Remove quotes

    # Template strings - we check the raw content
    if node.type == "template_string":
        return get_node_text(node, source)

    return None


def _is_placeholder(value: str) -> bool:
    """Ignore common placeholders and template-style values."""
    normalized = value.strip().lower()

    if normalized in PLACEHOLDERS:
        return True

    if normalized.startswith(("your_", "example_", "replace_me", "insert_")):
        return True

    if normalized.startswith("<") and normalized.endswith(">"):
        return True

    if normalized.startswith("${") and normalized.endswith("}"):
        return True

    # Check for environment variable references like process.env.SECRET
    if normalized.startswith("process.env."):
        return True

    return False


def _assignment_targets(node):
    """Return targets and assigned value for supported assignments."""
    if node.type == "variable_declarator":
        return [node.child_by_field_name("name")], node.child_by_field_name("value")

    if node.type == "assignment_expression":
        return [node.child_by_field_name("left")], node.child_by_field_name("right")

    return [], None


def detect_js_hardcoded_credentials(
    source: str,
    file_path: str,
    language: str = "javascript",
) -> list[DetectionResult]:
    """
    Detect likely hardcoded credentials in JavaScript/TypeScript assignments.

    Supported patterns include variable declarations and assignments with
    literal string values. This rule does not execute source code or verify
    whether a secret is valid.
    """
    try:
        tree = parse_javascript(source, language)
    except Exception:
        return []

    detections: list[DetectionResult] = []
    seen: set[tuple[int, str]] = set()

    for node in walk_tree(tree.root_node):
        targets, value_node = _assignment_targets(node)

        if value_node is None:
            continue

        value = _get_string_value_from_node(value_node, source)

        if value is None or _is_placeholder(value):
            continue

        for target in targets:
            if target is None:
                continue

            # Handle different target types
            candidate_targets = []
            if target.type == "identifier":
                candidate_targets = [target]
            elif target.type in {"array_pattern", "object_pattern"}:
                # Destructuring - skip for now
                continue
            else:
                continue

            for candidate in candidate_targets:
                if candidate is None or candidate.type != "identifier":
                    continue

                name = get_identifier_name(candidate, source)
                if not name or not _is_credential_name(name):
                    continue

                key = (node.start_point[0] + 1, name)

                if key in seen:
                    continue

                seen.add(key)

                location = node_to_source_location(node, source)

                detections.append(
                    DetectionResult(
                        detector_type="AST",
                        vulnerability_slug="hardcoded-credentials",
                        file_path=file_path,
                        location=SourceLocation(
                            start_line=location["start_line"],
                            start_column=location["start_column"],
                            end_line=location["end_line"],
                            end_column=location["end_column"],
                        ),
                        confidence=0.85,
                        evidence=DetectionEvidence(
                            type="literal-credential-assignment",
                            message=(
                                "A credential-like variable is assigned "
                                "a non-placeholder string literal. "
                                "Verify whether the value is a real secret."
                            ),
                            source=name,
                        ),
                        metadata=DetectionMetadata(
                            analyzer=ANALYZER,
                            analyzer_version=ANALYZER_VERSION,
                            rule_id=RULE_ID,
                        ),
                    )
                )

    detections.sort(
        key=lambda finding: (
            finding.location.start_line,
            finding.location.start_column or 0,
        )
    )

    return detections