'use client';

import React, { useEffect, useRef } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { appConfig } from '@/lib/config';
import type { GeoJsonPolygon } from '@/types/farm';

interface ReadOnlyBoundaryMapProps {
  geometry: GeoJsonPolygon | null;
  heightClass?: string;
}

export default function ReadOnlyBoundaryMap({
  geometry,
  heightClass = 'h-72',
}: ReadOnlyBoundaryMapProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);

  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;

    const map = L.map(containerRef.current, {
      center: appConfig.defaultMapCenter,
      zoom: appConfig.defaultMapZoom,
      zoomControl: true,
      scrollWheelZoom: false,
    });

    L.tileLayer(appConfig.mapTileUrl, {
      attribution: appConfig.mapAttribution,
      maxZoom: 20,
    }).addTo(map);

    L.control.scale({ imperial: false, position: 'bottomleft' }).addTo(map);

    if (geometry && geometry.coordinates?.[0]?.length >= 4) {
      const latLngs = geometry.coordinates[0].map(([lng, lat]) => [lat, lng] as [number, number]);
      const poly = L.polygon(latLngs, {
        color: '#2D6A4F',
        fillColor: '#52B788',
        fillOpacity: 0.35,
        weight: 2.5,
      }).addTo(map);

      map.fitBounds(poly.getBounds(), { padding: [36, 36], maxZoom: 18 });
    }

    mapRef.current = map;

    return () => {
      map.remove();
      mapRef.current = null;
    };
  }, [geometry]);

  return <div ref={containerRef} className={`w-full rounded-lg overflow-hidden ${heightClass}`} />;
}

