# VulnGuardian - Environment Configuration for AI Feedback

## AI Model Configuration (LangChain)

The AI Feedback module now uses LangChain for multi-model support. You can switch between different AI providers by just changing environment variables:

### Required Environment Variables

```bash
# Choose your AI provider: openai | anthropic | gemini
LLM_PROVIDER=anthropic

# API key for your chosen provider (only one needed based on provider)
ANTHROPIC_API_KEY=your-anthropic-key
OPENAI_API_KEY=your-openai-key
GEMINI_API_KEY=your-gemini-key

# Optional: Override default model for your provider
LLM_MODEL=claude-3-5-sonnet-20241022  # anthropic default
# LLM_MODEL=gpt-4o                     # openai default
# LLM_MODEL=gemini-1.5-pro             # gemini default

# Optional: Tuning parameters
LLM_TEMPERATURE=0.3
LLM_MAX_TOKENS=2000
AI_FEEDBACK_PROMPT_VERSION=1.0.0
AI_FEEDBACK_RATE_LIMIT_MS=1000
```

### Provider-Specific Defaults

| Provider | Default Model | API Key Env Var |
|----------|--------------|-----------------|
| anthropic | claude-3-5-sonnet-20241022 | ANTHROPIC_API_KEY |
| openai | gpt-4o | OPENAI_API_KEY |
| gemini | gemini-1.5-pro | GEMINI_API_KEY |

### Example: Switch to OpenAI

```bash
LLM_PROVIDER=openai
OPENAI_API_KEY=sk-your-openai-key
LLM_MODEL=gpt-4o
```

### Example: Switch to Google Gemini

```bash
LLM_PROVIDER=gemini
GEMINI_API_KEY=your-gemini-key
LLM_MODEL=gemini-1.5-pro
```

## Other Required Environment Variables

```bash
# Database
DATABASE_URL=postgresql://user:pass@localhost:5432/vulnguardian

# JWT
JWT_SECRET=your-jwt-secret
JWT_EXPIRATION=1h
JWT_REFRESH_SECRET=your-refresh-secret
JWT_REFRESH_EXPIRATION=7d

# Security Engine
SECURITY_ENGINE_URL=http://localhost:8001

# ML Service
ML_SERVICE_URL=http://localhost:8002

# Storage
STORAGE_BASE_PATH=./storage
```

## Running the Application

```bash
# Terminal 1: Security Engine
cd apps/security-engine && python -m uvicorn security_engine.main:app --host 0.0.0.0 --port 8001

# Terminal 2: ML Service
cd apps/ml-service && python -m uvicorn ml_service.main:app --host 0.0.0.0 --port 8002

# Terminal 3: API
cd apps/api && npm run start:dev

# Terminal 4: Frontend
cd apps/web && npm run dev
```

## Testing the AI Feedback

Once you set the API key, the AI feedback will work automatically:

1. Create a project
2. Upload source code
3. Run a scan
4. Call GET `/projects/:projectId/findings/:findingId/ai-feedback` to generate feedback
5. The feedback will be cached and reused for the same model/prompt version

The system supports:
- Anthropic (Claude 3.5 Sonnet, Opus, Haiku)
- OpenAI (GPT-4o, GPT-4, GPT-3.5)
- Google Gemini (1.5 Pro, 1.5 Flash)
