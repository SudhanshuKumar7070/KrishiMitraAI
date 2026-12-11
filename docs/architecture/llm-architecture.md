# Krishimitra AI — Dedicated Agricultural LLM Architecture (OpenRouter)

## 1. Overview

Krishimitra AI integrates **OpenRouter** (`https://openrouter.ai/api/v1/chat/completions`, default model `openrouter/free`) across all four specialized agricultural advisors:

1. **Soil Health Advisor** (`soil_health`)
2. **Companion Planting Advisor** (`companion_planting`)
3. **Crop Rotation Advisor** (`crop_rotation`)
4. **Soil Restoration Advisor** (`soil_restoration`)

Unlike simple text-rewriting wrappers, the LLM evaluates validated Shared Farm Intelligence, farmer-reported crop context, and curated agronomic knowledge bases to produce structured, decision-making JSON outputs. Every LLM output is strictly validated by Zod schemas and domain-specific guardrails before persistence.

---

## 2. Multi-Provider LLM Gateway (`server/src/modules/llm/`)

- `providers/llmProvider.interface.js`: Common `LLMProvider.generate()` contract and `normalizeProviderResponse()` returning `{ content, requestedModel, actualModel, provider, finishReason, usage, metadata }`.
- `providers/openRouter.provider.js`: Single-attempt OpenRouter adapter (`POST /chat/completions`) with full `finish_reason`, `reasoning_tokens`, and empty/truncated response classification.
- `providers/gemini.provider.js`: Single-attempt Direct Google Gemini REST adapter (`POST /models/{model}:generateContent` with `x-goog-api-key` header), supporting `systemInstruction`, `generationConfig.responseMimeType`, `promptFeedback.blockReason`, `MAX_TOKENS`, and `SAFETY` detection.
- `gateway/retryPolicy.js` & `gateway/failoverPolicy.js`: Centralized retry/backoff/`Retry-After` and provider failover decision rules.
- `gateway/providerRegistry.js` & `gateway/llmGateway.js`: Executes the ordered provider chain (`LLM_PRIMARY_PROVIDER` → `LLM_FALLBACK_PROVIDERS`) under a single overall `LLM_TOTAL_DEADLINE_MS` budget (default `45000 ms`), running JSON parsing, Zod validation, and domain guardrails before returning.
- `llmConfig.js`: Validates provider names, rejects duplicate providers in the fallback chain, enforces positive integer token/timeout limits and non-negative retry counts, and resolves per-advisor model overrides for both OpenRouter and Gemini.
- `llmErrors.js`: Unified error hierarchy (`LlmRateLimitError`, `LlmQuotaExhaustedError`, `LlmUnavailableError`, `LlmTimeoutError`, `LlmMalformedOutputError`, `LlmValidationError`).
- `llmResponseParser.js`: Extracts JSON safely (including stripping accidental markdown code fences) and validates against each advisor's Zod schema.
- `llmClient.js`: Central `invokeAdvisorLlm(...)` entrypoint delegating to `LLMGateway` across all four advisors.
- `llmLogger.js`: Logs invocation metadata (`advisorType`, `provider`, `attempt`, `failoverOccurred`, `configuredModel`, `actualModel`, `finishReason`, `promptVersion`, `schemaVersion`, `requestDurationMs`, `usage`) without ever logging API keys, authorization headers, full prompts, farm context, or reasoning text.

### Configuration Modes
- **OpenRouter only**: Set `OPENROUTER_API_KEY=...`, `LLM_PRIMARY_PROVIDER=openrouter`, `LLM_FALLBACK_PROVIDERS=` (or omit `GEMINI_API_KEY`; missing optional fallback key does not block startup).
- **Gemini only**: Set `GEMINI_API_KEY=...`, `LLM_PRIMARY_PROVIDER=gemini`, `LLM_FALLBACK_PROVIDERS=`.
- **Both (Recommended MVP)**: Set both `OPENROUTER_API_KEY` and `GEMINI_API_KEY`, `LLM_PRIMARY_PROVIDER=openrouter`, `LLM_FALLBACK_PROVIDERS=gemini`.

---

## 3. Free-Tier Limitations, Response Inspection & Bounded Retry Policy

- OpenRouter `:free` / `openrouter/free` models are rate-limited and best-effort. Free-tier inference is suitable for MVP experimentation, **not** a production SLA guarantee.
- **Response & `finish_reason` Inspection**: `OpenRouterProvider._singleCall` inspects `choices[0].finish_reason`, `message.content`, `message.reasoning`, and `usage.completion_tokens_details.reasoning_tokens` before JSON parsing — classifying `LLM_MISSING_CHOICES`, `LLM_MISSING_MESSAGE`, `LLM_MISSING_CONTENT`, `LLM_EMPTY_CONTENT`, `LLM_REASONING_ONLY`, `LLM_TOKEN_TRUNCATED` (`finish_reason: "length"`), `LLM_CONTENT_FILTERED`, and `LLM_UNEXPECTED_TOOL_CALLS` with structured diagnostic metadata (never logging secrets).
- **Bounded Retry & Deadline**: Default `OPENROUTER_MAX_RETRIES=2` (3 total attempts) with jittered exponential backoff inside a single overall `OPENROUTER_TIMEOUT_MS` deadline. Retries transient network errors, timeouts, HTTP 5xx, and eligible empty/truncated provider responses only when sufficient deadline remains. HTTP 429 honors `Retry-After` only if within the remaining deadline; HTTP 400, 401, 402, 403, `content_filter`, `tool_calls`, and Zod/guardrail rejections are never retried.
- **Honest failure handling**: When OpenRouter is unavailable or returns invalid output, `AdvisorRun` is marked `FAILED`, previously `valid` recommendations are preserved, and no fabricated AI output is returned.

---

## 4. Dedicated Internal LLM Endpoints

All four endpoints are mounted under `/internal/llm/*` and protected by `requireInternalLlmAccess` (`x-internal-llm-key` header):

- `POST /internal/llm/soil-health`
- `POST /internal/llm/companion-planting`
- `POST /internal/llm/crop-rotation`
- `POST /internal/llm/soil-restoration`

These endpoints are strictly internal and must never be exposed directly to browser clients.

---

## 5. Per-Advisor Prompts, Schemas, Guardrails & Provenance

| Advisor | Prompt Version | Schema Version | Knowledge Base | Key Guardrails |
| :--- | :--- | :--- | :--- | :--- |
| Soil Health | `soil-health-prompt-v1.0` | `soil-health-schema-v1.0` | Snapshot-grounded | Rejects unsupported NPK, pH, organic carbon, fertility, or numerical score claims; requires valid snapshot `evidenceRefs`. |
| Companion Planting | `companion-planting-prompt-v1.0` | `companion-planting-schema-v1.0` | `companionPlanting.kb.json` | Rejects unknown companion crops, altered compatibility statuses, missing KB `sourceReferences`, or numerical confidence scores. |
| Crop Rotation | `crop-rotation-prompt-v1.0` | `crop-rotation-schema-v1.0` | `cropRotation.kb.json` | Excludes `not_recommended` crops; rejects unknown crops, altered compatibility statuses, mismatched crop families, or missing KB references. |
| Soil Restoration | `soil-restoration-prompt-v1.0` | `soil-restoration-schema-v1.0` | `soilRestoration.kb.json` | Rejects unknown practice IDs, altered applicability statuses, unsupported NPK/pH/SOC/score claims, or missing KB references. |

Every persisted recommendation records `modelVersion` (populated with the `actualModel` returned by OpenRouter), `knowledgeBaseVersion`, `promptVersion`, `schemaVersion`, and `dependencyHash`.
