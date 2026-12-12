'use client';

import React, { useEffect, useRef, useState } from 'react';
import { Loader2, RefreshCw, Sprout, Sparkles, Database } from 'lucide-react';
import {
  informationGatheringService,
  TERMINAL_RUN_STATUSES,
  type InformationGatheringRun,
  type ProviderOutcome,
} from '@/services/informationGathering.service';
import {
  intelligenceService,
  TERMINAL_JOB_STATUSES,
  type FarmIntelligenceSnapshot,
} from '@/services/intelligence.service';
import { cropCyclesService, type CropCycle } from '@/services/cropCycles.service';
import {
  advisorsService,
  type AdvisorCatalog,
  type SoilHealthAssessment,
  type LatestRecommendationEnvelope,
  type FarmerPresentation,
} from '@/services/advisors.service';
import { FarmerAdvisorCard, type UiLanguage } from './FarmerAdvisorCard';
import {
  CompanionContextForm,
  RotationContextForm,
  SoilHealthContextNote,
  SoilRestorationContextForm,
} from './CropContextControls';
import { ErrorBanner } from '@/components/FeedbackStates';
import { StatusBadge } from '@/components/StatusBadge';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from '@/components/ui/accordion';

interface FarmAdvisorsPanelProps {
  farmId: string;
  hasConfirmedBoundary: boolean;
  section?: 'all' | 'intelligence' | 'advisors' | 'crops';
}

type AdvisorTab = 'soil_health' | 'companion_planting' | 'crop_rotation' | 'soil_restoration';

function formatProviderLine(label: string, outcome?: ProviderOutcome) {
  if (!outcome) return `${label}: pending`;
  const msg = outcome.message ? ` — ${outcome.message}` : '';
  return `${label}: ${outcome.status}${msg}`;
}

export function formatSnapshotMetric(metric?: { value?: number | null; metadata?: { status?: string } } | null): string {
  if (!metric || typeof metric.value !== 'number' || Number.isNaN(metric.value)) {
    const rawStatus = metric?.metadata?.status;
    if (rawStatus === 'insufficient_coverage') return 'Insufficient Coverage';
    if (rawStatus === 'insufficient_resolution') return 'Insufficient Resolution';
    if (rawStatus === 'provider_failed') return 'Provider Failed';
    if (rawStatus === 'processing_failed') return 'Processing Failed';
    return 'Unavailable';
  }
  return String(metric.value);
}

function formatTempCelsius(metric?: { value?: number | null; unit?: string } | null): string {
  if (!metric || typeof metric.value !== 'number' || Number.isNaN(metric.value)) {
    return 'Unavailable';
  }
  if (String(metric.unit || '').toUpperCase() === 'K' || metric.value > 150) {
    return `${(metric.value - 273.15).toFixed(1)} °C (${metric.value.toFixed(1)} K)`;
  }
  return `${metric.value} ${metric.unit || ''}`.trim();
}

export function FarmAdvisorsPanel({
  farmId,
  hasConfirmedBoundary,
  section = 'all',
}: FarmAdvisorsPanelProps) {
  const [activeTab, setActiveTab] = useState<AdvisorTab>('soil_health');
  const [gatheringRun, setGatheringRun] = useState<InformationGatheringRun | null>(null);
  const [snapshot, setSnapshot] = useState<FarmIntelligenceSnapshot | null>(null);
  const [snapshotJobStatus, setSnapshotJobStatus] = useState<string | null>(null);
  const [cropCycles, setCropCycles] = useState<CropCycle[]>([]);
  const [soilHealth, setSoilHealth] = useState<SoilHealthAssessment | null>(null);
  const [companion, setCompanion] = useState<LatestRecommendationEnvelope | null>(null);
  const [rotation, setRotation] = useState<LatestRecommendationEnvelope | null>(null);
  const [restoration, setRestoration] = useState<LatestRecommendationEnvelope | null>(null);

  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [catalog, setCatalog] = useState<AdvisorCatalog | null>(null);

  // Crop History form state
  const [cycleCropName, setCycleCropName] = useState('');
  const [cycleCropFamily, setCycleCropFamily] = useState('');
  const [cycleSeason, setCycleSeason] = useState('Kharif');
  const [cycleStatus, setCycleStatus] = useState<'active' | 'planned' | 'harvested'>('active');

  // Advisor-specific isolated form state (never leaks across advisor tabs)
  const [companionCycleId, setCompanionCycleId] = useState('');
  const [companionCropName, setCompanionCropName] = useState('');
  const [companionSeason, setCompanionSeason] = useState('Kharif');

  const [rotationCropName, setRotationCropName] = useState('');
  const [rotationSeason, setRotationSeason] = useState('Rabi');

  const [focusArea, setFocusArea] = useState('');
  const [language, setLanguage] = useState<UiLanguage>('en');

  const unmountedRef = useRef(false);
  useEffect(() => {
    unmountedRef.current = false;
    return () => {
      unmountedRef.current = true;
    };
  }, []);

  const loadAll = async () => {
    const results = await Promise.allSettled([
      informationGatheringService.getLatestRun(farmId),
      intelligenceService.getCurrentSnapshot(farmId),
      cropCyclesService.listCropCycles(farmId),
      advisorsService.getLatestSoilHealth(farmId),
      advisorsService.getLatestCompanionPlanting(farmId),
      advisorsService.getLatestCropRotation(farmId),
      advisorsService.getLatestSoilRestoration(farmId),
      advisorsService.getCatalog(),
    ]);

    if (unmountedRef.current) return;
    if (results[0].status === 'fulfilled') setGatheringRun(results[0].value);
    if (results[1].status === 'fulfilled') setSnapshot(results[1].value);
    if (results[2].status === 'fulfilled') {
      const cycles = results[2].value;
      setCropCycles(cycles);
      const activeOrPlanned =
        cycles.find((c) => c.status === 'active') || cycles.find((c) => c.status === 'planned');
      if (activeOrPlanned) {
        setCompanionCycleId((prev) => prev || activeOrPlanned._id);
        setCompanionCropName((prev) => prev || activeOrPlanned.cropName);
        if (activeOrPlanned.season) {
          setCompanionSeason((prev) => prev || activeOrPlanned.season || '');
        }
      }
      const activeOrHarvested =
        cycles.find((c) => c.status === 'active') || cycles.find((c) => c.status === 'harvested');
      if (activeOrHarvested) {
        setRotationCropName((prev) => prev || activeOrHarvested.cropName);
      }
    }
    if (results[3].status === 'fulfilled') setSoilHealth(results[3].value);
    if (results[4].status === 'fulfilled') setCompanion(results[4].value);
    if (results[5].status === 'fulfilled') setRotation(results[5].value);
    if (results[6].status === 'fulfilled') setRestoration(results[6].value);
    if (results[7].status === 'fulfilled') setCatalog(results[7].value);
  };

  useEffect(() => {
    if (hasConfirmedBoundary) {
      loadAll();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [farmId, hasConfirmedBoundary]);

  const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

  const handleCollectProviderData = async (forceRefresh = false) => {
    try {
      setBusyAction('collect');
      setActionError(null);
      const accepted = await informationGatheringService.startCollection(farmId, { forceRefresh });
      const runId = accepted.data.runId;

      for (let i = 0; i < 45; i += 1) {
        if (unmountedRef.current) return;
        const run = await informationGatheringService.getRunById(farmId, runId);
        if (unmountedRef.current) return;
        setGatheringRun(run);
        if (TERMINAL_RUN_STATUSES.has(run.status)) {
          break;
        }
        await sleep(2000);
      }
      await loadAll();
    } catch (err) {
      if (!unmountedRef.current) {
        setActionError(err instanceof Error ? err.message : 'Failed to start provider collection.');
      }
    } finally {
      if (!unmountedRef.current) setBusyAction(null);
    }
  };

  const handleGenerateSnapshot = async (forceRefresh = false) => {
    try {
      setBusyAction('snapshot');
      setActionError(null);
      const accepted = await intelligenceService.generateSnapshot(farmId, { forceRefresh });
      setSnapshotJobStatus(accepted.status);

      for (let i = 0; i < 45; i += 1) {
        if (unmountedRef.current) return;
        const jobStatus = await intelligenceService.getJobStatus(farmId, accepted.jobId);
        if (unmountedRef.current) return;
        setSnapshotJobStatus(jobStatus.status);
        if (TERMINAL_JOB_STATUSES.has(jobStatus.status)) {
          if (jobStatus.status === 'FAILED') {
            setActionError(jobStatus.failedReason || 'Intelligence snapshot generation failed.');
          }
          break;
        }
        await sleep(2000);
      }
      await loadAll();
    } catch (err) {
      if (!unmountedRef.current) {
        setActionError(err instanceof Error ? err.message : 'Failed to generate snapshot.');
      }
    } finally {
      if (!unmountedRef.current) setBusyAction(null);
    }
  };

  const runAction = async (key: string, fn: () => Promise<void>) => {
    try {
      setBusyAction(key);
      setActionError(null);
      await fn();
      await loadAll();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Operation failed.');
    } finally {
      setBusyAction(null);
    }
  };

  if (!hasConfirmedBoundary) {
    return null;
  }

  const showIntelligence = section === 'all' || section === 'intelligence';
  const showCrops = section === 'all' || section === 'crops';
  const showAdvisors = section === 'all' || section === 'advisors';

  return (
    <div className="space-y-6">
      {actionError && <ErrorBanner message={actionError} />}

      {/* 1. FARM INTELLIGENCE SECTION */}
      {showIntelligence && (
        <div className="space-y-5">
          <Card>
            <CardHeader className="flex flex-col gap-3 border-b border-border-warm pb-4 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex items-center gap-2">
                <Database className="h-4 w-4 text-brand-primary" />
                <CardTitle>Farm Intelligence & Data Collection</CardTitle>
              </div>
              <div className="flex flex-wrap gap-2">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={busyAction !== null}
                  onClick={() => handleCollectProviderData(false)}
                >
                  {busyAction === 'collect' && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                  <span>Collect Provider Data</span>
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={busyAction !== null}
                  onClick={() => handleCollectProviderData(true)}
                  title="Start a fresh provider collection run"
                >
                  <RefreshCw className="h-3.5 w-3.5" />
                  <span>Fresh Collect</span>
                </Button>
                <Button
                  type="button"
                  size="sm"
                  disabled={busyAction !== null}
                  onClick={() => handleGenerateSnapshot(false)}
                >
                  {busyAction === 'snapshot' && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                  <span>Generate Intelligence Snapshot</span>
                </Button>
              </div>
            </CardHeader>

            <CardContent className="p-6 space-y-5">
              <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                <div className="rounded-xl border border-border-warm bg-surface-canvas p-4 space-y-2 text-xs">
                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-ink-primary">Data Collection Status</span>
                    {gatheringRun ? (
                      <StatusBadge
                        status={gatheringRun.status.toLowerCase()}
                        label={gatheringRun.status}
                      />
                    ) : (
                      <span className="text-ink-muted">Not started</span>
                    )}
                  </div>
                  {gatheringRun ? (
                    <ul className="space-y-1 text-ink-secondary">
                      <li>
                        {formatProviderLine('Sentinel-2', gatheringRun.providerOutcomes?.sentinel2)}
                      </li>
                      <li>
                        {formatProviderLine(
                          'AgroMonitoring',
                          gatheringRun.providerOutcomes?.agroMonitoring
                        )}
                      </li>
                      <li>
                        {formatProviderLine(
                          'Copernicus DEM',
                          gatheringRun.providerOutcomes?.copernicusDem
                        )}
                      </li>
                    </ul>
                  ) : (
                    <p className="text-ink-muted">
                      No provider collection run recorded yet for this farm.
                    </p>
                  )}
                </div>

                <div className="rounded-xl border border-border-warm bg-surface-canvas p-4 space-y-2 text-xs">
                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-ink-primary">Shared Farm Intelligence</span>
                    {snapshot ? (
                      <StatusBadge
                        status={snapshot.status === 'complete' ? 'confirmed' : 'partial'}
                        label={`v${snapshot.snapshotVersion} (${snapshot.status})`}
                      />
                    ) : snapshotJobStatus ? (
                      <StatusBadge
                        status={snapshotJobStatus.toLowerCase()}
                        label={snapshotJobStatus}
                      />
                    ) : (
                      <span className="text-ink-muted">Not generated</span>
                    )}
                  </div>
                  {snapshot ? (
                    <div className="space-y-1 text-ink-secondary">
                      <p>
                        Sources available: {snapshot.dataQuality?.sourcesAvailable ?? 0} of{' '}
                        {snapshot.dataQuality?.sourcesExpected ?? 3}
                      </p>
                      {snapshot.limitations && snapshot.limitations.length > 0 && (
                        <p className="text-ink-muted">{snapshot.limitations[0]}</p>
                      )}
                    </div>
                  ) : (
                    <p className="text-ink-muted">
                      Generate an intelligence snapshot after provider data collection completes.
                    </p>
                  )}
                </div>
              </div>

              {snapshot && (
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
                  <div className="rounded-xl border border-border-warm bg-white p-3.5">
                    <p className="text-xs text-ink-muted">Soil Moisture (Modelled)</p>
                    <p className="mt-1 font-heading text-base font-semibold text-ink-primary tabular-nums">
                      {formatSnapshotMetric(snapshot.soilMetrics?.soilMoisture)}
                    </p>
                  </div>
                  <div className="rounded-xl border border-border-warm bg-white p-3.5">
                    <p className="text-xs text-ink-muted">Surface Temperature</p>
                    <p className="mt-1 font-heading text-base font-semibold text-ink-primary tabular-nums">
                      {formatTempCelsius(snapshot.soilMetrics?.surfaceTemperature)}
                    </p>
                  </div>
                  <div className="rounded-xl border border-border-warm bg-white p-3.5">
                    <p className="text-xs text-ink-muted">Vegetation Greenness (NDVI)</p>
                    <p className="mt-1 font-heading text-base font-semibold text-ink-primary tabular-nums">
                      {formatSnapshotMetric(snapshot.vegetationMetrics?.ndvi)}
                    </p>
                  </div>
                  <div className="rounded-xl border border-border-warm bg-white p-3.5">
                    <p className="text-xs text-ink-muted">Land Slope</p>
                    <p className="mt-1 font-heading text-base font-semibold text-ink-primary tabular-nums">
                      {formatSnapshotMetric(snapshot.terrainMetrics?.slope)}
                    </p>
                  </div>
                </div>
              )}

              {snapshot && (
                <Accordion type="single" collapsible className="border-t border-border-warm pt-1">
                  <AccordionItem value="intel-technical" className="border-b-0">
                    <AccordionTrigger className="py-2 text-xs text-ink-muted hover:no-underline">
                      View supporting technical metrics & provenance
                    </AccordionTrigger>
                    <AccordionContent className="text-xs text-ink-secondary space-y-1">
                      <p>
                        NDVI: {formatSnapshotMetric(snapshot.vegetationMetrics?.ndvi)} | BSI:{' '}
                        {formatSnapshotMetric(snapshot.vegetationMetrics?.bsi)} | SAVI:{' '}
                        {formatSnapshotMetric(snapshot.vegetationMetrics?.savi)} | NDMI:{' '}
                        {formatSnapshotMetric(snapshot.vegetationMetrics?.ndmi)}
                      </p>
                      <p>
                        Soil Moisture: {formatSnapshotMetric(snapshot.soilMetrics?.soilMoisture)} |
                        Slope: {formatSnapshotMetric(snapshot.terrainMetrics?.slope)} | Elevation:{' '}
                        {formatSnapshotMetric(snapshot.terrainMetrics?.elevation)}
                      </p>
                    </AccordionContent>
                  </AccordionItem>
                </Accordion>
              )}
            </CardContent>
          </Card>
        </div>
      )}

      {/* 2. CROP HISTORY SECTION */}
      {showCrops && (
        <Card>
          <CardHeader className="border-b border-border-warm pb-4">
            <div className="flex items-center gap-2">
              <Sprout className="h-4 w-4 text-brand-primary" />
              <CardTitle>Farmer-Reported Crop Cycles</CardTitle>
            </div>
          </CardHeader>
          <CardContent className="p-6 space-y-4">
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-5">
              <Input
                type="text"
                value={cycleCropName}
                onChange={(e) => setCycleCropName(e.target.value)}
                placeholder="Crop name (e.g., Maize)"
                aria-label="Crop name"
              />
              <Input
                type="text"
                value={cycleCropFamily}
                onChange={(e) => setCycleCropFamily(e.target.value)}
                placeholder="Family (optional)"
                aria-label="Crop family"
              />
              <Input
                type="text"
                value={cycleSeason}
                onChange={(e) => setCycleSeason(e.target.value)}
                placeholder="Season (e.g., Kharif)"
                aria-label="Season"
              />
              <select
                value={cycleStatus}
                onChange={(e) =>
                  setCycleStatus(e.target.value as 'active' | 'planned' | 'harvested')
                }
                aria-label="Crop cycle status"
                className="h-10 rounded-lg border border-border-warm bg-white px-3 text-sm text-ink-primary focus:border-brand-primary focus:outline-none"
              >
                <option value="active">Active</option>
                <option value="planned">Planned</option>
                <option value="harvested">Harvested</option>
              </select>
              <Button
                type="button"
                disabled={cycleCropName.trim().length < 2 || busyAction !== null}
                onClick={() =>
                  runAction('addCrop', async () => {
                    await cropCyclesService.createCropCycle(farmId, {
                      cropName: cycleCropName.trim(),
                      cropFamily: cycleCropFamily.trim() || undefined,
                      season: cycleSeason.trim() || undefined,
                      plantingDate: new Date().toISOString(),
                      status: cycleStatus,
                    });
                    setCycleCropName('');
                    setCycleCropFamily('');
                  })
                }
              >
                Add Crop Cycle
              </Button>
            </div>

            {cropCycles.length > 0 ? (
              <div className="flex flex-wrap gap-2">
                {cropCycles.map((c) => (
                  <div
                    key={c._id}
                    className="inline-flex items-center gap-2 rounded-xl border border-border-warm bg-surface-canvas px-3 py-1.5 text-xs"
                  >
                    <span className="font-semibold text-ink-primary">{c.cropName}</span>
                    <StatusBadge status={c.status} />
                    {c.season && <span className="text-ink-muted">{c.season}</span>}
                    {c.status === 'active' && (
                      <button
                        type="button"
                        disabled={busyAction !== null}
                        onClick={() =>
                          runAction(`harvest-${c._id}`, async () => {
                            await cropCyclesService.updateCropCycleStatus(
                              farmId,
                              c._id,
                              'harvested'
                            );
                          })
                        }
                        className="ml-1 rounded border border-border-warm bg-white px-2 py-0.5 text-[11px] text-ink-secondary hover:text-ink-primary"
                      >
                        Mark Harvested
                      </button>
                    )}
                  </div>
                ))}
              </div>
            ) : (
              <p className="text-sm text-ink-muted">
                No crop cycles recorded yet. Add your active or past crops to personalize Companion
                Planting and Crop Rotation advice.
              </p>
            )}
          </CardContent>
        </Card>
      )}

      {/* 3. PERMACULTURE ADVISORS SECTION */}
      {showAdvisors && (
        <div className="space-y-4">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-center gap-2">
              <Sparkles className="h-4 w-4 text-brand-primary" />
              <h2 className="font-heading text-lg font-semibold text-ink-primary">
                Permaculture Advisors
              </h2>
            </div>
            <div className="overflow-x-auto pb-1">
              <Tabs value={activeTab} onValueChange={(v) => setActiveTab(v as AdvisorTab)}>
                <TabsList>
                  <TabsTrigger value="soil_health">Soil Health</TabsTrigger>
                  <TabsTrigger value="companion_planting">Companion Planting</TabsTrigger>
                  <TabsTrigger value="crop_rotation">Crop Rotation</TabsTrigger>
                  <TabsTrigger value="soil_restoration">Soil Restoration</TabsTrigger>
                </TabsList>
              </Tabs>
            </div>
          </div>

          {activeTab === 'soil_health' && (
            <div className="space-y-4">
              <SoilHealthContextNote />
              <FarmerAdvisorCard
                title="Soil Health Assessment"
                busy={busyAction === 'soil_health'}
                onGenerate={(forceRefresh) =>
                  runAction('soil_health', async () => {
                    const res = await advisorsService.generateSoilHealth(farmId, forceRefresh);
                    setSoilHealth(res.data);
                  })
                }
                emptyText="No Soil Health assessment generated yet."
                language={language}
                onLanguageChange={setLanguage}
                record={
                  soilHealth
                    ? {
                        version: soilHealth.version,
                        status: soilHealth.assessmentStatus,
                        modelVersion: soilHealth.modelVersion,
                        summary: soilHealth.summary?.text,
                        limitations: soilHealth.limitations,
                        farmerPresentation: soilHealth.farmerPresentation,
                        rawDetails: {
                          findings: soilHealth.findings,
                          missingInformation: soilHealth.summary?.missingInformation,
                        },
                      }
                    : null
                }
              />
            </div>
          )}

          {activeTab === 'companion_planting' && (() => {
            const hasCompanionCrop =
              Boolean(companionCycleId) || companionCropName.trim().length >= 2;
            const companionMissingMsg = !hasCompanionCrop
              ? 'Select an active/planned crop or enter a crop name (at least 2 characters) to get companion planting recommendations.'
              : null;

            return (
              <div className="space-y-4">
                <CompanionContextForm
                  cycles={cropCycles}
                  catalog={catalog}
                  selectedCycleId={companionCycleId}
                  onSelectCycleId={setCompanionCycleId}
                  cropName={companionCropName}
                  onCropNameChange={setCompanionCropName}
                  season={companionSeason}
                  onSeasonChange={setCompanionSeason}
                  savingCycle={busyAction === 'saveCompanionCycle'}
                  missingMessage={companionMissingMsg}
                  onSaveAsCycle={(status) =>
                    runAction('saveCompanionCycle', async () => {
                      const created = await cropCyclesService.createCropCycle(farmId, {
                        cropName: companionCropName.trim(),
                        season: companionSeason.trim() || undefined,
                        plantingDate: new Date().toISOString(),
                        status,
                      });
                      setCompanionCycleId(created._id);
                    })
                  }
                />
                <FarmerAdvisorCard
                  title="Companion Planting Advisor"
                  busy={busyAction === 'companion_planting'}
                  generateDisabled={!hasCompanionCrop}
                  disabledReason={companionMissingMsg}
                  onGenerate={(forceRefresh) =>
                    runAction('companion_planting', async () => {
                      const res = await advisorsService.generateCompanionPlanting(farmId, {
                        cropCycleId: companionCycleId || undefined,
                        cropName: companionCycleId ? undefined : companionCropName.trim() || undefined,
                        season: companionSeason.trim() || undefined,
                        forceRefresh,
                      });
                      setCompanion({
                        recommendation: res.data,
                        isCurrent: true,
                        regenerationRequired: false,
                      });
                    })
                  }
                  emptyText="No Companion Planting recommendation generated yet."
                  stale={companion?.regenerationRequired}
                  language={language}
                  onLanguageChange={setLanguage}
                  record={
                    companion?.recommendation
                      ? {
                          version: companion.recommendation.version,
                          status: companion.recommendation.status,
                          modelVersion: companion.recommendation.modelVersion,
                          knowledgeBaseVersion: companion.recommendation.knowledgeBaseVersion,
                          summary: String(
                            (companion.recommendation.result as Record<string, unknown>)?.summary ||
                              ''
                          ),
                          limitations: (
                            companion.recommendation.result as Record<string, unknown>
                          )?.limitations as string[] | undefined,
                          farmerPresentation: (
                            companion.recommendation.result as Record<string, unknown>
                          )?.farmerPresentation as FarmerPresentation | undefined,
                          rawDetails: companion.recommendation.result,
                        }
                      : null
                  }
                />
              </div>
            );
          })()}

          {activeTab === 'crop_rotation' && (() => {
            const activeCycle = cropCycles.find((c) => c.status === 'active') || null;
            const hasHarvested = cropCycles.some((c) => c.status === 'harvested');
            const effectiveCrop = activeCycle
              ? activeCycle.cropName
              : rotationCropName.trim();
            const hasRotationContext =
              Boolean(activeCycle) || hasHarvested || effectiveCrop.length >= 2;
            const rotationMissingMsg = !hasRotationContext
              ? 'Enter your current or last grown crop (at least 2 characters) to evaluate rotation options.'
              : null;

            return (
              <div className="space-y-4">
                <RotationContextForm
                  cycles={cropCycles}
                  catalog={catalog}
                  currentCrop={rotationCropName}
                  onCurrentCropChange={setRotationCropName}
                  season={rotationSeason}
                  onSeasonChange={setRotationSeason}
                  savingCycle={busyAction === 'saveRotationCycle'}
                  missingMessage={rotationMissingMsg}
                  onSaveAsActiveCycle={() =>
                    runAction('saveRotationCycle', async () => {
                      await cropCyclesService.createCropCycle(farmId, {
                        cropName: rotationCropName.trim(),
                        season: rotationSeason.trim() || undefined,
                        plantingDate: new Date().toISOString(),
                        status: 'active',
                      });
                    })
                  }
                />
                <FarmerAdvisorCard
                  title="Crop Rotation Advisor"
                  busy={busyAction === 'crop_rotation'}
                  generateDisabled={!hasRotationContext}
                  disabledReason={rotationMissingMsg}
                  onGenerate={(forceRefresh) =>
                    runAction('crop_rotation', async () => {
                      const res = await advisorsService.generateCropRotation(farmId, {
                        currentCrop: activeCycle
                          ? activeCycle.cropName
                          : rotationCropName.trim() || undefined,
                        season: rotationSeason.trim() || undefined,
                        forceRefresh,
                      });
                      setRotation({
                        recommendation: res.data,
                        isCurrent: true,
                        regenerationRequired: false,
                      });
                    })
                  }
                  emptyText="No Crop Rotation recommendation generated yet."
                  stale={rotation?.regenerationRequired}
                  language={language}
                  onLanguageChange={setLanguage}
                  record={
                    rotation?.recommendation
                      ? {
                          version: rotation.recommendation.version,
                          status: rotation.recommendation.status,
                          modelVersion: rotation.recommendation.modelVersion,
                          knowledgeBaseVersion: rotation.recommendation.knowledgeBaseVersion,
                          summary: String(
                            (rotation.recommendation.result as Record<string, unknown>)?.summary ||
                              ''
                          ),
                          limitations: (
                            rotation.recommendation.result as Record<string, unknown>
                          )?.limitations as string[] | undefined,
                          farmerPresentation: (
                            rotation.recommendation.result as Record<string, unknown>
                          )?.farmerPresentation as FarmerPresentation | undefined,
                          rawDetails: rotation.recommendation.result,
                        }
                      : null
                  }
                />
              </div>
            );
          })()}

          {activeTab === 'soil_restoration' && (
            <div className="space-y-4">
              <SoilRestorationContextForm
                catalog={catalog}
                focusArea={focusArea}
                onFocusAreaChange={setFocusArea}
              />
              <FarmerAdvisorCard
                title="Soil Restoration Advisor"
                busy={busyAction === 'soil_restoration'}
                onGenerate={(forceRefresh) =>
                  runAction('soil_restoration', async () => {
                    const res = await advisorsService.generateSoilRestoration(farmId, {
                      focusArea: focusArea.trim() || undefined,
                      forceRefresh,
                    });
                    setRestoration({
                      recommendation: res.data,
                      isCurrent: true,
                      regenerationRequired: false,
                    });
                  })
                }
                emptyText="No Soil Restoration recommendation generated yet."
                stale={restoration?.regenerationRequired}
                language={language}
                onLanguageChange={setLanguage}
                record={
                  restoration?.recommendation
                    ? {
                        version: restoration.recommendation.version,
                        status: restoration.recommendation.status,
                        modelVersion: restoration.recommendation.modelVersion,
                        knowledgeBaseVersion: restoration.recommendation.knowledgeBaseVersion,
                        summary: String(
                          (restoration.recommendation.result as Record<string, unknown>)?.summary ||
                            ''
                        ),
                        limitations: (restoration.recommendation.result as Record<string, unknown>)
                          ?.limitations as string[] | undefined,
                        farmerPresentation: (
                          restoration.recommendation.result as Record<string, unknown>
                        )?.farmerPresentation as FarmerPresentation | undefined,
                        rawDetails: restoration.recommendation.result,
                      }
                    : null
                }
              />
            </div>
          )}
        </div>
      )}
    </div>
  );
}
