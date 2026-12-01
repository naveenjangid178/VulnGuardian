from fastapi import FastAPI

from security_engine.models.analysis import AnalysisRequest, AnalysisResponse
from security_engine.detectors.hardcoded_credentials import (
    detect_hardcoded_credentials,
)
from security_engine.detectors.command_injection import (
    detect_command_injection,
)
from security_engine.detectors.improper_authentication import (
    detect_improper_authentication,
)
from security_engine.detectors.xss import detect_xss
from security_engine.detectors.sql_injection import detect_sql_injection
from security_engine.detectors.path_traversal import detect_path_traversal
from security_engine.detectors.js_hardcoded_credentials import (
    detect_js_hardcoded_credentials,
)
from security_engine.detectors.js_command_injection import (
    detect_js_command_injection,
)
from security_engine.detectors.js_improper_authentication import (
    detect_js_improper_authentication,
)
from security_engine.detectors.js_xss import detect_js_xss
from security_engine.detectors.js_sql_injection import detect_js_sql_injection
from security_engine.detectors.js_path_traversal import detect_js_path_traversal
from security_engine.detectors.ml_detector import detect_ml


app = FastAPI(
    title="VulnGuardian Security Engine",
    version="0.1.0",
)


@app.get("/health")
def health():
    return {
        "status": "ok",
        "service": "security-engine",
    }


# Language normalization
PYTHON_LANGUAGES = {"python", "py"}
JS_LANGUAGES = {"javascript", "js", "typescript", "ts", "tsx"}


def _normalize_language(language: str) -> str:
    """Normalize language string to a standard form."""
    return language.strip().lower()


def _is_python(language: str) -> bool:
    return _normalize_language(language) in PYTHON_LANGUAGES


def _is_javascript(language: str) -> bool:
    return _normalize_language(language) in JS_LANGUAGES


def _get_js_language(language: str) -> str:
    """Map language to tree-sitter language."""
    lang = _normalize_language(language)
    if lang in {"typescript", "ts"}:
        return "typescript"
    elif lang == "tsx":
        return "tsx"
    else:
        return "javascript"


@app.post("/analyze", response_model=AnalysisResponse)
def analyze(request: AnalysisRequest) -> AnalysisResponse:
    detections = []

    for source_file in request.files:
        language = source_file.language.strip().lower()
        path = source_file.path

        if _is_python(language):
            # Python detectors
            detections.extend(
                detect_hardcoded_credentials(
                    source=source_file.content,
                    file_path=path,
                )
            )

            detections.extend(
                detect_sql_injection(
                    source=source_file.content,
                    file_path=path,
                )
            )

            detections.extend(
                detect_path_traversal(
                    source=source_file.content,
                    file_path=path,
                )
            )

            detections.extend(
                detect_command_injection(
                    source=source_file.content,
                    file_path=source_file.path,
                )
            )

            detections.extend(
                detect_xss(
                    source=source_file.content,
                    file_path=path,
                )
            )

            detections.extend(
                detect_improper_authentication(
                    source=source_file.content,
                    file_path=path,
                )
            )

            # ML-based detection for Python
            detections.extend(
                detect_ml(
                    source=source_file.content,
                    file_path=path,
                    language="python",
                )
            )

        elif _is_javascript(language):
            # JavaScript/TypeScript detectors
            js_lang = _get_js_language(language)

            detections.extend(
                detect_js_hardcoded_credentials(
                    source=source_file.content,
                    file_path=path,
                    language=js_lang,
                )
            )

            detections.extend(
                detect_js_sql_injection(
                    source=source_file.content,
                    file_path=path,
                    language=js_lang,
                )
            )

            detections.extend(
                detect_js_path_traversal(
                    source=source_file.content,
                    file_path=path,
                    language=js_lang,
                )
            )

            detections.extend(
                detect_js_command_injection(
                    source=source_file.content,
                    file_path=path,
                    language=js_lang,
                )
            )

            detections.extend(
                detect_js_xss(
                    source=source_file.content,
                    file_path=path,
                    language=js_lang,
                )
            )

            detections.extend(
                detect_js_improper_authentication(
                    source=source_file.content,
                    file_path=path,
                    language=js_lang,
                )
            )

            # ML-based detection for JavaScript/TypeScript
            detections.extend(
                detect_ml(
                    source=source_file.content,
                    file_path=path,
                    language=js_lang,
                )
            )

        # Other languages are skipped for now

    return AnalysisResponse(
        scan_id=request.scan_id,
        detections=detections,
    )