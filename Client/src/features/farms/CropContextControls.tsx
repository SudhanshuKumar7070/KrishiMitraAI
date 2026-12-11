'use client';

import React from 'react';
import { Info, Sprout, CheckCircle2 } from 'lucide-react';
import type { CropCycle } from '@/services/cropCycles.service';
import type { AdvisorCatalog } from '@/services/advisors.service';
import { Card, CardContent } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { StatusBadge } from '@/components/StatusBadge';

export function CropSelector({
  id,
  label,
  required = false,
  value,
  onChange,
  suggestions = [],
  placeholder = 'Type or select a crop',
  helperText,
  errorText,
}: {
  id: string;
  label: string;
  required?: boolean;
  value: string;
  onChange: (nextValue: string) => void;
  suggestions?: string[];
  placeholder?: string;
  helperText?: string;
  errorText?: string | null;
}) {
  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between gap-2">
        <label htmlFor={id} className="text-xs font-semibold text-ink-primary">
          {label}{' '}
          {required ? (
            <span className="text-red-600">*</span>
          ) : (
            <span className="font-normal text-ink-muted">(Optional)</span>
          )}
        </label>
        {required && (
          <Badge variant="outline" className="text-[10px]">
            Required
          </Badge>
        )}
      </div>

      <Input
        id={id}
        type="text"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        aria-required={required}
      />

      {suggestions.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-[11px] text-ink-muted">Supported crops:</span>
          {suggestions.map((crop) => {
            const active = value.trim().toLowerCase() === crop.toLowerCase();
            return (
              <button
                key={crop}
                type="button"
                onClick={() => onChange(crop)}
                className={`rounded-full border px-2.5 py-0.5 text-[11px] font-medium transition-colors ${
                  active
                    ? 'border-brand-primary bg-brand-primary text-white'
                    : 'border-border-warm bg-white text-ink-secondary hover:bg-surface-subtle'
                }`}
              >
                {crop}
              </button>
            );
          })}
        </div>
      )}

      {errorText ? (
        <p className="text-xs text-amber-800">{errorText}</p>
      ) : (
        helperText && <p className="text-xs text-ink-muted">{helperText}</p>
      )}
    </div>
  );
}

export function CompanionContextForm({
  cycles,
  catalog,
  selectedCycleId,
  onSelectCycleId,
  cropName,
  onCropNameChange,
  season,
  onSeasonChange,
  onSaveAsCycle,
  savingCycle,
  missingMessage,
}: {
  cycles: CropCycle[];
  catalog: AdvisorCatalog | null;
  selectedCycleId: string;
  onSelectCycleId: (id: string) => void;
  cropName: string;
  onCropNameChange: (val: string) => void;
  season: string;
  onSeasonChange: (val: string) => void;
  onSaveAsCycle: (status: 'active' | 'planned') => Promise<void>;
  savingCycle: boolean;
  missingMessage: string | null;
}) {
  const usableCycles = cycles.filter((c) => c.status === 'active' || c.status === 'planned');
  const activeCycle = cycles.find((c) => c.status === 'active') || null;
  const selectedCycle = usableCycles.find((c) => c._id === selectedCycleId) || null;
  const needsManualCrop = !selectedCycle;

  return (
    <Card className="bg-surface-canvas/70">
      <CardContent className="p-4 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Sprout className="h-4 w-4 text-brand-primary" />
            <p className="text-xs font-semibold text-ink-primary">
              Crop Context for Companion Planting
            </p>
          </div>
          {selectedCycle && (
            <Badge variant="success" className="text-[11px]">
              Using {selectedCycle.status} crop: {selectedCycle.cropName}
            </Badge>
          )}
        </div>

        {usableCycles.length > 0 && (
          <div className="space-y-1.5">
            <p className="text-xs font-medium text-ink-secondary">
              Select from your recorded active or planned crops:
            </p>
            <div className="flex flex-wrap gap-2">
              {usableCycles.map((cycle) => {
                const isSelected = selectedCycleId === cycle._id;
                return (
                  <button
                    key={cycle._id}
                    type="button"
                    onClick={() => {
                      onSelectCycleId(isSelected ? '' : cycle._id);
                      if (!isSelected) {
                        onCropNameChange(cycle.cropName);
                        if (cycle.season) onSeasonChange(cycle.season);
                      }
                    }}
                    className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs transition-colors ${
                      isSelected
                        ? 'border-brand-primary bg-brand-tint text-brand-primary font-semibold'
                        : 'border-border-warm bg-white text-ink-primary hover:bg-surface-subtle'
                    }`}
                  >
                    <span>{cycle.cropName}</span>
                    <StatusBadge status={cycle.status} />
                  </button>
                );
              })}
            </div>
          </div>
        )}

        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          <CropSelector
            id="companion-crop-input"
            label={selectedCycle ? 'Selected Crop' : 'Current or Planned Crop'}
            required={needsManualCrop}
            value={cropName}
            onChange={(val) => {
              if (selectedCycle && val !== selectedCycle.cropName) {
                onSelectCycleId('');
              }
              onCropNameChange(val);
            }}
            suggestions={catalog?.companionCrops || []}
            placeholder="e.g., Maize or Tomato"
            errorText={missingMessage}
            helperText={
              selectedCycle
                ? 'Prefilled from your recorded farm crop cycle.'
                : 'Enter a crop for one-time advice or save it to Crop History.'
            }
          />

          <div className="space-y-2">
            <label htmlFor="companion-season-input" className="block text-xs font-semibold text-ink-primary">
              Planting Season <span className="font-normal text-ink-muted">(Optional)</span>
            </label>
            <Input
              id="companion-season-input"
              type="text"
              value={season}
              onChange={(e) => onSeasonChange(e.target.value)}
              placeholder="e.g., Kharif, Rabi"
            />
            {catalog?.seasons && (
              <div className="flex flex-wrap gap-1.5">
                {catalog.seasons.map((s) => (
                  <button
                    key={s}
                    type="button"
                    onClick={() => onSeasonChange(s)}
                    className={`rounded-full border px-2 py-0.5 text-[11px] ${
                      season.trim().toLowerCase() === s.toLowerCase()
                        ? 'border-brand-primary bg-brand-primary text-white'
                        : 'border-border-warm bg-white text-ink-secondary hover:bg-surface-subtle'
                    }`}
                  >
                    {s}
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>

        {!selectedCycle && cropName.trim().length >= 2 && (
          <div className="flex flex-wrap items-center gap-2 pt-1 text-xs">
            <span className="text-ink-muted">Save to Crop History:</span>
            {!activeCycle && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={savingCycle}
                onClick={() => onSaveAsCycle('active')}
              >
                Save as Active Crop
              </Button>
            )}
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={savingCycle}
              onClick={() => onSaveAsCycle('planned')}
            >
              Save as Planned Crop
            </Button>
          </div>
        )}
      </CardContent>
    </Card>
  );
}

export function RotationContextForm({
  cycles,
  catalog,
  currentCrop,
  onCurrentCropChange,
  season,
  onSeasonChange,
  onSaveAsActiveCycle,
  savingCycle,
  missingMessage,
}: {
  cycles: CropCycle[];
  catalog: AdvisorCatalog | null;
  currentCrop: string;
  onCurrentCropChange: (val: string) => void;
  season: string;
  onSeasonChange: (val: string) => void;
  onSaveAsActiveCycle: () => Promise<void>;
  savingCycle: boolean;
  missingMessage: string | null;
}) {
  const activeCycle = cycles.find((c) => c.status === 'active') || null;
  const harvestedCycles = cycles.filter((c) => c.status === 'harvested');
  const plannedCycles = cycles.filter((c) => c.status === 'planned');
  const hasAuthoritativeHistory = Boolean(activeCycle) || harvestedCycles.length > 0;
  const hasConflict = Boolean(
    activeCycle &&
      currentCrop.trim() &&
      currentCrop.trim().toLowerCase() !== activeCycle.cropName.trim().toLowerCase()
  );

  return (
    <Card className="bg-surface-canvas/70">
      <CardContent className="p-4 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Sprout className="h-4 w-4 text-brand-primary" />
            <p className="text-xs font-semibold text-ink-primary">
              Cultivation History & Target Season
            </p>
          </div>
          {hasAuthoritativeHistory ? (
            <Badge variant="success" className="text-[11px]">
              {activeCycle
                ? `Active: ${activeCycle.cropName}`
                : `Last harvested: ${harvestedCycles[0].cropName}`}
            </Badge>
          ) : (
            <Badge variant="warning" className="text-[11px]">
              No active or harvested history yet
            </Badge>
          )}
        </div>

        {(harvestedCycles.length > 0 || plannedCycles.length > 0) && (
          <div className="rounded-xl border border-border-warm bg-white p-3 text-xs space-y-1.5">
            {harvestedCycles.length > 0 && (
              <p className="text-ink-secondary">
                <span className="font-medium text-ink-primary">Harvested history: </span>
                {harvestedCycles.map((c) => c.cropName).join(', ')}
              </p>
            )}
            {plannedCycles.length > 0 && (
              <p className="text-ink-muted">
                <span>Planned (not yet cultivated): </span>
                {plannedCycles.map((c) => c.cropName).join(', ')}
              </p>
            )}
          </div>
        )}

        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          <CropSelector
            id="rotation-crop-input"
            label={activeCycle ? 'Current Active Crop' : 'Current or Last Grown Crop'}
            required={!hasAuthoritativeHistory}
            value={activeCycle ? activeCycle.cropName : currentCrop}
            onChange={(val) => {
              if (!activeCycle) {
                onCurrentCropChange(val);
              }
            }}
            suggestions={activeCycle ? [] : catalog?.rotationCrops || []}
            placeholder="e.g., Maize or Rice"
            errorText={
              hasConflict
                ? `Active crop "${activeCycle?.cropName}" is already recorded. Update it in Crop History if needed.`
                : missingMessage
            }
            helperText={
              activeCycle
                ? 'Locked to your recorded active crop cycle so history stays consistent.'
                : 'Planned crops do not count as cultivated history. Enter your current or last grown crop.'
            }
          />

          <div className="space-y-2">
            <label htmlFor="rotation-season-input" className="block text-xs font-semibold text-ink-primary">
              Target Next Planting Season <span className="font-normal text-ink-muted">(Optional)</span>
            </label>
            <Input
              id="rotation-season-input"
              type="text"
              value={season}
              onChange={(e) => onSeasonChange(e.target.value)}
              placeholder="e.g., Rabi or Kharif"
            />
            {catalog?.seasons && (
              <div className="flex flex-wrap gap-1.5">
                {catalog.seasons.map((s) => (
                  <button
                    key={s}
                    type="button"
                    onClick={() => onSeasonChange(s)}
                    className={`rounded-full border px-2 py-0.5 text-[11px] ${
                      season.trim().toLowerCase() === s.toLowerCase()
                        ? 'border-brand-primary bg-brand-primary text-white'
                        : 'border-border-warm bg-white text-ink-secondary hover:bg-surface-subtle'
                    }`}
                  >
                    {s}
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>

        {!activeCycle && currentCrop.trim().length >= 2 && (
          <div className="flex items-center gap-2 text-xs">
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={savingCycle}
              onClick={onSaveAsActiveCycle}
            >
              <CheckCircle2 className="h-3.5 w-3.5" />
              <span>Save &quot;{currentCrop.trim()}&quot; as Active Crop</span>
            </Button>
          </div>
        )}
      </CardContent>
    </Card>
  );
}

export function SoilRestorationContextForm({
  catalog,
  focusArea,
  onFocusAreaChange,
}: {
  catalog: AdvisorCatalog | null;
  focusArea: string;
  onFocusAreaChange: (val: string) => void;
}) {
  return (
    <Card className="bg-surface-canvas/70">
      <CardContent className="p-4 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <label htmlFor="restoration-focus-input" className="text-xs font-semibold text-ink-primary">
            Observed Soil Concern <span className="font-normal text-ink-muted">(Optional)</span>
          </label>
          <span className="text-[11px] text-ink-muted">
            Uses Farm Intelligence automatically
          </span>
        </div>

        <Input
          id="restoration-focus-input"
          type="text"
          value={focusArea}
          onChange={(e) => onFocusAreaChange(e.target.value)}
          placeholder="Optional: e.g., surface_moisture, erosion_slope, bare_soil"
        />

        {catalog?.restorationFocusAreas && (
          <div className="flex flex-wrap gap-1.5">
            {catalog.restorationFocusAreas.map((item) => {
              const active = focusArea.trim().toLowerCase() === item.value.toLowerCase();
              return (
                <button
                  key={item.value}
                  type="button"
                  onClick={() => onFocusAreaChange(active ? '' : item.value)}
                  className={`rounded-full border px-2.5 py-0.5 text-[11px] font-medium transition-colors ${
                    active
                      ? 'border-brand-primary bg-brand-primary text-white'
                      : 'border-border-warm bg-white text-ink-secondary hover:bg-surface-subtle'
                  }`}
                >
                  {item.label}
                </button>
              );
            })}
          </div>
        )}
      </CardContent>
    </Card>
  );
}

export function SoilHealthContextNote() {
  return (
    <div className="flex items-start gap-2.5 rounded-xl border border-border-warm bg-surface-canvas px-4 py-3 text-xs text-ink-secondary">
      <Info className="h-4 w-4 text-brand-primary shrink-0 mt-0.5" />
      <p>
        Soil Health Advisor uses your latest <strong>Shared Farm Intelligence</strong> snapshot
        directly — no crop entry is required.
      </p>
    </div>
  );
}
