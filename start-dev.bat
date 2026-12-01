@echo off
REM VulnGuardian Development Startup Script for Windows
REM Starts all services locally for development

echo 🚀 Starting VulnGuardian Development Environment

REM Check prerequisites
where pnpm >nul 2>nul
if errorlevel 1 (
    echo [ERROR] pnpm not found. Please install pnpm first.
    exit /b 1
)

where uv >nul 2>nul
if errorlevel 1 (
    echo [ERROR] uv not found. Please install uv first (pip install uv).
    exit /b 1
)

REM Check if PostgreSQL is running
netstat -an | findstr :5432 >nul
if errorlevel 1 (
    echo [INFO] PostgreSQL not detected on port 5432. Starting with docker-compose...
    docker-compose up -d postgres
    echo [INFO] Waiting for PostgreSQL to start...
    timeout /t 5 /nobreak >nul
)

REM Setup API
echo [INFO] Setting up API...
cd apps/api
if not exist node_modules (
    pnpm install
)
pnpm prisma generate
pnpm prisma migrate deploy
cd ..\..

REM Setup Security Engine
echo [INFO] Setting up Security Engine...
cd apps/security-engine
uv sync --frozen
cd ..\..

REM Setup ML Service
echo [INFO] Setting up ML Service...
cd apps/ml-service
uv sync --frozen
cd ..\..

REM Start services
echo [INFO] Starting services...

REM Start ML Service
echo [INFO] Starting ML Service on port 8001...
cd apps/ml-service
start "ML Service" cmd /k "uv run uvicorn ml_service.main:app --host 0.0.0.0 --port 8001 --reload"
cd ..\..

REM Wait for ML service to be ready
timeout /t 3 /nobreak >nul

REM Start Security Engine
echo [INFO] Starting Security Engine on port 8000...
cd apps/security-engine
set ML_SERVICE_URL=http://127.0.0.1:8001
start "Security Engine" cmd /k "uv run uvicorn security_engine.main:app --host 0.0.0.0 --port 8000 --reload"
cd ..\..

REM Wait for Security Engine to be ready
timeout /t 3 /nobreak >nul

REM Start API
echo [INFO] Starting API on port 3000...
cd apps/api
set DATABASE_URL=postgresql://vulnguardian:vulnguardian_dev@localhost:5432/vulnguardian
set SECURITY_ENGINE_URL=http://127.0.0.1:8000
set JWT_SECRET=dev-secret-change-in-production
start "API" cmd /k "pnpm run start:dev"
cd ..\..

echo.
echo ✅ All services started in separate windows!
echo.
echo Service URLs:
echo   - API:            http://localhost:3000
echo   - Security Engine: http://localhost:8000
echo   - ML Service:     http://localhost:8001
echo   - PostgreSQL:     localhost:5432
echo.
echo Close the service windows to stop them.
pause