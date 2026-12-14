'use client';

import React, { useEffect, useState } from 'react';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  Activity,
  Edit3,
  History,
  Layers,
  Loader2,
  MapPin,
  Play,
  Sparkles,
  X,
} from 'lucide-react';
import { farmsService } from '@/services/farms.service';
import { baselinesService } from '@/services/baselines.service';
import { formatArea, formatDate, formatPerimeter } from '@/lib/geometry';
import { StatusBadge } from '@/components/StatusBadge';
import { EmptyState } from '@/components/EmptyState';
import { ErrorBanner, LoadingState } from '@/components/FeedbackStates';
import { PageHeader } from '@/components/PageHeader';
import { PageBreadcrumb } from '@/components/ui/breadcrumb';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { FarmAdvisorsPanel } from '@/features/farms/FarmAdvisorsPanel';
import { FarmAdvisorChat } from '@/features/farms/FarmAdvisorChat';
import type { FarmDetails } from '@/types/farm';

const ReadOnlyBoundaryMap = dynamic(
  () => import('@/features/mapping/ReadOnlyBoundaryMap'),
  {
    ssr: false,
    loading: () => (
      <div className="flex h-72 items-center justify-center rounded-xl bg-surface-subtle text-sm text-ink-secondary">
        Loading boundary map...
      </div>
    ),
  }
);

type FarmDetailsTab =
  | 'overview'
  | 'intelligence'
  | 'advisors'
  | 'crops'
  | 'environmental'
  | 'boundaries';

interface FarmDetailsViewProps {
  farmId: string;
}

export function FarmDetailsView({ farmId }: FarmDetailsViewProps) {
  const router = useRouter();
  const [farm, setFarm] = useState<FarmDetails | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [startingBaseline, setStartingBaseline] = useState(false);
  const [baselineError, setBaselineError] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<FarmDetailsTab>('overview');
  const [advisorChatOpen, setAdvisorChatOpen] = useState(false);

  const loadFarm = async () => {
    try {
      setLoading(true);
      setError(null);
      const data = await farmsService.getFarmById(farmId);
      setFarm(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load farm details.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadFarm();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [farmId]);

  const handleRunBaseline = async () => {
    try {
      setStartingBaseline(true);
      setBaselineError(null);
      const job = await baselinesService.createBaselineJob(farmId);
      router.push(`/farms/${farmId}/baseline/${job._id}`);
    } catch (err) {
      setBaselineError(
        err instanceof Error ? err.message : 'Failed to start baseline collection.'
      );
      setStartingBaseline(false);
    }
  };

  if (loading) {
    return <LoadingState message="Loading farm details..." />;
  }

  if (error || !farm) {
    return <ErrorBanner message={error || 'Farm not found.'} onRetry={loadFarm} />;
  }

  const currentBoundary = farm.currentBoundary;
  const currentArea = currentBoundary ? formatArea(currentBoundary.areaSqMeters) : null;
  const latestBaseline = farm.baselines[0] || null;
  const isPanelTab =
    activeTab === 'intelligence' || activeTab === 'advisors' || activeTab === 'crops';

  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <PageBreadcrumb
        items={[
          { label: 'My Farms', href: '/farms' },
          { label: farm.name },
        ]}
      />

      {/* Farm Overview Header */}
      <PageHeader
        title={farm.name}
        description={
          farm.description ||
          `Updated ${formatDate(farm.updatedAt)}${
            currentArea ? ` · ${currentArea.hectares} (${currentArea.acres})` : ''
          }`
        }
        badge={
          <div className="flex flex-wrap items-center gap-2">
            <StatusBadge status={farm.status} />
            {currentArea && (
              <span className="rounded-full bg-brand-tint px-3 py-0.5 text-xs font-semibold text-brand-primary tabular-nums">
                {currentArea.hectares} / {currentArea.acres}
              </span>
            )}
          </div>
        }
        actions={
          <>
            <Button asChild variant="outline" size="sm">
              <Link href={`/farms/${farmId}/map`}>
                <Edit3 className="h-4 w-4" />
                <span>{currentBoundary ? 'Edit Boundary' : 'Map Boundary'}</span>
              </Link>
            </Button>
            <Button
              type="button"
              size="sm"
              onClick={handleRunBaseline}
              disabled={!currentBoundary || startingBaseline}
            >
              {startingBaseline ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Play className="h-4 w-4" />
              )}
              <span>{startingBaseline ? 'Starting...' : 'Run Baseline'}</span>
            </Button>
            <Button
              type="button"
              size="sm"
              variant={advisorChatOpen ? 'secondary' : 'default'}
              onClick={() => setAdvisorChatOpen((prev) => !prev)}
              aria-expanded={advisorChatOpen}
              className="rounded-xl gap-1.5 transition-all duration-200"
            >
              {advisorChatOpen ? (
                <X className="h-4 w-4" />
              ) : (
                <Sparkles className="h-4 w-4" />
              )}
              <span>{advisorChatOpen ? 'Close AI' : 'Farm AI'}</span>
            </Button>
          </>
        }
      />

      {baselineError && <ErrorBanner message={baselineError} />}

      {/* Horizontal Navigable Tabs (scrollable on mobile) */}
      <div className="overflow-x-auto pb-1">
        <Tabs value={activeTab} onValueChange={(v) => setActiveTab(v as FarmDetailsTab)}>
          <TabsList className="w-max sm:w-auto">
            <TabsTrigger value="overview">Overview</TabsTrigger>
            <TabsTrigger value="intelligence">Farm Intelligence</TabsTrigger>
            <TabsTrigger value="advisors">Permaculture Advisors</TabsTrigger>
            <TabsTrigger value="crops">Crop History</TabsTrigger>
            <TabsTrigger value="environmental">Environmental Data</TabsTrigger>
            <TabsTrigger value="boundaries">Boundary History</TabsTrigger>
          </TabsList>
        </Tabs>
      </div>

      {/* TAB 1: OVERVIEW */}
      {activeTab === 'overview' && (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          <Card className="lg:col-span-7">
            <CardHeader className="flex flex-row items-center justify-between space-y-0 border-b border-border-warm pb-4">
              <div className="flex items-center gap-2">
                <MapPin className="h-4 w-4 text-brand-primary" />
                <CardTitle>Confirmed Farm Boundary</CardTitle>
              </div>
              {currentBoundary && (
                <StatusBadge
                  status={currentBoundary.status}
                  label={`v${currentBoundary.version} (${currentBoundary.status})`}
                />
              )}
            </CardHeader>
            <CardContent className="p-5">
              {currentBoundary ? (
                <div className="space-y-4">
                  <ReadOnlyBoundaryMap geometry={currentBoundary.geometry} heightClass="h-72" />
                  <div className="grid grid-cols-3 gap-4 rounded-xl border border-border-warm bg-surface-canvas p-4 text-xs">
                    <div>
                      <p className="text-ink-muted">Area</p>
                      <p className="mt-0.5 font-semibold text-ink-primary tabular-nums">
                        {currentArea?.hectares}
                      </p>
                    </div>
                    <div>
                      <p className="text-ink-muted">Perimeter</p>
                      <p className="mt-0.5 font-semibold text-ink-primary tabular-nums">
                        {formatPerimeter(currentBoundary.perimeterMeters)}
                      </p>
                    </div>
                    <div>
                      <p className="text-ink-muted">Confirmed On</p>
                      <p className="mt-0.5 font-semibold text-ink-primary">
                        {formatDate(currentBoundary.confirmedAt)}
                      </p>
                    </div>
                  </div>
                </div>
              ) : (
                <EmptyState
                  icon={<MapPin className="h-6 w-6" />}
                  title="No confirmed boundary yet"
                  description="Draw and confirm your farm boundary to unlock environmental intelligence and permaculture advisors."
                  actionLabel="Map Farm Boundary"
                  actionHref={`/farms/${farmId}/map`}
                />
              )}
            </CardContent>
          </Card>

          <div className="lg:col-span-5 space-y-6">
            <Card>
              <CardHeader className="border-b border-border-warm pb-4">
                <CardTitle>Farm Summary & Quick Actions</CardTitle>
              </CardHeader>
              <CardContent className="p-5 space-y-4 text-sm">
                <p className="text-ink-secondary leading-relaxed">
                  {farm.description || 'No notes recorded for this farm yet.'}
                </p>
                <div className="grid grid-cols-2 gap-3 rounded-xl border border-border-warm bg-surface-canvas p-3.5 text-xs">
                  <div>
                    <p className="text-ink-muted">Latest Baseline</p>
                    <p className="mt-1 font-semibold text-ink-primary capitalize">
                      {latestBaseline ? latestBaseline.status : 'Not started'}
                    </p>
                  </div>
                  <div>
                    <p className="text-ink-muted">Provider Observations</p>
                    <p className="mt-1 font-semibold text-ink-primary tabular-nums">
                      {farm.observations.length} recorded
                    </p>
                  </div>
                </div>
                {currentBoundary && (
                  <div className="flex flex-col gap-2 sm:flex-row">
                    <Button
                      type="button"
                      size="sm"
                      className="flex-1"
                      onClick={() => setActiveTab('intelligence')}
                    >
                      Open Farm Intelligence
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      className="flex-1"
                      onClick={() => setActiveTab('advisors')}
                    >
                      Ask Advisors
                    </Button>
                  </div>
                )}
              </CardContent>
            </Card>
          </div>
        </div>
      )}

      {/* TABS 2, 3, 4: FARM INTELLIGENCE, PERMACULTURE ADVISORS, CROP HISTORY (kept mounted for polling continuity) */}
      {currentBoundary ? (
        <div className={isPanelTab ? 'block' : 'hidden'}>
          <FarmAdvisorsPanel
            farmId={farmId}
            hasConfirmedBoundary={Boolean(currentBoundary)}
            section={
              activeTab === 'intelligence'
                ? 'intelligence'
                : activeTab === 'crops'
                ? 'crops'
                : 'advisors'
            }
          />
        </div>
      ) : (
        isPanelTab && (
          <EmptyState
            icon={<MapPin className="h-6 w-6" />}
            title="Confirm a farm boundary first"
            description="Environmental intelligence, crop cycles, and permaculture advisors require a confirmed farm boundary."
            actionLabel="Map Farm Boundary"
            actionHref={`/farms/${farmId}/map`}
          />
        )
      )}

      {/* TAB 5: ENVIRONMENTAL DATA */}
      {activeTab === 'environmental' && (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
          <Card>
            <CardHeader className="border-b border-border-warm pb-4">
              <div className="flex items-center gap-2">
                <Activity className="h-4 w-4 text-brand-primary" />
                <CardTitle>Baseline Collection Runs</CardTitle>
              </div>
            </CardHeader>
            <CardContent className="p-5">
              {farm.baselines.length === 0 ? (
                <p className="text-sm text-ink-muted">No baseline collection runs yet.</p>
              ) : (
                <div className="space-y-3">
                  {farm.baselines.map((job) => (
                    <div
                      key={job._id}
                      className="flex items-center justify-between rounded-xl border border-border-warm bg-surface-canvas px-4 py-3"
                    >
                      <div>
                        <p className="text-sm font-medium text-ink-primary">
                          Baseline v{job.version}
                        </p>
                        <p className="text-xs text-ink-muted">{formatDate(job.createdAt)}</p>
                      </div>
                      <div className="flex items-center gap-3">
                        <StatusBadge status={job.status} />
                        <Link
                          href={`/farms/${farmId}/baseline/${job._id}`}
                          className="text-xs font-medium text-brand-primary hover:underline"
                        >
                          Open
                        </Link>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="border-b border-border-warm pb-4">
              <div className="flex items-center gap-2">
                <Layers className="h-4 w-4 text-brand-primary" />
                <CardTitle>Provider Observations</CardTitle>
              </div>
            </CardHeader>
            <CardContent className="p-5">
              {farm.observations.length === 0 ? (
                <p className="text-sm text-ink-muted">
                  No environmental observations collected yet. Use Farm Intelligence to collect
                  satellite, weather, and elevation data.
                </p>
              ) : (
                <div className="space-y-2.5">
                  {farm.observations.map((obs) => (
                    <div
                      key={obs._id}
                      className="flex items-center justify-between rounded-xl border border-border-warm bg-surface-canvas px-4 py-3 text-xs"
                    >
                      <div>
                        <p className="font-semibold text-ink-primary">
                          {obs.source} — {obs.observationType}
                        </p>
                        <p className="text-ink-muted">Observed {formatDate(obs.observedAt)}</p>
                      </div>
                      <StatusBadge status="ready" label="Boundary linked" />
                    </div>
                  ))}
                </div>
              )}
            </CardContent>
          </Card>
        </div>
      )}

      {/* TAB 6: BOUNDARY HISTORY */}
      {activeTab === 'boundaries' && (
        <Card>
          <CardHeader className="border-b border-border-warm pb-4">
            <div className="flex items-center gap-2">
              <History className="h-4 w-4 text-brand-primary" />
              <CardTitle>Boundary Version History</CardTitle>
            </div>
          </CardHeader>
          <CardContent className="p-0">
            {farm.boundaries.length === 0 ? (
              <div className="p-6 text-sm text-ink-muted">No boundary versions saved yet.</div>
            ) : (
              <Table>
                <TableHeader>
                  <TableRow className="hover:bg-transparent">
                    <TableHead>Version</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead>Area</TableHead>
                    <TableHead>Created</TableHead>
                    <TableHead className="text-right">Action</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {farm.boundaries.map((b) => {
                    const bArea = formatArea(b.areaSqMeters);
                    return (
                      <TableRow key={b._id}>
                        <TableCell className="font-medium text-ink-primary">v{b.version}</TableCell>
                        <TableCell>
                          <StatusBadge status={b.status} />
                        </TableCell>
                        <TableCell className="text-ink-secondary tabular-nums">
                          {bArea.hectares} ({bArea.acres})
                        </TableCell>
                        <TableCell className="text-ink-secondary">{formatDate(b.createdAt)}</TableCell>
                        <TableCell className="text-right">
                          <Link
                            href={`/farms/${farmId}/review/${b._id}`}
                            className="text-xs font-medium text-brand-primary hover:underline"
                          >
                            View
                          </Link>
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            )}
          </CardContent>
        </Card>
      )}

      <FarmAdvisorChat
        farmId={farmId}
        open={advisorChatOpen}
        onOpenChange={setAdvisorChatOpen}
        hideTrigger
      />
    </div>
  );
}
