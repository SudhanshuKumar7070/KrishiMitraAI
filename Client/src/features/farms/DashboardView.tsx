'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import {
  Activity,
  ArrowRight,
  FileBarChart2,
  Map,
  MapPin,
  Plus,
  Sprout,
} from 'lucide-react';
import { farmsService } from '@/services/farms.service';
import { formatArea, formatDate } from '@/lib/geometry';
import { StatusBadge } from '@/components/StatusBadge';
import { EmptyState } from '@/components/EmptyState';
import { ErrorBanner, LoadingState } from '@/components/FeedbackStates';
import { PageHeader } from '@/components/PageHeader';
import { MetricCard } from '@/components/MetricCard';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import type { Farm } from '@/types/farm';

export function DashboardView() {
  const [farms, setFarms] = useState<Farm[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadDashboard = async () => {
    try {
      setLoading(true);
      setError(null);
      const data = await farmsService.listFarms();
      setFarms(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load dashboard data.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadDashboard();
  }, []);

  if (loading) {
    return <LoadingState message="Loading your farm overview..." />;
  }

  if (error) {
    return <ErrorBanner message={error} onRetry={loadDashboard} />;
  }

  const mappedFarms = farms.filter((f) => Boolean(f.currentBoundary));
  const totalAreaSqMeters = mappedFarms.reduce(
    (sum, f) => sum + (f.currentBoundary?.areaSqMeters || 0),
    0
  );
  const formattedTotalArea = formatArea(totalAreaSqMeters);
  const farmsWithBaselines = farms.filter((f) => Boolean(f.latestBaseline));

  const recentActivity = farms
    .slice(0, 5)
    .map((farm) => {
      if (farm.latestBaseline) {
        return {
          id: `${farm._id}-baseline`,
          farmId: farm._id,
          title: `${farm.name} — Baseline ${farm.latestBaseline.status}`,
          date: formatDate(farm.latestBaseline.generatedAt || farm.updatedAt),
        };
      }
      if (farm.currentBoundary) {
        return {
          id: `${farm._id}-boundary`,
          farmId: farm._id,
          title: `${farm.name} — Boundary v${farm.currentBoundary.version} mapped`,
          date: formatDate(farm.currentBoundary.confirmedAt || farm.updatedAt),
        };
      }
      return {
        id: `${farm._id}-created`,
        farmId: farm._id,
        title: `${farm.name} — Draft farm created`,
        date: formatDate(farm.updatedAt),
      };
    });

  return (
    <div className="mx-auto max-w-6xl space-y-8">
      <PageHeader
        title="Welcome back, Farmer"
        description="Overview of your mapped farm areas, environmental intelligence, and permaculture advisors."
        actions={
          <Button asChild>
            <Link href="/farms/new">
              <Plus className="h-4 w-4" />
              <span>Create New Farm</span>
            </Link>
          </Button>
        }
      />

      {/* Compact KPI Row */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <MetricCard
          label="Total Mapped Area"
          value={formattedTotalArea.hectares}
          sublabel={formattedTotalArea.acres}
          icon={<Map className="h-4 w-4" />}
        />
        <MetricCard
          label="Farms"
          value={farms.length}
          sublabel={`${mappedFarms.length} with confirmed boundaries`}
          icon={<MapPin className="h-4 w-4" />}
        />
        <MetricCard
          label="Latest Intelligence Reports"
          value={farmsWithBaselines.length}
          sublabel="Farms with baseline or intelligence data"
          icon={<FileBarChart2 className="h-4 w-4" />}
        />
      </div>

      {/* Main Content */}
      {farms.length === 0 ? (
        <EmptyState
          icon={<Sprout className="h-6 w-6" />}
          title="No farms mapped yet"
          description="Create your first farm, draw its boundary on the satellite map, and unlock soil and permaculture insights."
          actionLabel="Create Your First Farm"
          actionHref="/farms/new"
        />
      ) : (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
          {/* Recent Farms (2/3) */}
          <Card className="lg:col-span-2">
            <CardHeader className="flex flex-row items-center justify-between space-y-0 border-b border-border-warm pb-4">
              <CardTitle>Recent Farms</CardTitle>
              <Link
                href="/farms"
                className="inline-flex items-center gap-1 text-xs font-medium text-brand-primary hover:underline"
              >
                <span>View all</span>
                <ArrowRight className="h-3.5 w-3.5" />
              </Link>
            </CardHeader>
            <CardContent className="divide-y divide-border-warm p-0">
              {farms.slice(0, 5).map((farm) => {
                const area = farm.currentBoundary
                  ? formatArea(farm.currentBoundary.areaSqMeters)
                  : null;
                return (
                  <div
                    key={farm._id}
                    className="flex flex-col gap-3 px-6 py-4 transition-colors hover:bg-surface-canvas/60 sm:flex-row sm:items-center sm:justify-between"
                  >
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <Link
                          href={`/farms/${farm._id}`}
                          className="font-heading text-sm font-semibold text-ink-primary hover:text-brand-primary"
                        >
                          {farm.name}
                        </Link>
                        <StatusBadge status={farm.status} />
                      </div>
                      <p className="text-xs text-ink-secondary">
                        {area
                          ? `${area.hectares} (${area.acres})`
                          : 'Boundary not mapped yet'}
                        {' · '}Updated {formatDate(farm.updatedAt)}
                      </p>
                    </div>
                    <Button asChild variant="outline" size="sm" className="w-fit shrink-0">
                      <Link href={`/farms/${farm._id}`}>View Details</Link>
                    </Button>
                  </div>
                );
              })}
            </CardContent>
          </Card>

          {/* Recent Farm Activity (1/3) */}
          <Card>
            <CardHeader className="border-b border-border-warm pb-4">
              <div className="flex items-center gap-2">
                <Activity className="h-4 w-4 text-brand-primary" />
                <CardTitle>Recent Activity</CardTitle>
              </div>
            </CardHeader>
            <CardContent className="divide-y divide-border-warm p-0">
              {recentActivity.map((item) => (
                <Link
                  key={item.id}
                  href={`/farms/${item.farmId}`}
                  className="block px-6 py-3.5 transition-colors hover:bg-surface-canvas/60"
                >
                  <p className="text-sm font-medium text-ink-primary">{item.title}</p>
                  <p className="mt-0.5 text-xs text-ink-muted">{item.date}</p>
                </Link>
              ))}
            </CardContent>
          </Card>
        </div>
      )}
    </div>
  );
}
