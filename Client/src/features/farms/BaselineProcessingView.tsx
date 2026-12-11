'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import {
  AlertTriangle,
  ArrowLeft,
  CloudSun,
  Mountain,
  RefreshCw,
  Satellite,
} from 'lucide-react';
import { farmsService } from '@/services/farms.service';
import { baselinesService } from '@/services/baselines.service';
import { StatusBadge } from '@/components/StatusBadge';
import { ErrorBanner, LoadingState } from '@/components/FeedbackStates';
import type { Farm, FarmBaseline, ProviderStatus } from '@/types/farm';

interface BaselineProcessingViewProps {
  farmId: string;
  jobId: string;
}

export function BaselineProcessingView({ farmId, jobId }: BaselineProcessingViewProps) {
  const [farm, setFarm] = useState<Farm | null>(null);
  const [job, setJob] = useState<FarmBaseline | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const fetchStatus = async (isRefresh = false) => {
    try {
      if (isRefresh) setRefreshing(true);
      else setLoading(true);
      setError(null);

      const [farmData, jobData] = await Promise.all([
        farmsService.getFarmById(farmId),
        baselinesService.getBaselineJob(farmId, jobId),
      ]);
      setFarm(farmData);
      setJob(jobData);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load baseline job status.');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  };

  useEffect(() => {
    fetchStatus();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [farmId, jobId]);

  if (loading) {
    return <LoadingState message="Loading baseline processing status..." />;
  }

  if (error && (!farm || !job)) {
    return <ErrorBanner message={error} onRetry={() => fetchStatus()} />;
  }

  if (!farm || !job) {
    return <ErrorBanner message="Baseline job not found." />;
  }

  const providers: Array<{ key: string; icon: React.ElementType; data: ProviderStatus }> = [
    {
      key: 'sentinel2',
      icon: Satellite,
      data: job.providers?.sentinel2 || {
        name: 'Sentinel-2',
        capability: 'Optical & Vegetation Imagery',
        status: 'unavailable',
        message: 'Provider status unavailable.',
      },
    },
    {
      key: 'agroMonitoring',
      icon: CloudSun,
      data: job.providers?.agroMonitoring || {
        name: 'AgroMonitoring',
        capability: 'Weather & Soil Moisture',
        status: 'unavailable',
        message: 'Provider status unavailable.',
      },
    },
    {
      key: 'copernicusDem',
      icon: Mountain,
      data: job.providers?.copernicusDem || {
        name: 'Copernicus DEM',
        capability: 'Elevation & Slope',
        status: 'unavailable',
        message: 'Provider status unavailable.',
      },
    },
  ];

  const completedCount = providers.filter((p) => p.data.status === 'completed').length;
  const progressPercent = Math.round((completedCount / providers.length) * 100);
  const boundaryInfo =
    typeof job.boundaryId === 'object' && job.boundaryId !== null ? job.boundaryId : null;

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      {/* Breadcrumb */}
      <nav className="flex items-center gap-2 text-xs text-ink-secondary">
        <Link href="/farms" className="hover:text-ink-primary">
          My Farms
        </Link>
        <span>/</span>
        <Link href={`/farms/${farmId}`} className="hover:text-ink-primary">
          {farm.name}
        </Link>
        <span>/</span>
        <span className="font-medium text-ink-primary">Baseline Processing</span>
      </nav>

      <div className="rounded-lg border border-border-warm bg-surface-card p-6 space-y-6">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div>
            <h1 className="font-heading text-xl font-bold text-ink-primary">
              Baseline Collection & Processing
            </h1>
            <p className="mt-1 text-sm text-ink-secondary">
              {farm.name}
              {boundaryInfo?.version ? ` • Boundary v${boundaryInfo.version}` : ''}
            </p>
          </div>
          <StatusBadge status={job.status} />
        </div>

        {/* Progress Bar */}
        <div className="space-y-2">
          <div className="flex items-center justify-between text-xs">
            <span className="font-medium text-ink-secondary">Collection Progress</span>
            <span className="font-semibold text-ink-primary">
              {progressPercent}% ({completedCount} of {providers.length} providers ready)
            </span>
          </div>
          <div className="h-2 w-full overflow-hidden rounded-full bg-surface-muted">
            <div
              className="h-full rounded-full bg-brand-primary transition-all"
              style={{ width: `${progressPercent}%` }}
            />
          </div>
        </div>

        {/* Honest Partial / Unavailable Notice */}
        {(job.status === 'unavailable' ||
          job.status === 'partial' ||
          job.status === 'failed' ||
          job.limitations?.length > 0) && (
          <div className="rounded-lg border border-amber-200 bg-amber-50 p-4 text-xs text-amber-900 flex gap-3">
            <AlertTriangle className="h-4 w-4 text-amber-700 shrink-0 mt-0.5" />
            <div className="space-y-1">
              <p className="font-semibold">External Provider Integration Pending</p>
              {job.limitations?.map((lim, idx) => (
                <p key={idx}>{lim}</p>
              ))}
            </div>
          </div>
        )}

        {/* Provider Rows */}
        <div className="space-y-3">
          {providers.map(({ key, icon: Icon, data }) => (
            <div
              key={key}
              className="flex flex-col gap-2 rounded-lg border border-border-warm bg-surface-canvas p-4 sm:flex-row sm:items-center sm:justify-between"
            >
              <div className="flex items-start gap-3">
                <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-white border border-border-warm text-brand-primary">
                  <Icon className="h-4 w-4" />
                </div>
                <div>
                  <p className="font-heading text-sm font-semibold text-ink-primary">
                    {data.name}
                  </p>
                  <p className="text-xs text-ink-secondary">{data.capability}</p>
                  <p className="mt-1 text-xs text-ink-muted">{data.message}</p>
                </div>
              </div>
              <div className="sm:shrink-0">
                <StatusBadge status={data.status} />
              </div>
            </div>
          ))}
        </div>

        {error && <ErrorBanner message={error} />}

        {/* Actions */}
        <div className="flex flex-col-reverse sm:flex-row sm:justify-between gap-3 pt-4 border-t border-border-warm">
          <Link
            href={`/farms/${farmId}`}
            className="inline-flex items-center justify-center gap-2 rounded-lg border border-border-warm bg-white px-4 py-2.5 text-sm font-medium text-ink-primary hover:bg-surface-subtle"
          >
            <ArrowLeft className="h-4 w-4" />
            <span>Back to Farm Details</span>
          </Link>

          <button
            type="button"
            onClick={() => fetchStatus(true)}
            disabled={refreshing}
            className="inline-flex items-center justify-center gap-2 rounded-lg bg-brand-primary px-4 py-2.5 text-sm font-semibold text-white hover:bg-brand-primary-hover disabled:opacity-60"
          >
            <RefreshCw className={`h-4 w-4 ${refreshing ? 'animate-spin' : ''}`} />
            <span>{refreshing ? 'Refreshing...' : 'Refresh Status'}</span>
          </button>
        </div>
      </div>
    </div>
  );
}

