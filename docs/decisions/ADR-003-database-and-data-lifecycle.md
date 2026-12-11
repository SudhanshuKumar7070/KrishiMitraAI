# ADR-003: MongoDB Data Model, Immutable Boundary Versioning & Observation Lifecycle

## Status
Accepted

## Context
Farm boundaries evolve over time as farmers refine plots, while environmental observations and baseline/advisor reports must remain historically accurate for the exact geometry active when they were collected.

## Decision
1. Use **MongoDB** with `2dsphere` indexes for `$geoIntersects` farm discovery and multi-document ACID **transactions** for boundary confirmation.
2. Keep `farm_boundaries` **immutable** once confirmed (`draft -> confirmed -> superseded`).
3. Keep `farm_observations` **append-only**, storing both `observedAt` and `ingestedAt`, linked to the exact `boundaryId`.
4. Store large raster files in **S3-compatible object storage**, keeping only metadata and object keys in MongoDB.

## Alternatives Considered
1. **In-Place Boundary Updates**: Corrupts historical provenance of past satellite observations and baseline reports.
2. **Embedding Observations in Farm Documents**: Violates MongoDB 16MB document limit and degrades write/query performance.

## Trade-offs
- **Pros**: Full audit trail, safe concurrent boundary updates, fast point-in-polygon discovery.
- **Cons**: Requires MongoDB to run as a Replica Set (e.g., MongoDB Atlas or local `rs.initiate()`) to support transactions.

## Consequences
- Draft boundaries never trigger information gathering.
- Changing a boundary creates a new `FarmBoundary` version without altering existing `farm_observations`.
