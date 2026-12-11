# ADR-005: Central Advisor Orchestrator & Deterministic/AI Separation

## Status
Accepted

## Context
Krishimitra AI provides four distinct advisory capabilities (Soil Health, Companion Planting, Crop Rotation, Soil Restoration) that share farm context and must remain reliable, reproducible, and auditable.

## Decision
1. Route all advisor requests through a **Central Advisor Orchestrator** in the Node.js backend.
2. Enforce **independent input/output contracts** per advisor; prohibit unrestricted agent-to-agent communication.
3. Require advisors to read from **Shared Farm Intelligence** (`farm_intelligence_snapshots`) rather than calling external data providers directly.
4. Separate **deterministic calculations** (computed in code) from **LLM interpretation** (e.g., Soil Health Advisor metrics are reproducible and stored separately from AI narrative).

## Alternatives Considered
1. **Multi-Agent Autonomous Graph (e.g., LangGraph)**: Non-deterministic control flow, harder to debug, and risks redundant provider/LLM calls.
2. **Monolithic Single Prompt**: Mixes unrelated agronomy concerns and makes partial updates/caching impossible.

## Trade-offs
- **Pros**: Predictable execution, strict schema validation, reproducible metrics, easy per-advisor testing.
- **Cons**: Cross-advisor dependencies (e.g., Companion Planting depending on Soil Health) must be explicitly wired in the orchestrator.

## Consequences
- Each advisor module is independently testable and versioned (`modelVersion`).
- Invalid LLM outputs are rejected by schema validation before persistence.
