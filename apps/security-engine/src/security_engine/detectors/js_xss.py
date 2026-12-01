"""Tree-sitter based heuristic detection for JavaScript/TypeScript XSS."""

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
    node_to_source_location,
    is_template_string,
    has_template_interpolation,
)

RULE_ID = "JS-XSS-001"
ANALYZER_VERSION = "0.1.0"
ANALYZER = "vulnguardian-js-ts"

# HTML sinks - properties/methods that directly render HTML
HTML_SINK_PROPERTIES = {
    "innerHTML",
    "outerHTML",
    "insertAdjacentHTML",
    "write",
    "writeln",
    "dangerouslySetInnerHTML",
}

# Framework-specific sinks
REACT_SINKS = {"dangerouslySetInnerHTML"}
VUE_SINKS = {"v-html"}
ANGULAR_SINKS = {"innerHTML", "outerHTML"}

# Template rendering methods that could be unsafe
TEMPLATE_RENDER_METHODS = {
    "render",
    "renderToString",
    "renderToStaticMarkup",
    "compile",
    "template",
}


def _contains_dynamic_content(node, source: str) -> bool:
    """Check whether an expression contains dynamic string construction."""
    if node is None:
        return False

    # Template strings with interpolations
    if is_template_string(node):
        return has_template_interpolation(node)

    # String concatenation
    if node.type == "binary_expression":
        operator = get_node_text(node.child_by_field_name("operator"), source)
        if operator in {"+", "+="}:
            left = node.child_by_field_name("left")
            right = node.child_by_field_name("right")
            return _contains_dynamic_content(left, source) or _contains_dynamic_content(right, source)

    # Template literal methods like .format(), .replace()
    if node.type == "call_expression":
        callee = get_call_callee(node)
        if callee and callee.type == "member_expression":
            prop = get_member_expression_property(callee)
            if prop:
                prop_name = get_identifier_name(prop, source)
                if prop_name in {"format", "replace", "concat", "replaceAll"}:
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
        if _contains_dynamic_content(child, source):
            return True

    # Any identifier in a concatenation context could be user input
    if node.type == "identifier":
        return True

    return False


def _is_html_sink_assignment(node, source: str) -> tuple[bool, str | None]:
    """
    Check if an assignment targets an HTML sink property.
    Returns (is_sink, sink_name).
    """
    if node.type != "assignment_expression":
        return False, None

    left = node.child_by_field_name("left")
    if not left or left.type != "member_expression":
        return False, None

    prop = get_member_expression_property(left)
    if not prop:
        return False, None

    prop_name = get_identifier_name(prop, source)
    if prop_name and prop_name in HTML_SINK_PROPERTIES:
        return True, prop_name

    return False, None


def _is_direct_html_sink_call(node, source: str) -> tuple[bool, str | None]:
    """
    Check if a call expression directly calls an HTML sink method.
    Returns (is_sink, sink_name).
    """
    if not is_call_expression(node):
        return False, None

    callee = get_call_callee(node)
    if not callee or callee.type != "member_expression":
        return False, None

    prop = get_member_expression_property(callee)
    if not prop:
        return False, None

    prop_name = get_identifier_name(prop, source)
    if prop_name and prop_name in HTML_SINK_PROPERTIES:
        return True, prop_name

    return False, None


def _is_react_dangerously_set_inner_html(node, source: str) -> bool:
    """Check for React's dangerouslySetInnerHTML prop."""
    if node.type != "jsx_attribute":
        return False

    name_node = node.child_by_field_name("name")
    if not name_node:
        return False

    prop_name = get_identifier_name(name_node, source)
    return prop_name == "dangerouslySetInnerHTML"


def _is_vue_v_html(node, source: str) -> bool:
    """Check for Vue's v-html directive."""
    if node.type != "directive":
        return False

    name_node = node.child_by_field_name("name")
    if not name_node:
        return False

    return get_identifier_name(name_node, source) == "v-html"


def _get_first_argument(node):
    """Get the first argument of a call expression."""
    args = get_call_arguments(node)
    if args:
        for arg in args:
            if arg.type not in {",", "(", ")"}:
                return arg
    return None


def _get_assignment_value(node):
    """Get the value of an assignment expression."""
    if node.type == "assignment_expression":
        return node.child_by_field_name("right")
    return None


def _get_jsx_attribute_value(node):
    """Get the value of a JSX attribute."""
    if node.type == "jsx_attribute":
        return node.child_by_field_name("value")
    return None


def detect_js_xss(
    source: str,
    file_path: str = "<unknown>",
    language: str = "javascript",
) -> list[DetectionResult]:
    """
    Detect dynamic content passed to HTML-related sinks in JS/TS.

    This heuristic is not complete taint analysis. Source code is parsed,
    never executed.
    """
    try:
        tree = parse_javascript(source, language)
    except Exception:
        return []

    detections: list[DetectionResult] = []
    seen: set[tuple[int, str]] = set()

    for node in walk_tree(tree.root_node):
        sink_name = None
        sink_node = None
        content_node = None

        # Check for direct property assignments (element.innerHTML = ...)
        is_sink, name = _is_html_sink_assignment(node, source)
        if is_sink:
            sink_name = name
            sink_node = node
            content_node = _get_assignment_value(node)

        # Check for direct method calls (element.write(...), element.insertAdjacentHTML(...))
        if not sink_name:
            is_sink, name = _is_direct_html_sink_call(node, source)
            if is_sink:
                sink_name = name
                sink_node = node
                content_node = _get_first_argument(node)

        # Check for React dangerouslySetInnerHTML
        if not sink_name and _is_react_dangerously_set_inner_html(node, source):
            sink_name = "dangerouslySetInnerHTML"
            sink_node = node
            content_node = _get_jsx_attribute_value(node)
            # For dangerouslySetInnerHTML, the value is typically an object with __html key
            if content_node and content_node.type == "jsx_expression_container":
                expr = content_node.children[1] if len(content_node.children) > 1 else None
                if expr and expr.type == "object":
                    # Find the __html property
                    for prop in expr.children:
                        if prop.type == "property_identifier" and get_identifier_name(prop, source) == "__html":
                            content_node = prop
                            break

        # Check for Vue v-html
        if not sink_name and _is_vue_v_html(node, source):
            sink_name = "v-html"
            sink_node = node
            # v-html value is in the directive's value
            content_node = node.child_by_field_name("value")

        if not sink_name or not content_node:
            continue

        if not _contains_dynamic_content(content_node, source):
            continue

        location = node_to_source_location(sink_node, source)
        key = (location["start_line"], sink_name)

        if key in seen:
            continue
        seen.add(key)

        evidence_source = get_node_text(content_node, source) or "dynamic HTML expression"

        detections.append(
            DetectionResult(
                detector_type="AST",
                vulnerability_slug="xss",
                file_path=file_path,
                location=SourceLocation(
                    start_line=location["start_line"],
                    start_column=location["start_column"],
                    end_line=location["end_line"],
                    end_column=location["end_column"],
                ),
                confidence=0.70,
                evidence=DetectionEvidence(
                    type="dynamic-html-construction",
                    message=(
                        "Dynamic content is passed to an HTML-related "
                        "sink. Verify that untrusted content is escaped "
                        "or sanitized appropriately for its output context."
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