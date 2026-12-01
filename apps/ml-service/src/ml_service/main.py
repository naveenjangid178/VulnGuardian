"""VulnGuardian ML Service - FastAPI application for vulnerability detection."""

from contextlib import asynccontextmanager
from typing import Annotated, Any

from fastapi import FastAPI, HTTPException
from pydantic import BaseModel, Field

from ml_service.model import (
    VulnerabilityClassifier,
    VULNERABILITY_TYPES,
    initialize_model,
    get_classifier,
)


class PredictRequest(BaseModel):
    """Request model for vulnerability prediction."""
    code: Annotated[str, Field(..., description="Source code to analyze", min_length=1)]
    language: Annotated[str | None, Field(None, description="Programming language (optional)")] = None


class VulnerabilityPrediction(BaseModel):
    """Single vulnerability prediction with confidence."""
    type: Annotated[str, Field(..., description="Vulnerability type")]
    confidence: Annotated[float, Field(..., description="Confidence score (0-1)", ge=0.0, le=1.0)]
    detected: Annotated[bool, Field(..., description="Whether vulnerability was detected")]


class PredictResponse(BaseModel):
    """Response model for vulnerability prediction."""
    predictions: Annotated[list[VulnerabilityPrediction], Field(..., description="List of vulnerability predictions")]
    language: Annotated[str | None, Field(None, description="Detected or provided language")]


@asynccontextmanager
async def lifespan(app: FastAPI):
    """Application lifespan handler - initialize model on startup."""
    print("Starting VulnGuardian ML Service...")
    initialize_model()
    print("ML Service ready!")
    yield
    print("Shutting down ML Service...")


app = FastAPI(
    title="VulnGuardian ML Service",
    version="0.1.0",
    description="Machine learning service for vulnerability detection in source code",
    lifespan=lifespan,
)


@app.get("/health")
async def health() -> dict[str, str]:
    """Health check endpoint."""
    return {"status": "ok"}


@app.get("/model/info")
async def model_info() -> dict[str, Any]:
    """Get information about the loaded model."""
    classifier = get_classifier()
    return {
        "vulnerability_types": VULNERABILITY_TYPES,
        "is_trained": classifier.is_trained,
        "model_type": "TF-IDF + Logistic Regression (MultiOutput)",
    }


@app.post("/predict", response_model=PredictResponse)
async def predict(request: PredictRequest) -> PredictResponse:
    """Predict vulnerabilities in source code.

    Args:
        request: Prediction request containing source code and optional language

    Returns:
        Predictions for each vulnerability type with confidence scores
    """
    classifier = get_classifier()

    if not classifier.is_trained:
        raise HTTPException(status_code=503, detail="Model not initialized")

    try:
        # Get probability predictions
        probabilities = classifier.predict(request.code)

        # Build response with all vulnerability types
        predictions = [
            VulnerabilityPrediction(
                type=vuln_type,
                confidence=probabilities[vuln_type],
                detected=probabilities[vuln_type] >= 0.5,
            )
            for vuln_type in VULNERABILITY_TYPES
        ]

        return PredictResponse(
            predictions=predictions,
            language=request.language,
        )
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Prediction failed: {str(e)}")


@app.post("/predict/batch")
async def predict_batch(requests: list[PredictRequest]) -> list[PredictResponse]:
    """Predict vulnerabilities for multiple code snippets.

    Args:
        requests: List of prediction requests

    Returns:
        List of predictions for each code snippet
    """
    classifier = get_classifier()

    if not classifier.is_trained:
        raise HTTPException(status_code=503, detail="Model not initialized")

    results = []
    for req in requests:
        try:
            probabilities = classifier.predict(req.code)
            predictions = [
                VulnerabilityPrediction(
                    type=vuln_type,
                    confidence=probabilities[vuln_type],
                    detected=probabilities[vuln_type] >= 0.5,
                )
                for vuln_type in VULNERABILITY_TYPES
            ]
            results.append(PredictResponse(predictions=predictions, language=req.language))
        except Exception as e:
            raise HTTPException(status_code=500, detail=f"Batch prediction failed: {str(e)}")

    return results