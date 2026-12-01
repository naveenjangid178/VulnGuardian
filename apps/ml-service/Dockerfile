# VulnGuardian ML Service
FROM python:3.12-slim

WORKDIR /app

# Install uv
RUN pip install --no-cache-dir uv

# Copy dependency files, README, and source code
COPY apps/ml-service/pyproject.toml apps/ml-service/uv.lock apps/ml-service/README.md ./
COPY apps/ml-service/src/ ./src/

# Create models directory for the trained model
RUN mkdir -p src/ml_service/models

# Install dependencies (without building the local package)
RUN uv sync --frozen --no-dev --no-build

# Expose port
EXPOSE 8001

# Run the application
CMD ["uv", "run", "uvicorn", "ml_service.main:app", "--host", "0.0.0.0", "--port", "8001"]