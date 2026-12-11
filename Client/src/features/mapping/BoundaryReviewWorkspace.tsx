'use client';

import React, { useEffect, useState } from 'react';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ArrowLeft, CheckCircle2, Info, Loader2, ShieldCheck } from 'lucide-react';
import { farmsService } from '@/services/farms.service';
import { boundariesService } from '@/services/boundaries.service';
import { formatArea, formatPerimeter } from '@/lib/geometry';
import { StatusBadge } from '@/components/StatusBadge';
import { ErrorBanner, LoadingState } from '@/components/FeedbackStates';
import { PageBreadcrumb } from '@/components/ui/breadcrumb';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { CreateFarmStepper } from '@/features/farms/CreateFarmStepper';
import type { Farm, FarmBoundary } from '@/types/farm';

const ReadOnlyBoundaryMap = dynamic(() => import('./ReadOnlyBoundaryMap'), {
  ssr: false,
  loading: () => (
    <div className="flex h-80 items-center justify-center rounded-lg bg-surface-subtle text-sm text-ink-secondary">
      Loading boundary preview...
    </div>
  ),
});

interface BoundaryReviewWorkspaceProps {
  farmId: string;
  boundaryId: string;
}

export function BoundaryReviewWorkspace({
  farmId,
  boundaryId,
}: BoundaryReviewWorkspaceProps) {
  const router = useRouter();
  const [farm, setFarm] = useState<Farm | null>(null);
  const [boundary, setBoundary] = useState<FarmBoundary | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);

  useEffect(() => {
    let active = true;

    async function load() {
      try {
        setLoading(true);
        setError(null);
        const [farmData, boundaryData] = await Promise.all([
          farmsService.getFarmById(farmId),
          boundariesService.getBoundaryById(farmId, boundaryId),
        ]);
        if (!active) return;
        setFarm(farmData);
        setBoundary(boundaryData);
      } catch (err) {
        if (!active) return;
        setError(err instanceof Error ? err.message : 'Failed to load boundary review.');
      } finally {
        if (active) setLoading(false);
      }
    }

    load();
    return () => {
      active = false;
    };
  }, [farmId, boundaryId]);

  const handleConfirm = async () => {
    try {
      setConfirming(true);
      setError(null);
      await boundariesService.confirmBoundary(farmId, boundaryId);
      router.push(`/farms/${farmId}`);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Failed to confirm boundary. Please try again.'
      );
      setConfirming(false);
    }
  };

  if (loading) {
    return <LoadingState message="Loading boundary review..." />;
  }

  if (error && (!farm || !boundary)) {
    return <ErrorBanner message={error} />;
  }

  if (!farm || !boundary) {
    return <ErrorBanner message="Boundary record not found." />;
  }

  const area = formatArea(boundary.areaSqMeters);
  const ring = boundary.geometry.coordinates[0] || [];
  const pointCount = ring.length > 1 ? ring.length - 1 : ring.length;

  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <PageBreadcrumb
        items={[
          { label: 'My Farms', href: '/farms' },
          { label: farm.name, href: `/farms/${farmId}` },
          { label: 'Review & Confirm' },
        ]}
      />

      <CreateFarmStepper currentStep={3} />

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* Left: Read-Only Satellite Preview */}
        <div className="lg:col-span-7 rounded-lg border border-border-warm bg-surface-card p-4">
          <div className="mb-3 flex items-center justify-between">
            <h2 className="font-heading text-sm font-semibold text-ink-primary">
              Boundary Preview
            </h2>
            <span className="rounded-md bg-surface-subtle px-2 py-1 text-xs font-medium text-ink-secondary">
              Read-Only Preview
            </span>
          </div>
          <ReadOnlyBoundaryMap geometry={boundary.geometry} heightClass="h-96" />
        </div>

        {/* Right: Authoritative Summary & Confirmation */}
        <div className="lg:col-span-5 rounded-lg border border-border-warm bg-surface-card p-6 flex flex-col justify-between space-y-6">
          <div className="space-y-5">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h1 className="font-heading text-xl font-bold text-ink-primary">
                  Review & Confirm Boundary
                </h1>
                <p className="mt-1 text-sm text-ink-secondary">{farm.name}</p>
              </div>
              <StatusBadge
                status={boundary.status}
                label={`Version ${boundary.version} (${boundary.status})`}
              />
            </div>

            <div className="grid grid-cols-2 gap-4 rounded-lg border border-border-warm bg-surface-canvas p-4">
              <div>
                <p className="text-xs text-ink-secondary">Calculated Area</p>
                <p className="mt-0.5 font-heading text-lg font-bold text-ink-primary">
                  {area.hectares}
                </p>
                <p className="text-xs text-ink-muted">{area.acres}</p>
              </div>
              <div>
                <p className="text-xs text-ink-secondary">Perimeter</p>
                <p className="mt-0.5 font-heading text-lg font-bold text-ink-primary">
                  {formatPerimeter(boundary.perimeterMeters)}
                </p>
                <p className="text-xs text-ink-muted">{pointCount} boundary points</p>
              </div>
            </div>

            <div className="rounded-lg border border-emerald-200 bg-brand-tint/70 p-4 text-xs text-ink-secondary flex gap-3">
              <Info className="h-4 w-4 text-brand-primary shrink-0 mt-0.5" />
              <div className="space-y-1">
                <p className="font-semibold text-ink-primary">
                  Immutable Boundary Versioning
                </p>
                <p>
                  Confirming this boundary creates an immutable confirmed boundary version (v
                  {boundary.version}) and marks any previous confirmed boundary as superseded.
                  Historical observations remain linked to their original boundary version.
                </p>
              </div>
            </div>

            {error && <ErrorBanner message={error} />}
          </div>

          <div className="flex flex-col-reverse sm:flex-row gap-3 pt-2 border-t border-border-warm">
            <Link
              href={`/farms/${farmId}/map`}
              className="flex-1 inline-flex items-center justify-center gap-2 rounded-lg border border-border-warm bg-white px-4 py-2.5 text-sm font-medium text-ink-primary hover:bg-surface-subtle"
            >
              <ArrowLeft className="h-4 w-4" />
              <span>Back to Edit</span>
            </Link>

            {boundary.status === 'draft' ? (
              <button
                type="button"
                onClick={handleConfirm}
                disabled={confirming}
                className="flex-1 inline-flex items-center justify-center gap-2 rounded-lg bg-brand-primary px-4 py-2.5 text-sm font-semibold text-white hover:bg-brand-primary-hover disabled:opacity-60"
              >
                {confirming ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <ShieldCheck className="h-4 w-4" />
                )}
                <span>{confirming ? 'Confirming...' : 'Confirm Boundary'}</span>
              </button>
            ) : (
              <Link
                href={`/farms/${farmId}`}
                className="flex-1 inline-flex items-center justify-center gap-2 rounded-lg bg-brand-primary px-4 py-2.5 text-sm font-semibold text-white hover:bg-brand-primary-hover"
              >
                <CheckCircle2 className="h-4 w-4" />
                <span>Go to Farm Details</span>
              </Link>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

