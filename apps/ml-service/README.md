# VulnGuardian ML Service

Machine Learning service for vulnerability detection in source code.

## Features

- **FastAPI** based REST API
- **TF-IDF + Logistic Regression** model for vulnerability classification
- Supports 6 vulnerability types:
  - SQL Injection
  - Cross-Site Scripting (XSS)
  - Path Traversal
  - Command Injection
  - Hardcoded Credentials
  - Improper Authentication
- Returns confidence scores for each vulnerability type
- Model trains automatically on first run and persists to disk

## API Endpoints

### GET `/health`
Health check endpoint.

**Response:**
```json
{"status": "ok"}
```

### GET `/model/info`
Get information about the loaded model.

**Response:**
```json
{
  "vulnerability_types": ["sql-injection", "xss", "path-traversal", "command-injection", "hardcoded-credentials", "improper-authentication"],
  "is_trained": true,
  "model_type": "TF-IDF + Logistic Regression (MultiOutput)"
}
```

### POST `/predict`
Predict vulnerabilities in source code.

**Request:**
```json
{
  "code": "cursor.execute(f\"SELECT * FROM users WHERE id = {user_id}\")",
  "language": "python"
}
```

**Response:**
```json
{
  "predictions": [
    {"type": "sql-injection", "confidence": 0.8364, "detected": true},
    {"type": "xss", "confidence": 0.2119, "detected": false},
    {"type": "path-traversal", "confidence": 0.1928, "detected": false},
    {"type": "command-injection", "confidence": 0.1954, "detected": false},
    {"type": "hardcoded-credentials", "confidence": 0.1918, "detected": false},
    {"type": "improper-authentication", "confidence": 0.1913, "detected": false}
  ],
  "language": "python"
}
```

### POST `/predict/batch`
Predict vulnerabilities for multiple code snippets.

**Request:**
```json
[
  {"code": "cursor.execute(f\"SELECT * FROM users WHERE id = {user_id}\")"},
  {"code": "return f\"<div>{user_input}</div>\""}
]
```

**Response:**
Array of prediction responses (same format as `/predict`).

## Running the Service

### Using uv (recommended)

```bash
# Install dependencies
uv sync

# Run the service
uv run uvicorn ml_service.main:app --host 0.0.0.0 --port 8000
```

### Using Python directly

```bash
# Install dependencies
pip install -e .

# Run the service
uvicorn ml_service.main:app --host 0.0.0.0 --port 8000
```

## Model Training

The model is automatically trained on first startup using synthetic training data. The trained model is saved to `src/ml_service/models/vulnerability_classifier.pkl` and loaded on subsequent runs.

To force retraining, delete the model file and restart the service.

## Architecture

- **TF-IDF Vectorizer**: Character n-grams (3-5) for code feature extraction
- **MultiOutputClassifier**: Logistic Regression for each vulnerability type
- **Pipeline**: Combined vectorizer + classifier for easy serialization

## Dependencies

- fastapi >= 0.141.1
- uvicorn >= 0.53.0
- scikit-learn >= 1.5.0
- numpy >= 1.26.0
- pydantic >= 2.7.0