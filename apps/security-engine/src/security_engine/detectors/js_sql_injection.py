"""Tree-sitter based heuristic detection for JavaScript/TypeScript SQL Injection."""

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
    is_call_expression,
    get_call_callee,
    get_call_arguments,
    get_member_expression_object,
    get_member_expression_property,
    get_identifier_name,
    get_string_value,
    node_to_source_location,
    is_template_string,
    has_template_interpolation,
)

RULE_ID = "JS-SQL-INJECTION-001"
ANALYZER_VERSION = "0.1.0"
ANALYZER = "vulnguardian-js-ts"

# Common database query execution methods
SQL_EXECUTION_METHODS = {
    "query",
    "execute",
    "exec",
    "run",
    "all",
    "get",
    "each",
    "prepare",
    "raw",
    "sql",
}

# SQL keywords to identify SQL strings
SQL_KEYWORDS = {
    "select",
    "insert",
    "update",
    "delete",
    "replace",
    "drop",
    "alter",
    "truncate",
    "exec",
    "execute",
    "union",
    "create",
    "drop",
    "join",
    "where",
    "from",
    "into",
    "values",
    "set",
}


def _is_sql_text(value: str) -> bool:
    """Check whether text contains recognizable SQL keywords."""
    return any(
        re.search(rf"\b{keyword}\b", value, re.IGNORECASE)
        for keyword in SQL_KEYWORDS
    )


def _has_dynamic_content(node, source: str) -> bool:
    """Check if a node contains dynamic content (template interpolations, concatenations, etc.)."""
    if node is None:
        return False

    if is_template_string(node):
        return has_template_interpolation(node)

    if node.type == "binary_expression":
        operator = get_node_text(node.child_by_field_name("operator"), source)
        if operator in {"+", "+="}:
            left = node.child_by_field_name("left")
            right = node.child_by_field_name("right")
            return _has_dynamic_content(left, source) or _has_dynamic_content(right, source)

    if node.type == "call_expression":
        callee = get_call_callee(node)
        if callee and callee.type == "member_expression":
            prop = get_member_expression_property(callee)
            if prop:
                prop_name = get_identifier_name(prop, source)
                if prop_name in {"format", "replace", "concat"}:
                    return True

    # Check for request property access (req.params, req.query, req.body, etc.)
    if node.type == "member_expression":
        obj = get_member_expression_object(node)
        prop = get_member_expression_property(node)
        if obj and prop:
            obj_name = get_identifier_name(obj, source)
            prop_name = get_identifier_name(prop, source)
            # Check for req.params, req.query, req.body, req.headers, req.cookies
            if obj_name in {"req", "request"} and prop_name in {"params", "query", "body", "headers", "cookies"}:
                return True
            # Check for nested: req.params.id
            if obj.type == "member_expression":
                parent_obj = get_member_expression_object(obj)
                parent_prop = get_member_expression_property(obj)
                if parent_obj and parent_prop:
                    parent_obj_name = get_identifier_name(parent_obj, source)
                    parent_prop_name = get_identifier_name(parent_prop, source)
                    if parent_obj_name in {"req", "request"} and parent_prop_name in {"params", "query", "body", "headers", "cookies"}:
                        return True

    # Check children recursively
    for child in node.children:
        if _has_dynamic_content(child, source):
            return True

    return False


def _is_sql_execution_call(node, source: str) -> bool:
    """Check if a call expression is a SQL execution call."""
    if not is_call_expression(node):
        return False

    callee = get_call_callee(node)
    if not callee:
        return False

    # Check for direct function calls like query(), execute()
    if callee.type == "identifier":
        func_name = get_identifier_name(callee, source)
        if func_name and func_name.lower() in SQL_EXECUTION_METHODS:
            return True

    # Check for member expressions like db.query(), connection.execute(), etc.
    if callee.type == "member_expression":
        prop = get_member_expression_property(callee)
        if prop:
            prop_name = get_identifier_name(prop, source)
            if prop_name and prop_name.lower() in SQL_EXECUTION_METHODS:
                return True

    return False


def _get_first_argument(node):
    """Get the first argument of a call expression."""
    args = get_call_arguments(node)
    if args:
        # Skip parentheses and commas
        for arg in args:
            if arg.type not in {",", "(", ")"}:
                return arg
    return None


def _get_source_segment(node, source: str) -> str:
    """Get source text for a node."""
    if node is None:
        return ""
    return get_node_text(node, source)


def detect_js_sql_injection(
    source: str,
    file_path: str,
    language: str = "javascript",
) -> list[DetectionResult]:
    """
    Detect suspicious dynamic SQL passed to common execution methods in JS/TS.

    This heuristic detector parses source code but never executes it.
    """
    try:
        tree = parse_javascript(source, language)
    except Exception:
        return []

    detections: list[DetectionResult] = []
    seen: set[tuple[int, int]] = set()

    for node in walk_tree(tree.root_node):
        if not _is_sql_execution_call(node, source):
            continue

        query_arg = _get_first_argument(node)
        if query_arg is None:
            continue

        query_text = _get_source_segment(query_arg, source)

        # Check if it looks like SQL
        if not _is_sql_text(query_text):
            continue

        # Check if it has dynamic content
        if not _has_dynamic_content(query_arg, source):
            continue

        location = node_to_source_location(node, source)
        key = (location["start_line"], location["start_column"])

        if key in seen:
            continue
        seen.add(key)

        evidence_source = _get_source_segment(query_arg, source) or "dynamic SQL expression"

        detections.append(
            DetectionResult(
                detector_type="AST",
                vulnerability_slug="sql-injection",
                file_path=file_path,
                location=SourceLocation(
                    start_line=location["start_line"],
                    start_column=location["start_column"],
                    end_line=location["end_line"],
                    end_column=location["end_column"],
                ),
                confidence=0.75,
                evidence=DetectionEvidence(
                    type="dynamic-sql-construction",
                    message=(
                        "SQL appears to be constructed using dynamic "
                        "values before execution. Review the data flow "
                        "and use parameterized queries where possible."
                    ),
                    source=evidence_source,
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