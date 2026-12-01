"""Tree-sitter based heuristic detection for JavaScript/TypeScript Command Injection."""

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

RULE_ID = "JS-COMMAND-INJECTION-001"
ANALYZER_VERSION = "0.1.0"
ANALYZER = "vulnguardian-js-ts"

# Shell execution sinks (Node.js child_process)
SHELL_SINKS = {
    "exec",
    "execSync",
    "execFile",
    "execFileSync",
    "spawn",
    "spawnSync",
    "fork",
}

# Methods that execute through shell when shell=true
SUBPROCESS_SHELL_METHODS = {
    "exec",
    "execSync",
    "execFile",
    "execFileSync",
    "spawn",
    "spawnSync",
}

# Sources of untrusted input
REQUEST_NAMES = {"req", "request", "ctx", "context"}
REQUEST_PROPERTIES = {"params", "query", "body", "headers", "cookies"}


def _is_untrusted_input(node, source: str, tainted_names: set[str]) -> bool:
    """Check if a node represents untrusted input."""
    if node is None:
        return False

    # Direct request property access: req.params.id, req.query.file, etc.
    if node.type == "member_expression":
        obj = get_member_expression_object(node)
        prop = get_member_expression_property(node)

        if obj and prop:
            obj_name = get_identifier_name(obj, source)
            prop_name = get_identifier_name(prop, source)

            if obj_name and obj_name in REQUEST_NAMES:
                if prop_name and prop_name in REQUEST_PROPERTIES:
                    return True

            # Nested: req.params.id, req.body.file, etc.
            if obj.type == "member_expression":
                parent_obj = get_member_expression_object(obj)
                parent_prop = get_member_expression_property(obj)
                if parent_obj and parent_prop:
                    parent_obj_name = get_identifier_name(parent_obj, source)
                    parent_prop_name = get_identifier_name(parent_prop, source)
                    if (parent_obj_name in REQUEST_NAMES and
                        parent_prop_name in REQUEST_PROPERTIES):
                        return True

    # Variables that we've tracked as tainted
    if node.type == "identifier":
        name = get_identifier_name(node, source)
        if name and name in tainted_names:
            return True

    # Template strings with interpolations
    if is_template_string(node) and has_template_interpolation(node):
        return True

    # Binary expressions (string concatenation)
    if node.type == "binary_expression":
        operator = get_node_text(node.child_by_field_name("operator"), source)
        if operator in {"+", "+="}:
            left = node.child_by_field_name("left")
            right = node.child_by_field_name("right")
            return (_is_untrusted_input(left, source, tainted_names) or
                    _is_untrusted_input(right, source, tainted_names))

    # Call expressions like .format(), .replace()
    if node.type == "call_expression":
        callee = get_call_callee(node)
        if callee and callee.type == "member_expression":
            prop = get_member_expression_property(callee)
            prop_name = get_identifier_name(prop, source) if prop else None
            if prop_name in {"format", "replace", "concat", "replaceAll"}:
                obj = get_member_expression_object(callee)
                if _is_untrusted_input(obj, source, tainted_names):
                    return True
                args = get_call_arguments(callee)
                for arg in args:
                    if arg.type not in {",", "(", ")"}:
                        if _is_untrusted_input(arg, source, tainted_names):
                            return True

    # Check children recursively
    for child in node.children:
        if _is_untrusted_input(child, source, tainted_names):
            return True

    return False


def _is_shell_sink(node, source: str) -> tuple[bool, str | None]:
    """Check if a call expression is a shell execution sink."""
    if not is_call_expression(node):
        return False, None

    callee = get_call_callee(node)
    if not callee:
        return False, None

    # Direct function calls like exec(), spawn(), etc. (from destructured imports)
    if callee.type == "identifier":
        func_name = get_identifier_name(callee, source)
        if func_name and func_name in SHELL_SINKS:
            return True, func_name

    # child_process.exec(), child_process.spawn(), etc.
    if callee.type == "member_expression":
        obj = get_member_expression_object(callee)
        prop = get_member_expression_property(callee)

        if obj and prop:
            obj_name = get_identifier_name(obj, source)
            prop_name = get_identifier_name(prop, source)

            # Direct child_process.exec, etc.
            if obj_name == "child_process" and prop_name in SHELL_SINKS:
                return True, prop_name

            # child_process.promises.exec, etc. (less common)
            if obj.type == "member_expression":
                parent_obj = get_member_expression_object(obj)
                parent_prop = get_member_expression_property(obj)
                if (parent_obj and parent_prop and
                    get_identifier_name(parent_obj, source) == "child_process" and
                    prop_name in SHELL_SINKS):
                    return True, prop_name

            # require('child_process').exec()
            if obj.type == "call_expression":
                callee_obj = get_call_callee(obj)
                if (callee_obj and callee_obj.type == "identifier" and
                    get_identifier_name(callee_obj, source) == "require"):
                    args = get_call_arguments(obj)
                    for arg in args:
                        if arg.type == "string":
                            req_text = get_node_text(arg, source)
                            if "child_process" in req_text:
                                if prop_name in SHELL_SINKS:
                                    return True, prop_name

    return False, None


def _is_spawn_with_shell(node, source: str) -> bool:
    """Check if spawn/fork is called with shell: true."""
    if not is_call_expression(node):
        return False

    callee = get_call_callee(node)
    if not callee or callee.type != "member_expression":
        return False

    prop = get_member_expression_property(callee)
    prop_name = get_identifier_name(prop, source) if prop else None

    if prop_name not in {"spawn", "spawnSync", "fork"}:
        return False

    # Check for shell: true in options
    args = get_call_arguments(node)
    if len(args) >= 3:
        options_arg = args[2]
        if options_arg.type == "object":
            for prop_node in options_arg.children:
                if prop_node.type == "pair":
                    key = prop_node.child_by_field_name("key")
                    value = prop_node.child_by_field_name("value")
                    if (key and get_identifier_name(key, source) == "shell" and
                        value and value.type in {"true", "false"}):
                        return get_node_text(value, source) == "true"

    return False


def _get_command_argument(node) -> any:
    """Get the command argument from a shell execution call."""
    args = get_call_arguments(node)
    if args:
        for arg in args:
            if arg.type not in {",", "(", ")"}:
                return arg
    return None


class _CommandInjectionVisitor:
    """Find likely untrusted input flowing into shell command execution."""

    def __init__(self, source: str, file_path: str, language: str):
        self.source = source
        self.file_path = file_path
        self.language = language
        self.tainted_names: set[str] = set()
        self.assignments: dict[str, any] = {}
        self.detections: list[DetectionResult] = []
        self.seen_locations: set[tuple[int, int]] = set()

    def visit(self, node):
        """Visit a node and process it."""
        # Handle variable declarations
        if node.type in {"variable_declaration", "lexical_declaration"}:
            for child in node.children:
                if child.type == "variable_declarator":
                    name_node = child.child_by_field_name("name")
                    value_node = child.child_by_field_name("value")
                    if name_node and value_node:
                        name = get_identifier_name(name_node, self.source)
                        if name:
                            self.assignments[name] = value_node
                            if _is_untrusted_input(value_node, self.source, self.tainted_names):
                                self.tainted_names.add(name)

        # Handle assignments
        elif node.type == "assignment_expression":
            left = node.child_by_field_name("left")
            right = node.child_by_field_name("right")

            if left and left.type == "identifier":
                name = get_identifier_name(left, self.source)
                if name:
                    self.assignments[name] = right
                    if _is_untrusted_input(right, self.source, self.tainted_names):
                        self.tainted_names.add(name)
                    else:
                        self.tainted_names.discard(name)

        # Check for shell sinks
        is_shell_sink, sink_name = _is_shell_sink(node, self.source)
        if is_shell_sink:
            cmd_arg = _get_command_argument(node)
            if cmd_arg and _is_untrusted_input(cmd_arg, self.source, self.tainted_names):
                self._add_detection(node, cmd_arg, sink_name)

        # Check for spawn with shell=true
        elif _is_spawn_with_shell(node, self.source):
            cmd_arg = _get_command_argument(node)
            if cmd_arg and _is_untrusted_input(cmd_arg, self.source, self.tainted_names):
                self._add_detection(node, cmd_arg, "spawn (shell=true)")

        # Recursively visit children
        for child in node.children:
            self.visit(child)

    def _add_detection(self, call_node, command_node, sink_name: str):
        location = node_to_source_location(call_node, self.source)
        key = (location["start_line"], location["start_column"])

        if key in self.seen_locations:
            return
        self.seen_locations.add(key)

        try:
            command_source = get_node_text(command_node, self.source)
        except Exception:
            command_source = None

        self.detections.append(
            DetectionResult(
                detector_type="AST",
                vulnerability_slug="command-injection",
                file_path=self.file_path,
                location=SourceLocation(
                    start_line=location["start_line"],
                    start_column=location["start_column"],
                    end_line=location["end_line"],
                    end_column=location["end_column"],
                ),
                confidence=0.90,
                evidence=DetectionEvidence(
                    type="tainted_command",
                    message=(
                        "Untrusted input may influence a command executed "
                        "through a shell."
                    ),
                    source=command_source,
                ),
                metadata=DetectionMetadata(
                    analyzer=ANALYZER,
                    analyzer_version=ANALYZER_VERSION,
                    rule_id=RULE_ID,
                ),
            )
        )


def detect_js_command_injection(
    source: str,
    file_path: str,
    language: str = "javascript",
) -> list[DetectionResult]:
    """Return potential command injection findings without running the code."""
    try:
        tree = parse_javascript(source, language)
    except Exception:
        return []

    visitor = _CommandInjectionVisitor(source, file_path, language)
    visitor.visit(tree.root_node)

    return sorted(
        visitor.detections,
        key=lambda item: (
            item.location.start_line,
            item.location.start_column,
        ),
    )