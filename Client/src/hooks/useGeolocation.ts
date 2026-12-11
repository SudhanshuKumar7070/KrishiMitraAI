'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { appConfig } from '@/lib/config';

export type GeolocationStatus =
  | 'idle'
  | 'requesting'
  | 'granted'
  | 'denied'
  | 'timeout'
  | 'unavailable'
  | 'error';

export interface GeolocationCoords {
  latitude: number;
  longitude: number;
  accuracyMeters: number;
}

export interface GeolocationState {
  latitude: number | null;
  longitude: number | null;
  accuracyMeters: number | null;
  isPoorAccuracy: boolean;
  status: GeolocationStatus;
  errorMessage: string | null;
}

export const POOR_ACCURACY_THRESHOLD_METERS = appConfig.gpsPoorAccuracyThresholdMeters;

export function classifyGeolocationError(err: { code?: number } | null | undefined): {
  status: GeolocationStatus;
  errorMessage: string;
} {
  if (!err || typeof err.code !== 'number') {
    return {
      status: 'error',
      errorMessage:
        'Unable to determine your GPS location. You can retry or position the map manually.',
    };
  }

  // GeolocationPositionError codes: 1 = PERMISSION_DENIED, 2 = POSITION_UNAVAILABLE, 3 = TIMEOUT
  if (err.code === 1) {
    return {
      status: 'denied',
      errorMessage:
        'Location permission is required for automatic map positioning. You can retry or position the map manually.',
    };
  }
  if (err.code === 2) {
    return {
      status: 'unavailable',
      errorMessage:
        'Your device could not determine a GPS position right now. You can retry or position the map manually.',
    };
  }
  if (err.code === 3) {
    return {
      status: 'timeout',
      errorMessage:
        'GPS request timed out before a fix was obtained. Please retry or position the map manually.',
    };
  }

  return {
    status: 'error',
    errorMessage:
      'Unable to determine your GPS location. You can retry or position the map manually.',
  };
}

export function useGeolocation() {
  const [state, setState] = useState<GeolocationState>({
    latitude: null,
    longitude: null,
    accuracyMeters: null,
    isPoorAccuracy: false,
    status: 'idle',
    errorMessage: null,
  });

  const inFlightPromiseRef = useRef<Promise<GeolocationCoords | null> | null>(null);
  const requestSeqRef = useRef(0);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const requestLocation = useCallback((): Promise<GeolocationCoords | null> => {
    if (inFlightPromiseRef.current) {
      return inFlightPromiseRef.current;
    }

    if (typeof window === 'undefined' || typeof navigator === 'undefined' || !('geolocation' in navigator)) {
      if (mountedRef.current) {
        setState((prev) => ({
          ...prev,
          status: 'unavailable',
          errorMessage:
            'Geolocation is not supported by your browser. You can still position the map manually.',
        }));
      }
      return Promise.resolve(null);
    }

    const requestId = ++requestSeqRef.current;

    if (mountedRef.current) {
      setState((prev) => ({
        ...prev,
        status: 'requesting',
        errorMessage: null,
      }));
    }

    const promise = new Promise<GeolocationCoords | null>((resolve) => {
      navigator.geolocation.getCurrentPosition(
        (position) => {
          inFlightPromiseRef.current = null;
          if (!mountedRef.current || requestId !== requestSeqRef.current) {
            resolve(null);
            return;
          }

          const accuracyMeters = Math.round(position.coords.accuracy);
          const coords: GeolocationCoords = {
            latitude: position.coords.latitude,
            longitude: position.coords.longitude,
            accuracyMeters,
          };

          setState({
            ...coords,
            isPoorAccuracy: accuracyMeters > POOR_ACCURACY_THRESHOLD_METERS,
            status: 'granted',
            errorMessage: null,
          });
          resolve(coords);
        },
        (err) => {
          inFlightPromiseRef.current = null;
          if (!mountedRef.current || requestId !== requestSeqRef.current) {
            resolve(null);
            return;
          }

          const classified = classifyGeolocationError(err);
          setState((prev) => ({
            ...prev,
            status: classified.status,
            errorMessage: classified.errorMessage,
          }));
          resolve(null);
        },
        {
          enableHighAccuracy: true,
          timeout: 12000,
          maximumAge: 0,
        }
      );
    });

    inFlightPromiseRef.current = promise;
    return promise;
  }, []);

  const clearError = useCallback(() => {
    setState((prev) => ({
      ...prev,
      errorMessage: null,
      status: prev.latitude !== null ? 'granted' : 'idle',
    }));
  }, []);

  return {
    ...state,
    requestLocation,
    clearError,
  };
}
