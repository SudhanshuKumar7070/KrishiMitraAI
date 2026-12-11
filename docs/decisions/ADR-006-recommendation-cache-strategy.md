# ADR-006: Cache-First Recommendation Strategy

## Status
Accepted

## Context
Running AI advisor modules on every dashboard view or page reload is slow, expensive, and produces inconsistent answers when underlying farm data has not changed.

## Decision
Adopt a **cache-first policy** for `advisor_recommendations`:
1. Compute a `dependencyHash` from `boundaryId`, `snapshotVersion`, advisor-specific inputs (e.g., current crop, crop history, season), and `modelVersion`.
2. Return the latest stored `AdvisorRecommendation` if its `dependencyHash` matches and `forceRefresh` is not requested.
3. Enforce a concurrency lock via `advisor_runs` to prevent duplicate simultaneous executions.
4. Persist every new generation as a new version, preserving historical recommendations.

## Alternatives Considered
1. **Always Regenerate**: High LLM latency and cost, loses deterministic UX.
2. **Time-Based TTL Only**: Serves stale recommendations even after a boundary or crop change, or regenerates unnecessarily when nothing changed.

## Trade-offs
- **Pros**: Fast response times, cost control, full historical auditability, automatic invalidation when farm intelligence or farmer inputs change.
- **Cons**: Requires careful maintenance of `dependencyHash` inputs as new advisor parameters are added.

## Consequences
- Farmers always see whether a recommendation is current or stale relative to new farm intelligence.
- Explicit `forceRefresh` remains supported for on-demand regeneration.
