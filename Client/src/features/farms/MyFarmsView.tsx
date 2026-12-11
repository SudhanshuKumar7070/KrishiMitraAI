'use client';

import React, { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { Edit3, Eye, MapPin, Plus, Search } from 'lucide-react';
import { farmsService } from '@/services/farms.service';
import { formatArea, formatDate } from '@/lib/geometry';
import { StatusBadge } from '@/components/StatusBadge';
import { EmptyState } from '@/components/EmptyState';
import { ErrorBanner, LoadingState } from '@/components/FeedbackStates';
import { PageHeader } from '@/components/PageHeader';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Card, CardContent } from '@/components/ui/card';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import type { Farm } from '@/types/farm';

export function MyFarmsView() {
  const [farms, setFarms] = useState<Farm[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'active' | 'draft'>('all');

  const loadFarms = async () => {
    try {
      setLoading(true);
      setError(null);
      const data = await farmsService.listFarms();
      setFarms(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load farms.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadFarms();
  }, []);

  const filteredFarms = useMemo(() => {
    const query = search.trim().toLowerCase();
    return farms.filter((farm) => {
      const matchesSearch =
        !query ||
        farm.name.toLowerCase().includes(query) ||
        (farm.description || '').toLowerCase().includes(query);

      if (!matchesSearch) return false;
      if (statusFilter === 'all') return true;
      return farm.status === statusFilter;
    });
  }, [farms, search, statusFilter]);

  if (loading) {
    return <LoadingState message="Loading your farms..." />;
  }

  if (error) {
    return <ErrorBanner message={error} onRetry={loadFarms} />;
  }

  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <PageHeader
        title="My Farms"
        description="Search, manage boundaries, and review farm intelligence across all your plots."
        actions={
          <Button asChild>
            <Link href="/farms/new">
              <Plus className="h-4 w-4" />
              <span>Create New Farm</span>
            </Link>
          </Button>
        }
      />

      {farms.length > 0 && (
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="relative flex-1 max-w-md">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-muted" />
            <Input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search farms by name or notes..."
              aria-label="Search farms"
              className="pl-9"
            />
          </div>

          <div className="flex items-center gap-1.5" role="group" aria-label="Filter farms by status">
            {(['all', 'active', 'draft'] as const).map((status) => (
              <Button
                key={status}
                type="button"
                size="sm"
                variant={statusFilter === status ? 'default' : 'outline'}
                onClick={() => setStatusFilter(status)}
                className="capitalize"
              >
                {status}
              </Button>
            ))}
          </div>
        </div>
      )}

      {farms.length === 0 ? (
        <EmptyState
          icon={<MapPin className="h-6 w-6" />}
          title="No farms added yet"
          description="Create your first farm to mark its boundary on the satellite map and start collecting environmental intelligence."
          actionLabel="Create New Farm"
          actionHref="/farms/new"
        />
      ) : filteredFarms.length === 0 ? (
        <EmptyState
          icon={<Search className="h-5 w-5" />}
          title="No matching farms"
          description="Try clearing your search text or switching the status filter."
          actionLabel="Reset Filters"
          onAction={() => {
            setSearch('');
            setStatusFilter('all');
          }}
        />
      ) : (
        <>
          {/* Desktop / Tablet Table */}
          <Card className="hidden md:block overflow-hidden">
            <Table>
              <TableHeader>
                <TableRow className="hover:bg-transparent">
                  <TableHead>Farm Name</TableHead>
                  <TableHead>Area</TableHead>
                  <TableHead>Boundary Status</TableHead>
                  <TableHead>Latest Analysis</TableHead>
                  <TableHead>Updated</TableHead>
                  <TableHead className="text-right">Actions</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {filteredFarms.map((farm) => {
                  const area = farm.currentBoundary
                    ? formatArea(farm.currentBoundary.areaSqMeters)
                    : null;
                  return (
                    <TableRow key={farm._id}>
                      <TableCell>
                        <Link
                          href={`/farms/${farm._id}`}
                          className="font-heading text-sm font-semibold text-ink-primary hover:text-brand-primary"
                        >
                          {farm.name}
                        </Link>
                        {farm.description && (
                          <p className="mt-0.5 line-clamp-1 max-w-xs text-xs text-ink-muted">
                            {farm.description}
                          </p>
                        )}
                      </TableCell>
                      <TableCell className="tabular-nums">
                        {area ? (
                          <div>
                            <p className="text-sm font-medium text-ink-primary">{area.hectares}</p>
                            <p className="text-xs text-ink-muted">{area.acres}</p>
                          </div>
                        ) : (
                          <span className="text-xs text-ink-muted">Not mapped</span>
                        )}
                      </TableCell>
                      <TableCell>
                        <StatusBadge
                          status={farm.currentBoundary ? farm.currentBoundary.status : farm.status}
                        />
                      </TableCell>
                      <TableCell>
                        {farm.latestBaseline ? (
                          <StatusBadge status={farm.latestBaseline.status} />
                        ) : (
                          <span className="text-xs text-ink-muted">Not started</span>
                        )}
                      </TableCell>
                      <TableCell className="text-xs text-ink-secondary">
                        {formatDate(farm.updatedAt)}
                      </TableCell>
                      <TableCell className="text-right">
                        <div className="inline-flex items-center justify-end gap-2">
                          <Button asChild variant="outline" size="sm">
                            <Link href={`/farms/${farm._id}`}>
                              <Eye className="h-3.5 w-3.5" />
                              <span>View</span>
                            </Link>
                          </Button>
                          <Button asChild variant="ghost" size="sm">
                            <Link href={`/farms/${farm._id}/map`}>
                              <Edit3 className="h-3.5 w-3.5" />
                              <span>Edit Boundary</span>
                            </Link>
                          </Button>
                        </div>
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </Card>

          {/* Mobile Card List */}
          <div className="grid grid-cols-1 gap-4 md:hidden">
            {filteredFarms.map((farm) => {
              const area = farm.currentBoundary
                ? formatArea(farm.currentBoundary.areaSqMeters)
                : null;
              return (
                <Card key={farm._id}>
                  <CardContent className="p-4 space-y-3">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <Link
                          href={`/farms/${farm._id}`}
                          className="font-heading text-base font-semibold text-ink-primary"
                        >
                          {farm.name}
                        </Link>
                        {farm.description && (
                          <p className="mt-0.5 line-clamp-2 text-xs text-ink-secondary">
                            {farm.description}
                          </p>
                        )}
                      </div>
                      <StatusBadge
                        status={farm.currentBoundary ? farm.currentBoundary.status : farm.status}
                      />
                    </div>

                    <div className="grid grid-cols-2 gap-2 rounded-xl bg-surface-canvas p-3 text-xs">
                      <div>
                        <p className="text-ink-muted">Area</p>
                        <p className="font-medium text-ink-primary tabular-nums">
                          {area ? `${area.hectares}` : 'Not mapped'}
                        </p>
                      </div>
                      <div>
                        <p className="text-ink-muted">Latest Analysis</p>
                        <p className="font-medium text-ink-primary capitalize">
                          {farm.latestBaseline?.status || 'Not started'}
                        </p>
                      </div>
                    </div>

                    <div className="flex flex-col gap-2 sm:flex-row">
                      <Button asChild size="sm" className="flex-1">
                        <Link href={`/farms/${farm._id}`}>View Details</Link>
                      </Button>
                      <Button asChild variant="outline" size="sm" className="flex-1">
                        <Link href={`/farms/${farm._id}/map`}>Edit Boundary</Link>
                      </Button>
                    </div>
                  </CardContent>
                </Card>
              );
            })}
          </div>
        </>
      )}
    </div>
  );
}
