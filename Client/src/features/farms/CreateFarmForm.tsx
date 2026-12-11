'use client';

import React, { useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { AlertTriangle, ArrowRight, Loader2, MapPin, Navigation, RefreshCw } from 'lucide-react';
import { farmsService } from '@/services/farms.service';
import { useGeolocation } from '@/hooks/useGeolocation';
import { savePendingGpsForFarm } from '@/lib/gpsSession';
import { ErrorBanner } from '@/components/FeedbackStates';
import { PageBreadcrumb } from '@/components/ui/breadcrumb';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Button } from '@/components/ui/button';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { CreateFarmStepper } from './CreateFarmStepper';

const createFarmSchema = z.object({
  name: z
    .string()
    .trim()
    .min(2, 'Farm name must be at least 2 characters')
    .max(120, 'Farm name cannot exceed 120 characters'),
  description: z
    .string()
    .trim()
    .max(1000, 'Description cannot exceed 1000 characters')
    .optional(),
});

type CreateFarmFormValues = z.infer<typeof createFarmSchema>;

export function CreateFarmForm() {
  const router = useRouter();
  const geo = useGeolocation();
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [creatingFarm, setCreatingFarm] = useState(false);
  const [pendingValues, setPendingValues] = useState<CreateFarmFormValues | null>(null);

  // Synchronous guards prevent duplicate farm creation on rapid double-clicks or navigation retries
  const inFlightActionRef = useRef(false);
  const createdFarmIdRef = useRef<string | null>(null);

  const {
    register,
    handleSubmit,
    formState: { errors },
  } = useForm<CreateFarmFormValues>({
    resolver: zodResolver(createFarmSchema),
    defaultValues: {
      name: '',
      description: '',
    },
  });

  const createFarmAndNavigate = async (
    values: CreateFarmFormValues,
    coords?: { latitude: number; longitude: number; accuracyMeters: number } | null
  ) => {
    try {
      setCreatingFarm(true);
      setSubmitError(null);

      let farmId = createdFarmIdRef.current;
      if (!farmId) {
        const farm = await farmsService.createFarm({
          name: values.name,
          description: values.description || '',
        });
        farmId = farm._id;
        createdFarmIdRef.current = farmId;
      }

      if (coords) {
        savePendingGpsForFarm(farmId, coords);
        router.push(`/farms/${farmId}/map`);
      } else {
        router.push(`/farms/${farmId}/map?manual=1`);
      }
    } catch (err) {
      setSubmitError(
        err instanceof Error ? err.message : 'Unable to create farm. Please try again.'
      );
      setCreatingFarm(false);
    }
  };

  const onSubmit = async (values: CreateFarmFormValues) => {
    if (inFlightActionRef.current || geo.status === 'requesting' || creatingFarm) return;
    inFlightActionRef.current = true;
    try {
      setSubmitError(null);
      setPendingValues(values);

      const coords = await geo.requestLocation();
      if (coords) {
        await createFarmAndNavigate(values, coords);
      }
    } finally {
      inFlightActionRef.current = false;
    }
  };

  const handleRetryLocation = async () => {
    if (!pendingValues || inFlightActionRef.current || geo.status === 'requesting' || creatingFarm) {
      return;
    }
    inFlightActionRef.current = true;
    try {
      const coords = await geo.requestLocation();
      if (coords) {
        await createFarmAndNavigate(pendingValues, coords);
      }
    } finally {
      inFlightActionRef.current = false;
    }
  };

  const handleContinueManually = async () => {
    if (!pendingValues || inFlightActionRef.current || creatingFarm) return;
    inFlightActionRef.current = true;
    try {
      await createFarmAndNavigate(pendingValues, null);
    } finally {
      inFlightActionRef.current = false;
    }
  };

  const isBusy = geo.status === 'requesting' || creatingFarm;

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <PageBreadcrumb
        items={[
          { label: 'My Farms', href: '/farms' },
          { label: 'Create Farm' },
        ]}
      />

      <CreateFarmStepper currentStep={1} />

      <Card>
        <CardHeader>
          <CardTitle className="text-xl">Step 1 — Farm Information</CardTitle>
          <CardDescription>
            Name your farm area and add optional notes before marking its boundary on the satellite map.
          </CardDescription>
        </CardHeader>

        <CardContent>
          <form onSubmit={handleSubmit(onSubmit)} className="space-y-5">
            <div className="space-y-1.5">
              <label htmlFor="farm-name" className="block text-sm font-medium text-ink-primary">
                Farm Name <span className="text-red-600">*</span>
              </label>
              <Input
                id="farm-name"
                type="text"
                placeholder="e.g., Sabarmati East Field"
                {...register('name')}
              />
              <p className="text-xs text-ink-muted">
                Identifies your geographical analysis area — not a legal land ownership record.
              </p>
              {errors.name && (
                <p className="text-xs text-red-700">{errors.name.message}</p>
              )}
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="farm-description"
                className="block text-sm font-medium text-ink-primary"
              >
                Notes & Land Context{' '}
                <span className="text-xs font-normal text-ink-muted">(Optional)</span>
              </label>
              <Textarea
                id="farm-description"
                rows={3}
                placeholder="Add notes about crops, irrigation, soil observations, or nearby landmarks..."
                {...register('description')}
              />
              {errors.description && (
                <p className="text-xs text-red-700">{errors.description.message}</p>
              )}
            </div>

            <Alert>
              <Navigation className="h-4 w-4" />
              <AlertTitle>GPS Positioning on Start Mapping</AlertTitle>
              <AlertDescription className="text-xs text-ink-secondary">
                When you click <strong>Start Mapping</strong>, we will ask for your device GPS
                location only to center the satellite map near your field. You will manually draw
                and confirm your exact farm boundary.
              </AlertDescription>
            </Alert>

            {geo.status === 'requesting' && (
              <Alert>
                <Loader2 className="h-4 w-4 animate-spin" />
                <AlertTitle>Retrieving your GPS location...</AlertTitle>
                <AlertDescription className="text-xs text-ink-secondary">
                  Please allow location access in your browser if prompted.
                </AlertDescription>
              </Alert>
            )}

            {geo.errorMessage && pendingValues && (
              <Alert variant="warning">
                <AlertTriangle className="h-4 w-4" />
                <AlertTitle>GPS Location Unavailable</AlertTitle>
                <AlertDescription className="space-y-3 text-xs">
                  <p>{geo.errorMessage}</p>
                  <div className="flex flex-wrap gap-2">
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={isBusy}
                      onClick={handleRetryLocation}
                      className="bg-white"
                    >
                      <RefreshCw className="h-3.5 w-3.5" />
                      <span>Retry Location</span>
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      disabled={isBusy}
                      onClick={handleContinueManually}
                    >
                      <MapPin className="h-3.5 w-3.5" />
                      <span>Continue Manually</span>
                    </Button>
                  </div>
                </AlertDescription>
              </Alert>
            )}

            {submitError && <ErrorBanner message={submitError} />}

            <div className="flex flex-col-reverse gap-3 border-t border-border-warm pt-4 sm:flex-row sm:justify-end">
              <Button asChild variant="outline">
                <Link href="/farms">Cancel</Link>
              </Button>
              <Button type="submit" disabled={isBusy}>
                {isBusy && <Loader2 className="h-4 w-4 animate-spin" />}
                <span>
                  {geo.status === 'requesting'
                    ? 'Getting GPS Location...'
                    : creatingFarm
                    ? 'Opening Map...'
                    : 'Start Mapping'}
                </span>
                {!isBusy && <ArrowRight className="h-4 w-4" />}
              </Button>
            </div>
          </form>
        </CardContent>
      </Card>
    </div>
  );
}
