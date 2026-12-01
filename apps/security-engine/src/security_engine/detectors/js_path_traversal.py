"""Tree-sitter based heuristic detection for JavaScript/TypeScript Path Traversal."""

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
    get_variable_declarator_name,
    get_variable_declarator_value,
    get_assignment_left,
    get_assignment_right,
)

RULE_ID = "JS-PATH-TRAVERSAL-001"
ANALYZER_VERSION = "0.1.0"
ANALYZER = "vulnguardian-js-ts"

# File system operations that can access files (Node.js fs module)
FS_SINKS = {
    "readFile",
    "readFileSync",
    "writeFile",
    "writeFileSync",
    "appendFile",
    "appendFileSync",
    "unlink",
    "unlinkSync",
    "rmdir",
    "rmdirSync",
    "mkdir",
    "mkdirSync",
    "readdir",
    "readdirSync",
    "stat",
    "statSync",
    "lstat",
    "lstatSync",
    "realpath",
    "realpathSync",
    "copyFile",
    "copyFileSync",
    "rename",
    "renameSync",
    "open",
    "openSync",
    "close",
    "closeSync",
    "createReadStream",
    "createWriteStream",
}

# Path manipulation methods that could be sinks
PATH_SINKS = {
    "join",
    "resolve",
    "relative",
    "basename",
    "dirname",
    "normalize",
}

# Sources of untrusted input (Express.js, Koa, Fastify, etc.)
REQUEST_PROPERTIES = {
    "params",
    "query",
    "body",
    "params",
    "headers",
    "cookies",
    "files",
}

INPUT_METHODS = {
    "get",
    "post",
    "put",
    "patch",
    "delete",
}

# Common request object names
REQUEST_NAMES = {
    "req",
    "request",
    "ctx",
    "context",
}


class _PathTraversalVisitor:
    """Find suspicious file operations involving untrusted input."""

    def __init__(self, source: str, file_path: str, language: str):
        self.source = source
        self.file_path = file_path
        self.language = language
        self.tainted_names: set[str] = set()
        self.assignments: dict[str, any] = {}  # name -> node
        self.detections: list[DetectionResult] = []
        self.seen: set[tuple[int, int]] = set()

    def _is_untrusted_input(self, node) -> bool:
        """Check if a node represents untrusted input."""
        if node is None:
            return False

        # Direct request property access: req.params.id, req.query.file, etc.
        if node.type == "member_expression":
            obj = get_member_expression_object(node)
            prop = get_member_expression_property(node)

            if obj and prop:
                obj_name = get_identifier_name(obj, self.source)
                prop_name = get_identifier_name(prop, self.source)

                if obj_name and obj_name in REQUEST_NAMES:
                    if prop_name and prop_name in REQUEST_PROPERTIES:
                        return True

                # Nested: req.params.id, req.body.file, etc.
                if obj.type == "member_expression":
                    parent_obj = get_member_expression_object(obj)
                    parent_prop = get_member_expression_property(obj)
                    if parent_obj and parent_prop:
                        parent_obj_name = get_identifier_name(parent_obj, self.source)
                        parent_prop_name = get_identifier_name(parent_prop, self.source)
                        if (parent_obj_name in REQUEST_NAMES and
                            parent_prop_name in REQUEST_PROPERTIES):
                            return True

        # Call expressions like req.query.get('file')
        if node.type == "call_expression":
            callee = get_call_callee(node)
            if callee and callee.type == "member_expression":
                method_prop = get_member_expression_property(callee)
                method_name = get_identifier_name(method_prop, self.source) if method_prop else None

                if method_name in INPUT_METHODS:
                    obj = get_member_expression_object(callee)
                    if obj and obj.type == "member_expression":
                        parent_obj = get_member_expression_object(obj)
                        parent_prop = get_member_expression_property(obj)
                        if parent_obj and parent_prop:
                            parent_obj_name = get_identifier_name(parent_obj, self.source)
                            parent_prop_name = get_identifier_name(parent_prop, self.source)
                            if (parent_obj_name in REQUEST_NAMES and
                                parent_prop_name in REQUEST_PROPERTIES):
                                return True

        # Template strings with interpolations (could contain user input)
        if is_template_string(node) and has_template_interpolation(node):
            return True

        # Variables that we've tracked as tainted
        if node.type == "identifier":
            name = get_identifier_name(node, self.source)
            if name and name in self.tainted_names:
                return True

        # Binary expressions with tainted parts
        if node.type == "binary_expression":
            operator = get_node_text(node.child_by_field_name("operator"), self.source)
            if operator in {"+", "+="}:
                left = node.child_by_field_name("left")
                right = node.child_by_field_name("right")
                return self._is_untrusted_input(left) or self._is_untrusted_input(right)

        # Call expressions like path.join(tainted, ...)
        if node.type == "call_expression":
            callee = get_call_callee(node)
            if callee and callee.type == "member_expression":
                prop = get_member_expression_property(callee)
                prop_name = get_identifier_name(prop, self.source) if prop else None
                if prop_name in PATH_SINKS:
                    args = get_call_arguments(callee)
                    for arg in args:
                        if arg.type not in {",", "(", ")"}:
                            if self._is_untrusted_input(arg):
                                return True

        return False

    def _is_fs_sink_call(self, node) -> tuple[bool, any]:
        """Check if a call expression is a filesystem sink."""
        if not is_call_expression(node):
            return False, None

        callee = get_call_callee(node)
        if not callee:
            return False, None

        # Direct fs.method() calls
        if callee.type == "member_expression":
            obj = get_member_expression_object(callee)
            prop = get_member_expression_property(callee)

            if obj and prop:
                obj_name = get_identifier_name(obj, self.source)
                prop_name = get_identifier_name(prop, self.source)

                # Check for fs.readFileSync, fs.writeFile, etc.
                if obj_name == "fs" and prop_name in FS_SINKS:
                    return True, node

                # Check for fs.promises.readFile, etc.
                if obj.type == "member_expression":
                    parent_obj = get_member_expression_object(obj)
                    parent_prop = get_member_expression_property(obj)
                    if (parent_obj and parent_prop and
                        get_identifier_name(parent_obj, self.source) == "fs" and
                        get_identifier_name(parent_prop, self.source) == "promises" and
                        prop_name in FS_SINKS):
                        return True, node

        return False, None

    def _get_path_argument(self, node) -> any:
        """Get the path argument from a filesystem call."""
        if node.type in {"call_expression", "new_expression"}:
            args = get_call_arguments(node)
            if args:
                for arg in args:
                    if arg.type not in {",", "(", ")"}:
                        return arg
        return None

    def _resolve_variable(self, name: str):
        """Resolve a variable name to its assigned value."""
        if name in self.assignments:
            return self.assignments[name]
        return None

    def visit(self, node):
        """Visit a node and process it."""
        # Handle variable declarations
        if node.type in {"variable_declaration", "lexical_declaration"}:
            for child in node.children:
                if child.type == "variable_declarator":
                    name = get_variable_declarator_name(child, self.source)
                    value = get_variable_declarator_value(child)
                    if name and value:
                        self.assignments[name] = value
                        if self._is_untrusted_input(value):
                            self.tainted_names.add(name)

        # Handle assignments
        elif node.type == "assignment_expression":
            left = get_assignment_left(node)
            right = get_assignment_right(node)

            if left and left.type == "identifier":
                name = get_identifier_name(left, self.source)
                if name:
                    self.assignments[name] = right
                    if self._is_untrusted_input(right):
                        self.tainted_names.add(name)
                    else:
                        self.tainted_names.discard(name)

        # Check for filesystem sinks
        is_sink, sink_node = self._is_fs_sink_call(node)
        if is_sink:
            path_arg = self._get_path_argument(sink_node)
            if path_arg and self._is_untrusted_input(path_arg):
                self._add_detection(sink_node, path_arg)

        # Recursively visit children
        for child in node.children:
            self.visit(child)

    def _add_detection(self, sink_node, path_node):
        location = node_to_source_location(sink_node, self.source)
        key = (location["start_line"], location["start_column"])

        if key in self.seen:
            return
        self.seen.add(key)

        evidence_source = get_node_text(path_node, self.source) or "potentially untrusted file path"

        self.detections.append(
            DetectionResult(
                detector_type="AST",
                vulnerability_slug="path-traversal",
                file_path=self.file_path,
                location=SourceLocation(
                    start_line=location["start_line"],
                    start_column=location["start_column"],
                    end_line=location["end_line"],
                    end_column=location["end_column"],
                ),
                confidence=0.70,
                evidence=DetectionEvidence(
                    type="untrusted-file-path",
                    message=(
                        "A file operation appears to use a path derived "
                        "from potentially untrusted input. Validate the "
                        "input and resolve the final path to ensure it "
                        "remains inside the intended directory."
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


def detect_js_path_traversal(
    source: str,
    file_path: str,
    language: str = "javascript",
) -> list[DetectionResult]:
    """
    Detect suspicious file operations using potentially untrusted paths in JS/TS.

    This heuristic detector does not execute submitted source code and
    does not provide complete interprocedural taint analysis.
    """
    try:
        tree = parse_javascript(source, language)
    except Exception:
        return []

    visitor = _PathTraversalVisitor(source, file_path, language)
    visitor.visit(tree.root_node)

    visitor.detections.sort(
        key=lambda finding: (
            finding.location.start_line,
            finding.location.start_column or 0,
        )
    )

    return visitor.detections