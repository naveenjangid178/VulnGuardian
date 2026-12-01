"""Shared utilities for JavaScript/TypeScript AST parsing using tree-sitter."""

from tree_sitter import Language, Parser
import tree_sitter_javascript as ts_javascript
import tree_sitter_typescript as ts_typescript


# Initialize parsers for JavaScript and TypeScript
JS_LANGUAGE = Language(ts_javascript.language())
TS_LANGUAGE = Language(ts_typescript.language_typescript())
TSX_LANGUAGE = Language(ts_typescript.language_tsx())

_js_parser = Parser(JS_LANGUAGE)
_ts_parser = Parser(TS_LANGUAGE)
_tsx_parser = Parser(TSX_LANGUAGE)


def parse_js(source: str):
    """Parse JavaScript source code and return the tree-sitter tree."""
    return _js_parser.parse(bytes(source, "utf8"))


def parse_ts(source: str):
    """Parse TypeScript source code and return the tree-sitter tree."""
    return _ts_parser.parse(bytes(source, "utf8"))


def parse_tsx(source: str):
    """Parse TSX source code and return the tree-sitter tree."""
    return _tsx_parser.parse(bytes(source, "utf8"))


def parse_javascript(source: str, language: str = "javascript"):
    """Parse JavaScript/TypeScript source code based on language."""
    language = language.strip().lower()
    if language in {"typescript", "ts"}:
        return parse_ts(source)
    elif language in {"tsx"}:
        return parse_tsx(source)
    else:
        return parse_js(source)


def get_node_text(node, source: str) -> str:
    """Get the text content of a tree-sitter node."""
    return source[node.start_byte:node.end_byte]


def walk_tree(node):
    """Yield all nodes in a tree-sitter tree in pre-order."""
    yield node
    for child in node.children:
        yield from walk_tree(child)


def find_nodes_by_type(node, node_type: str):
    """Find all descendant nodes of a given type."""
    results = []
    for child in walk_tree(node):
        if child.type == node_type:
            results.append(child)
    return results


def find_ancestor_of_type(node, node_type: str):
    """Find the nearest ancestor of a given type."""
    current = node.parent
    while current:
        if current.type == node_type:
            return current
        current = current.parent
    return None


def is_call_expression(node) -> bool:
    """Check if node is a call expression."""
    return node.type in {"call_expression", "new_expression"}


def get_call_callee(node):
    """Get the callee (function being called) from a call expression."""
    if node.type == "call_expression":
        return node.child_by_field_name("function")
    elif node.type == "new_expression":
        return node.child_by_field_name("constructor")
    return None


def get_call_arguments(node):
    """Get the arguments of a call expression."""
    if node.type in {"call_expression", "new_expression"}:
        args_node = node.child_by_field_name("arguments")
        if args_node:
            return args_node.children
    return []


def get_member_expression_object(node):
    """Get the object of a member expression (e.g., 'obj' in 'obj.method()')."""
    if node.type == "member_expression":
        return node.child_by_field_name("object")
    return None


def get_member_expression_property(node):
    """Get the property of a member expression (e.g., 'method' in 'obj.method()')."""
    if node.type == "member_expression":
        return node.child_by_field_name("property")
    return None


def get_identifier_name(node, source: str) -> str | None:
    """Get the name of an identifier node."""
    if node.type in {"identifier", "property_identifier"}:
        return get_node_text(node, source)
    return None


def get_string_value(node, source: str) -> str | None:
    """Extract string value from a string literal or template string."""
    if node.type == "string":
        # Remove quotes
        text = get_node_text(node, source)
        return text[1:-1]
    elif node.type == "template_string":
        # For template strings, we return the raw text for analysis
        return get_node_text(node, source)
    return None


def node_to_source_location(node, source: str) -> dict:
    """Convert tree-sitter node to source location dict."""
    return {
        "start_line": node.start_point[0] + 1,
        "start_column": node.start_point[1] + 1,
        "end_line": node.end_point[0] + 1,
        "end_column": node.end_point[1] + 1,
    }


def is_template_string(node) -> bool:
    """Check if node is a template string (backtick string)."""
    return node.type == "template_string"


def has_template_interpolation(node) -> bool:
    """Check if a template string contains interpolations (${...})."""
    if node.type != "template_string":
        return False
    for child in node.children:
        if child.type == "template_substitution":
            return True
    return False


def get_variable_declarator_name(node, source: str):
    """Get the name of a variable declarator."""
    if node.type == "variable_declarator":
        name_node = node.child_by_field_name("name")
        if name_node:
            return get_node_text(name_node, source)
    return None


def get_variable_declarator_value(node):
    """Get the value of a variable declarator."""
    if node.type == "variable_declarator":
        return node.child_by_field_name("value")
    return None


def get_assignment_left(node):
    """Get the left-hand side of an assignment expression."""
    if node.type == "assignment_expression":
        return node.child_by_field_name("left")
    return None


def get_assignment_right(node):
    """Get the right-hand side of an assignment expression."""
    if node.type == "assignment_expression":
        return node.child_by_field_name("right")
    return None


def get_assignment_operator(node) -> str | None:
    """Get the operator of an assignment expression."""
    if node.type == "assignment_expression":
        return node.child_by_field_name("operator")
    return None