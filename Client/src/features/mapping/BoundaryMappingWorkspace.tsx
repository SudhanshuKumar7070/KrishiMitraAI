'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  ArrowLeft,
  CheckCircle2,
  Crosshair,
  Edit3,
  Info,
  Loader2,
  PenTool,
  Redo2,
  Search,
  Trash2,
  Undo2,
  XCircle,
} from 'lucide-react';
import { farmsService } from '@/services/farms.service';
import { boundariesService } from '@/services/boundaries.service';
import { searchLocations, type GeocodingResult } from '@/services/geocoding.service';
import { useGeolocation } from '@/hooks/useGeolocation';
import { appConfig } from '@/lib/config';
import { consumePendingGpsForFarm, isValidCoordinates } from '@/lib/gpsSession';
import { evaluatePolygonPreview, formatArea, formatPerimeter } from '@/lib/geometry';
import { StatusBadge } from '@/components/StatusBadge';
import { ErrorBanner, LoadingState } from '@/components/FeedbackStates';
import type { FarmDetails, GeoJsonPolygon } from '@/types/farm';
import type { MapInteractionMode } from './LeafletMapCanvas';

const LeafletMapCanvas = dynamic(() => import('./LeafletMapCanvas'), {
  ssr: false,
  loading: () => (
    <div className="flex h-full min-h-[460px] items-center justify-center bg-surface-subtle text-sm text-ink-secondary">
      Loading satellite map...
    </div>
  ),
});

interface BoundaryMappingWorkspaceProps {
  farmId: string;
}

export function BoundaryMappingWorkspace({ farmId }: BoundaryMappingWorkspaceProps) {
  const router = useRouter();
  const geo = useGeolocation();

  const [farm, setFarm] = useState<FarmDetails | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const [history, setHistory] = useState<(GeoJsonPolygon | null)[]>([null]);
  const [historyIndex, setHistoryIndex] = useState(0);
  const [mode, setMode] = useState<MapInteractionMode>('draw');
  const [centerTarget, setCenterTarget] = useState<{
    lat: number;
    lng: number;
    zoom?: number;
    nonce: number;
  } | null>(null);
  const [initialGps, setInitialGps] = useState<{
    lat: number;
    lng: number;
    accuracyMeters: number | null;
  } | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [searchResults, setSearchResults] = useState<GeocodingResult[]>([]);
  const [searchMarker, setSearchMarker] = useState<{
    lat: number;
    lng: number;
    label: string;
  } | null>(null);

  const currentPolygon = history[historyIndex] ?? null;

  useEffect(() => {
    let active = true;

    async function load() {
      try {
        setLoading(true);
        setLoadError(null);
        const data = await farmsService.getFarmById(farmId);
        if (!active) return;
        setFarm(data);

        // Pre-populate with existing confirmed boundary if editing an existing farm
        const existingGeometry = data.currentBoundary?.geometry || null;
        if (existingGeometry) {
          setHistory([existingGeometry]);
          setHistoryIndex(0);
          setMode('edit');

          const firstPt = existingGeometry.coordinates[0]?.[0];
          if (firstPt) {
            setCenterTarget({ lat: firstPt[1], lng: firstPt[0], zoom: 17, nonce: Date.now() });
          }
        } else if (typeof window !== 'undefined') {
          // 1. Prefer one-time temporary sessionStorage handoff (avoids coordinates in shareable URLs)
          const pendingGps = consumePendingGpsForFarm(farmId);
          if (pendingGps) {
            setInitialGps({
              lat: pendingGps.latitude,
              lng: pendingGps.longitude,
              accuracyMeters: pendingGps.accuracyMeters,
            });
            setCenterTarget({
              lat: pendingGps.latitude,
              lng: pendingGps.longitude,
              zoom: 17,
              nonce: Date.now(),
            });
          } else {
            // 2. Fallback: validate URL coordinates only if explicitly present, valid, and finite
            const params = new URLSearchParams(window.location.search);
            const latParam = Number(params.get('lat'));
            const lngParam = Number(params.get('lng'));
            const accParam = params.get('accuracy');
            if (params.has('lat') && params.has('lng') && isValidCoordinates(latParam, lngParam)) {
              const parsedAcc =
                accParam !== null && Number.isFinite(Number(accParam)) ? Number(accParam) : null;
              setInitialGps({ lat: latParam, lng: lngParam, accuracyMeters: parsedAcc });
              setCenterTarget({
                lat: latParam,
                lng: lngParam,
                zoom: 17,
                nonce: Date.now(),
              });
            }
          }
        }
      } catch (err) {
        if (!active) return;
        setLoadError(err instanceof Error ? err.message : 'Failed to load farm details.');
      } finally {
        if (active) setLoading(false);
      }
    }

    load();
    return () => {
      active = false;
    };
  }, [farmId]);

  const pushHistory = useCallback(
    (nextPolygon: GeoJsonPolygon | null) => {
      setHistory((prev) => {
        const sliced = prev.slice(0, historyIndex + 1);
        return [...sliced, nextPolygon];
      });
      setHistoryIndex((prev) => prev + 1);
      setSubmitError(null);
    },
    [historyIndex]
  );

  const canUndo = historyIndex > 0;
  const canRedo = historyIndex < history.length - 1;

  const handleUndo = () => {
    if (!canUndo) return;
    const nextIdx = historyIndex - 1;
    setHistoryIndex(nextIdx);
    setMode(history[nextIdx] ? 'edit' : 'draw');
  };

  const handleRedo = () => {
    if (!canRedo) return;
    const nextIdx = historyIndex + 1;
    setHistoryIndex(nextIdx);
    setMode(history[nextIdx] ? 'edit' : 'draw');
  };

  const handleClear = () => {
    pushHistory(null);
    setMode('draw');
  };

  const handleCenterGps = async () => {
    const coords = await geo.requestLocation();
    if (coords) {
      setCenterTarget({
        lat: coords.latitude,
        lng: coords.longitude,
        zoom: 17,
        nonce: Date.now(),
      });
    }
  };

  const handleLocationSearch = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    const trimmed = searchQuery.trim();
    if (trimmed.length < 2 || searching) return;
    try {
      setSearching(true);
      setSearchError(null);
      const results = await searchLocations(trimmed);
      setSearchResults(results);
      if (results.length === 0) {
        setSearchError('No matching village, town, or district found. Try another name.');
      }
    } catch (err) {
      setSearchError(
        err instanceof Error ? err.message : 'Location search failed. Please pan manually.'
      );
    } finally {
      setSearching(false);
    }
  };

  const handleSelectSearchResult = (result: GeocodingResult) => {
    setSearchMarker({
      lat: result.latitude,
      lng: result.longitude,
      label: result.label,
    });
    setCenterTarget({
      lat: result.latitude,
      lng: result.longitude,
      zoom: 14,
      nonce: Date.now(),
    });
    setSearchResults([]);
    setSearchError(null);
  };

  const metrics = useMemo(() => evaluatePolygonPreview(currentPolygon), [currentPolygon]);
  const formattedArea = formatArea(metrics.areaSqMeters);

  const gpsMarker = useMemo(() => {
    if (geo.latitude !== null && geo.longitude !== null) {
      return {
        lat: geo.latitude,
        lng: geo.longitude,
        accuracyMeters: geo.accuracyMeters,
      };
    }
    return initialGps;
  }, [geo.latitude, geo.longitude, geo.accuracyMeters, initialGps]);

  const effectiveAccuracy =
    geo.accuracyMeters !== null ? geo.accuracyMeters : initialGps?.accuracyMeters ?? null;
  const isPoorAccuracy =
    effectiveAccuracy !== null &&
    effectiveAccuracy > appConfig.gpsPoorAccuracyThresholdMeters;

  const handleSaveDraftAndReview = async () => {
    if (!currentPolygon || !metrics.isValid) {
      setSubmitError(metrics.validationError || 'Please draw a valid closed polygon first.');
      return;
    }

    try {
      setSubmitting(true);
      setSubmitError(null);
      const draft = await boundariesService.createDraftBoundary(farmId, currentPolygon);
      router.push(`/farms/${farmId}/review/${draft._id}`);
    } catch (err) {
      setSubmitError(
        err instanceof Error ? err.message : 'Unable to save draft boundary. Please try again.'
      );
    } finally {
      setSubmitting(false);
    }
  };

  if (loading) {
    return (
      <div className="p-6">
        <LoadingState message="Preparing farm boundary workspace..." />
      </div>
    );
  }

  if (loadError || !farm) {
    return (
      <div className="p-6 max-w-2xl mx-auto">
        <ErrorBanner message={loadError || 'Farm not found.'} />
      </div>
    );
  }

  return (
    <div className="flex h-[calc(100vh-3.5rem)] lg:h-screen flex-col lg:flex-row">
      {/* Left 70%: Satellite Map Canvas + Floating Toolbar */}
      <div className="relative flex-1 min-h-[460px] lg:w-[70%] bg-stone-900">
        {/* Floating GIS Toolbar */}
        <div className="absolute top-4 left-14 right-4 z-[400] flex flex-wrap items-center gap-1.5 rounded-lg border border-border-warm bg-surface-card/95 p-1.5 shadow-md backdrop-blur-sm max-w-fit">
          <button
            type="button"
            onClick={() => setMode('draw')}
            className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors ${
              mode === 'draw'
                ? 'bg-brand-primary text-white'
                : 'text-ink-primary hover:bg-surface-subtle'
            }`}
          >
            <PenTool className="h-3.5 w-3.5" />
            <span>Draw Polygon</span>
          </button>

          <button
            type="button"
            onClick={() => setMode('edit')}
            disabled={!currentPolygon}
            className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors disabled:opacity-40 ${
              mode === 'edit'
                ? 'bg-brand-primary text-white'
                : 'text-ink-primary hover:bg-surface-subtle'
            }`}
          >
            <Edit3 className="h-3.5 w-3.5" />
            <span>Edit Points</span>
          </button>

          <div className="h-5 w-px bg-border-warm mx-0.5" />

          <button
            type="button"
            onClick={handleUndo}
            disabled={!canUndo}
            title="Undo"
            className="inline-flex items-center gap-1 rounded-md px-2.5 py-1.5 text-xs font-medium text-ink-primary hover:bg-surface-subtle disabled:opacity-40"
          >
            <Undo2 className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">Undo</span>
          </button>

          <button
            type="button"
            onClick={handleRedo}
            disabled={!canRedo}
            title="Redo"
            className="inline-flex items-center gap-1 rounded-md px-2.5 py-1.5 text-xs font-medium text-ink-primary hover:bg-surface-subtle disabled:opacity-40"
          >
            <Redo2 className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">Redo</span>
          </button>

          <button
            type="button"
            onClick={handleClear}
            disabled={!currentPolygon}
            title="Clear Polygon"
            className="inline-flex items-center gap-1 rounded-md px-2.5 py-1.5 text-xs font-medium text-red-700 hover:bg-red-50 disabled:opacity-40"
          >
            <Trash2 className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">Clear</span>
          </button>

          <div className="h-5 w-px bg-border-warm mx-0.5" />

          <button
            type="button"
            onClick={handleCenterGps}
            disabled={geo.status === 'requesting'}
            className="inline-flex items-center gap-1.5 rounded-md bg-brand-tint px-3 py-1.5 text-xs font-medium text-brand-primary hover:bg-emerald-100 disabled:opacity-60"
          >
            <Crosshair className="h-3.5 w-3.5" />
            <span>
              {geo.status === 'requesting' ? 'Locating...' : 'Locate Me'}
            </span>
          </button>
        </div>

        <LeafletMapCanvas
          polygon={currentPolygon}
          mode={mode}
          centerTarget={centerTarget}
          gpsMarker={gpsMarker}
          searchMarker={searchMarker}
          onPolygonChange={pushHistory}
          onModeChange={setMode}
        />
      </div>

      {/* Right 30%: Inspector Panel */}
      <aside className="flex w-full flex-col justify-between border-t lg:border-t-0 lg:border-l border-border-warm bg-surface-card lg:w-[30%] lg:max-w-[400px] overflow-y-auto">
        <div className="p-5 space-y-5">
          {/* Header */}
          <div>
            <Link
              href={`/farms/${farmId}`}
              className="inline-flex items-center gap-1 text-xs font-medium text-ink-secondary hover:text-ink-primary mb-2"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              <span>Back to Farm Details</span>
            </Link>
            <div className="mb-1.5 inline-flex items-center rounded-full bg-brand-tint px-2.5 py-0.5 text-[11px] font-semibold text-brand-primary">
              Step 2 of 3 · Map Your Farm
            </div>
            <div className="flex items-start justify-between gap-2">
              <h1 className="font-heading text-lg font-bold text-ink-primary">{farm.name}</h1>
              <StatusBadge status="draft" label="Draft Edit" />
            </div>
          </div>

          {/* Manual Location Search (Village / Town / District / City) */}
          <div className="rounded-lg border border-border-warm bg-surface-canvas p-3 space-y-2 text-xs">
            <label
              htmlFor="location-search-input"
              className="block font-semibold text-ink-primary"
            >
              Find Village, Town, or District
            </label>
            <form onSubmit={handleLocationSearch} className="flex gap-1.5">
              <div className="relative flex-1">
                <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-ink-muted" />
                <input
                  id="location-search-input"
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="e.g., Anand, Gujarat"
                  className="w-full rounded-md border border-border-warm bg-white py-1.5 pl-8 pr-2.5 text-xs text-ink-primary placeholder:text-ink-muted focus:border-brand-primary focus:outline-none"
                />
              </div>
              <button
                type="submit"
                disabled={searching || searchQuery.trim().length < 2}
                className="rounded-md bg-brand-primary px-3 py-1.5 font-medium text-white hover:bg-brand-primary-hover disabled:opacity-50"
              >
                {searching ? '...' : 'Search'}
              </button>
            </form>
            {searchError && <p className="text-amber-800">{searchError}</p>}
            {searchResults.length > 0 && (
              <ul className="max-h-36 overflow-y-auto divide-y divide-border-warm rounded-md border border-border-warm bg-white">
                {searchResults.map((item) => (
                  <li key={item.id}>
                    <button
                      type="button"
                      onClick={() => handleSelectSearchResult(item)}
                      className="w-full px-2.5 py-2 text-left text-xs text-ink-primary hover:bg-surface-subtle"
                    >
                      {item.label}
                    </button>
                  </li>
                ))}
              </ul>
            )}
            {searchMarker && (
              <p className="text-[11px] text-ink-muted">
                Map centered on searched area (amber marker). Pan/zoom to your exact field and draw
                manually.
              </p>
            )}
          </div>

          {/* GPS Accuracy Indicator */}
          <div className="rounded-lg border border-border-warm bg-surface-subtle px-3.5 py-2.5 text-xs">
            <div className="flex items-center justify-between">
              <span className="font-medium text-ink-secondary">GPS Accuracy</span>
              {effectiveAccuracy !== null ? (
                <span
                  className={`font-semibold tabular-nums ${
                    effectiveAccuracy <= 30
                      ? 'text-emerald-700'
                      : effectiveAccuracy <= 100
                      ? 'text-amber-700'
                      : 'text-red-700'
                  }`}
                >
                  ±{effectiveAccuracy} m
                </span>
              ) : (
                <span className="text-ink-muted">
                  {geo.status === 'requesting' ? 'Checking...' : 'Manual / Not active'}
                </span>
              )}
            </div>
            {isPoorAccuracy && (
              <p className="mt-1.5 text-amber-800">
                GPS accuracy is low (±{effectiveAccuracy} m). Please verify your field position on
                the satellite map before drawing.
              </p>
            )}
            {geo.errorMessage && (
              <p className="mt-1.5 text-amber-800">{geo.errorMessage}</p>
            )}
          </div>

          {/* Live Turf.js Preview Measurements */}
          <div className="rounded-lg border border-border-warm bg-surface-canvas p-4 space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="font-heading text-sm font-semibold text-ink-primary">
                Live Measurements
              </h2>
              <span className="text-[11px] text-ink-muted">Preview</span>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <p className="text-xs text-ink-secondary">Area (Hectares)</p>
                <p className="font-heading text-base font-bold text-ink-primary">
                  {formattedArea.hectares}
                </p>
                <p className="text-xs text-ink-muted">{formattedArea.acres}</p>
              </div>
              <div>
                <p className="text-xs text-ink-secondary">Perimeter</p>
                <p className="font-heading text-base font-bold text-ink-primary">
                  {formatPerimeter(metrics.perimeterMeters)}
                </p>
                <p className="text-xs text-ink-muted">
                  {metrics.pointCount} boundary {metrics.pointCount === 1 ? 'point' : 'points'}
                </p>
              </div>
            </div>
          </div>

          {/* Validation Checklist */}
          <div className="space-y-2">
            <h2 className="font-heading text-sm font-semibold text-ink-primary">
              Boundary Validation
            </h2>
            <ul className="space-y-1.5 text-xs">
              <li className="flex items-center gap-2">
                {metrics.isClosed ? (
                  <CheckCircle2 className="h-4 w-4 text-emerald-600 shrink-0" />
                ) : (
                  <XCircle className="h-4 w-4 text-stone-400 shrink-0" />
                )}
                <span className={metrics.isClosed ? 'text-ink-primary' : 'text-ink-muted'}>
                  Closed polygon ring
                </span>
              </li>
              <li className="flex items-center gap-2">
                {metrics.isClosed && !metrics.hasSelfIntersection ? (
                  <CheckCircle2 className="h-4 w-4 text-emerald-600 shrink-0" />
                ) : (
                  <XCircle className="h-4 w-4 text-stone-400 shrink-0" />
                )}
                <span
                  className={
                    metrics.isClosed && !metrics.hasSelfIntersection
                      ? 'text-ink-primary'
                      : 'text-ink-muted'
                  }
                >
                  No self-intersection
                </span>
              </li>
              <li className="flex items-center gap-2">
                {metrics.isNonZeroArea ? (
                  <CheckCircle2 className="h-4 w-4 text-emerald-600 shrink-0" />
                ) : (
                  <XCircle className="h-4 w-4 text-stone-400 shrink-0" />
                )}
                <span className={metrics.isNonZeroArea ? 'text-ink-primary' : 'text-ink-muted'}>
                  Non-zero area
                </span>
              </li>
            </ul>

            {metrics.validationError && currentPolygon && (
              <p className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800">
                {metrics.validationError}
              </p>
            )}
          </div>

          {/* Farmer Instructions */}
          <div className="rounded-lg border border-border-warm bg-brand-tint/60 p-3.5 text-xs text-ink-secondary flex gap-2.5">
            <Info className="h-4 w-4 text-brand-primary shrink-0 mt-0.5" />
            <div className="space-y-1">
              <p className="font-medium text-ink-primary">How to mark your farm</p>
              <p>
                Click each corner of your field on the satellite map. Double-click the last point
                to finish. Switch to <strong>Edit Points</strong> to drag corners or add/remove
                vertices.
              </p>
            </div>
          </div>

          {submitError && <ErrorBanner message={submitError} />}
        </div>

        {/* Sticky Bottom CTA */}
        <div className="border-t border-border-warm bg-surface-card p-4">
          <button
            type="button"
            onClick={handleSaveDraftAndReview}
            disabled={!metrics.isValid || submitting}
            className="w-full inline-flex items-center justify-center gap-2 rounded-lg bg-brand-primary px-4 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-brand-primary-hover disabled:cursor-not-allowed disabled:opacity-50"
          >
            {submitting && <Loader2 className="h-4 w-4 animate-spin" />}
            <span>{submitting ? 'Saving Draft...' : 'Review & Confirm Boundary'}</span>
          </button>
        </div>
      </aside>
    </div>
  );
}

