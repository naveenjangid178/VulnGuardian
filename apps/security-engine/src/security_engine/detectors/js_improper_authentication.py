"""Tree-sitter based heuristic detection for JavaScript/TypeScript Improper Authentication.

This detector identifies:
- Explicit authentication-bypass-like function calls.
- Express/Koa/Fastify routes with no authentication middleware visible.
- Missing authentication checks on route handlers.

Limitations:
- Authentication may be enforced by global middleware, router-level middleware,
  or custom framework integrations.
- Middleware names are indicators, not proof of security.
- Findings require human review.
"""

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
    is_call_expression,
    get_call_callee,
    get_call_arguments,
    get_member_expression_object,
    get_member_expression_property,
    node_to_source_location,
)

RULE_ID = "JS-AUTH-001"
ANALYZER_VERSION = "0.1.0"
ANALYZER = "vulnguardian-js-ts"

# Explicit authentication bypass function names
BYPASS_FUNCTION_NAMES = {
    "skipAuth",
    "skip_auth",
    "disableAuth",
    "disable_auth",
    "bypassAuth",
    "bypass_auth",
    "noAuth",
    "no_auth",
}

# Known authentication middleware/function names
AUTH_MIDDLEWARE_NAMES = {
    "authenticate",
    "requireAuth",
    "require_auth",
    "verifyToken",
    "verify_token",
    "verifyJWT",
    "verify_jwt",
    "checkAuth",
    "check_auth",
    "isAuthenticated",
    "is_authenticated",
    "ensureAuthenticated",
    "ensure_authenticated",
    "authorize",
    "requireRole",
    "require_role",
    "requirePermission",
    "require_permission",
    "passport.authenticate",
    "jwt",
    "expressJwt",
    "express_jwt",
}

# HTTP method names for route definitions
HTTP_METHODS = {
    "get",
    "post",
    "put",
    "patch",
    "delete",
    "options",
    "head",
    "all",
    "use",
}

# Common router/app variable names
ROUTER_NAMES = {
    "app",
    "router",
    "server",
    "api",
    "routes",
}


def _call_name(node, source: str) -> str | None:
    """Return a called function or method name."""
    if not is_call_expression(node):
        return None

    callee = get_call_callee(node)
    if not callee:
        return None

    if callee.type == "identifier":
        return get_identifier_name(callee, source)

    if callee.type == "member_expression":
        return get_identifier_name(get_member_expression_property(callee), source)

    return None


def _dotted_name(node, source: str) -> str | None:
    """Return a dotted name for a Name or Attribute expression."""
    if node.type == "identifier":
        return get_identifier_name(node, source)

    if node.type == "member_expression":
        obj = get_member_expression_object(node)
        prop = get_member_expression_property(node)
        if obj and prop:
            parent = _dotted_name(obj, source)
            prop_name = get_identifier_name(prop, source)
            return f"{parent}.{prop_name}" if parent else prop_name

    return None


def _contains_auth_middleware(node, source: str) -> bool:
    """Check whether an expression visibly references a known auth helper."""
    for child in walk_tree(node):
        name = _dotted_name(child, source)
        if name:
            # Check last part of dotted name
            last_part = name.rsplit(".", 1)[-1]
            if last_part in AUTH_MIDDLEWARE_NAMES:
                return True
    return False


def _is_route_definition(node, source: str) -> tuple[bool, str | None]:
    """
    Check if a call expression is a route definition (app.get, router.post, etc.).
    Returns (is_route, http_method).
    """
    if not is_call_expression(node):
        return False, None

    callee = get_call_callee(node)
    if not callee or callee.type != "member_expression":
        return False, None

    obj = get_member_expression_object(callee)
    prop = get_member_expression_property(callee)

    if not obj or not prop:
        return False, None

    obj_name = get_identifier_name(obj, source)
    method_name = get_identifier_name(prop, source)

    # Check if it's a router/app object calling an HTTP method
    if obj_name and obj_name in ROUTER_NAMES and method_name and method_name in HTTP_METHODS:
        return True, method_name

    return False, None


def _get_route_handler(node, source: str):
    """Get the handler function from a route definition."""
    if not is_call_expression(node):
        return None

    args = get_call_arguments(node)
    # Route handlers are typically the second argument (after path)
    # For app.get('/path', handler), handler is args[1]
    if len(args) >= 2:
        handler = args[1]
        if handler.type in {"arrow_function", "function", "function_expression", "identifier"}:
            return handler
    return None


def _has_visible_authentication(handler, route_call, source: str) -> bool:
    """Look for explicit authentication middleware indicators in route."""
    # Check route call arguments for middleware (can be multiple args before handler)
    if is_call_expression(route_call):
        args = get_call_arguments(route_call)
        # Check all arguments except the last one (handler) for auth middleware
        for arg in args[:-1]:
            if _contains_auth_middleware(arg, source):
                return True

    # Check handler function parameters for user/auth objects
    if handler and handler.type in {"arrow_function", "function", "function_expression"}:
        params = handler.child_by_field_name("parameters")
        if params:
            for param in params.children:
                if param.type == "identifier":
                    param_name = get_identifier_name(param, source)
                    if param_name and param_name in {"user", "currentUser", "current_user", "auth", "session", "req"}:
                        # Check if req has user property accessed
                        return True

    return False


def _is_explicit_bypass_call(node, source: str) -> bool:
    """Check for explicit calls that resemble authentication bypasses."""
    if not is_call_expression(node):
        return False

    name = _call_name(node, source)
    if name and name in BYPASS_FUNCTION_NAMES:
        return True

    return False


def detect_js_improper_authentication(
    source: str,
    file_path: str = "<unknown>",
    language: str = "javascript",
) -> list[DetectionResult]:
    """Detect explicit bypass markers and routes without visible auth checks."""
    try:
        tree = parse_javascript(source, language)
    except Exception:
        return []

    detections: list[DetectionResult] = []
    seen: set[tuple[int, str]] = set()

    def add_finding(
        node,
        *,
        kind: str,
        message: str,
        confidence: float,
    ) -> None:
        line = node.start_point[0] + 1
        if (line, kind) in seen:
            return
        seen.add((line, kind))

        evidence_source = get_node_text(node, source) or kind

        location = node_to_source_location(node, source)

        detections.append(
            DetectionResult(
                detector_type="AST",
                vulnerability_slug="improper-authentication",
                file_path=file_path,
                location=SourceLocation(
                    start_line=location["start_line"],
                    start_column=location["start_column"],
                    end_line=location["end_line"],
                    end_column=location["end_column"],
                ),
                confidence=confidence,
                evidence=DetectionEvidence(
                    type=kind,
                    message=message,
                    source=evidence_source,
                ),
                metadata=DetectionMetadata(
                    analyzer=ANALYZER,
                    analyzer_version=ANALYZER_VERSION,
                    rule_id=RULE_ID,
                ),
            )
        )

    # Detect explicit calls that resemble authentication bypasses
    for node in walk_tree(tree.root_node):
        if _is_explicit_bypass_call(node, source):
            add_finding(
                node,
                kind="potential-authentication-bypass",
                message=(
                    "An authentication-bypass-like function is called. "
                    "Verify that it cannot disable authentication on "
                    "protected operations."
                ),
                confidence=0.70,
            )

    # Detect routes without visible authentication indicators
    for node in walk_tree(tree.root_node):
        is_route, method = _is_route_definition(node, source)
        if not is_route:
            continue

        handler = _get_route_handler(node, source)
        if _has_visible_authentication(handler, node, source):
            continue

        # Skip if it's a common public route pattern (health checks, static files, etc.)
        route_path = ""
        args = get_call_arguments(node)
        if args and args[0].type == "string":
            route_path = get_node_text(args[0], source)

        # Common public routes that typically don't need auth
        public_patterns = ["/health", "/ping", "/ready", "/live", "/metrics", "/favicon.ico"]
        if any(pattern in route_path for pattern in public_patterns):
            continue

        add_finding(
            node,
            kind="route-without-visible-authentication",
            message=(
                f"This {method.upper()} route has no recognized authentication "
                "middleware in its definition. Authentication "
                "may still be enforced by global middleware or router configuration; "
                "review before classifying this as a vulnerability."
            ),
            confidence=0.40,
        )

    detections.sort(
        key=lambda finding: (
            finding.location.start_line,
            finding.location.start_column or 0,
        )
    )
    return detections