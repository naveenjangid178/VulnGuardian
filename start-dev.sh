#!/bin/bash
# VulnGuardian Development Startup Script
# Starts all services locally for development

set -e

echo "🚀 Starting VulnGuardian Development Environment"

# Colors for output
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
RED='\033[0;31m'
NC='\033[0m' # No Color

# Function to check if a command exists
command_exists() {
    command -v "$1" >/dev/null 2>&1
}

# Function to check if a port is in use
port_in_use() {
    lsof -i:"$1" >/dev/null 2>&1
}

# Check prerequisites
echo -e "${YELLOW}Checking prerequisites...${NC}"

if ! command_exists pnpm; then
    echo -e "${RED}pnpm not found. Please install pnpm first.${NC}"
    exit 1
fi

if ! command_exists uv; then
    echo -e "${RED}uv not found. Please install uv first (pip install uv).${NC}"
    exit 1
fi

if ! command_exists psql; then
    echo -e "${YELLOW}psql not found. Make sure PostgreSQL is installed and running.${NC}"
fi

# Check if PostgreSQL is running
if ! port_in_use 5432; then
    echo -e "${YELLOW}PostgreSQL not detected on port 5432. Starting with docker-compose...${NC}"
    docker-compose up -d postgres
    echo -e "${GREEN}PostgreSQL started.${NC}"
    sleep 3
fi

# Setup API
echo -e "${YELLOW}Setting up API...${NC}"
cd apps/api
if [ ! -d "node_modules" ]; then
    pnpm install
fi
pnpm prisma generate
pnpm prisma migrate deploy
cd ../..

# Setup Security Engine
echo -e "${YELLOW}Setting up Security Engine...${NC}"
cd apps/security-engine
uv sync --frozen
cd ../..

# Setup ML Service
echo -e "${YELLOW}Setting up ML Service...${NC}"
cd apps/ml-service
uv sync --frozen
cd ../..

# Start services in background
echo -e "${YELLOW}Starting services...${NC}"

# Start ML Service
echo -e "${GREEN}Starting ML Service on port 8001...${NC}"
cd apps/ml-service
uv run uvicorn ml_service.main:app --host 0.0.0.0 --port 8001 --reload > ../../ml-service.log 2>&1 &
ML_PID=$!
cd ../..

# Wait for ML service to be ready
sleep 3

# Start Security Engine
echo -e "${GREEN}Starting Security Engine on port 8000...${NC}"
cd apps/security-engine
ML_SERVICE_URL=http://127.0.0.1:8001 uv run uvicorn security_engine.main:app --host 0.0.0.0 --port 8000 --reload > ../../security-engine.log 2>&1 &
SE_PID=$!
cd ../..

# Wait for Security Engine to be ready
sleep 3

# Start API
echo -e "${GREEN}Starting API on port 3000...${NC}"
cd apps/api
DATABASE_URL=postgresql://vulnguardian:vulnguardian_dev@localhost:5432/vulnguardian \
SECURITY_ENGINE_URL=http://127.0.0.1:8000 \
JWT_SECRET=dev-secret-change-in-production \
pnpm run start:dev > ../../api.log 2>&1 &
API_PID=$!
cd ../..

# Save PIDs for cleanup
echo $ML_PID > .ml-service.pid
echo $SE_PID > .security-engine.pid
echo $API_PID > .api.pid

echo ""
echo -e "${GREEN}✅ All services started!${NC}"
echo ""
echo "Service URLs:"
echo "  - API:           http://localhost:3000"
echo "  - Security Engine: http://localhost:8000"
echo "  - ML Service:    http://localhost:8001"
echo "  - PostgreSQL:    localhost:5432"
echo ""
echo "Logs:"
echo "  - API:           tail -f api.log"
echo "  - Security Engine: tail -f security-engine.log"
echo "  - ML Service:    tail -f ml-service.log"
echo ""
echo -e "${YELLOW}Press Ctrl+C to stop all services${NC}"

# Wait for interrupt
trap "echo 'Stopping services...'; kill $ML_PID $SE_PID $API_PID 2>/dev/null; rm -f .ml-service.pid .security-engine.pid .api.pid; exit 0" INT TERM
wait