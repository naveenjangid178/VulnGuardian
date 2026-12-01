# VulnGuardian Security Engine
FROM python:3.12-slim

WORKDIR /app

# Install system dependencies for tree-sitter
RUN apt-get update && apt-get install -y --no-install-recommends \
    gcc \
    && rm -rf /var/lib/apt/lists/*

# Install uv
RUN pip install --no-cache-dir uv

# Copy dependency files, README, and source code
COPY apps/security-engine/pyproject.toml apps/security-engine/uv.lock apps/security-engine/README.md ./
COPY apps/security-engine/src/ ./src/

# Install dependencies (without building the local package)
RUN uv sync --frozen --no-dev --no-build

# Expose port
EXPOSE 8000

# Run the application
CMD ["uv", "run", "uvicorn", "security_engine.main:app", "--host", "0.0.0.0", "--port", "8000"]