'use client';

import React, { useEffect, useRef } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import '@geoman-io/leaflet-geoman-free';
import '@geoman-io/leaflet-geoman-free/dist/leaflet-geoman.css';
import { appConfig } from '@/lib/config';
import type { GeoJsonPolygon } from '@/types/farm';

export type MapInteractionMode = 'draw' | 'edit' | 'idle';

interface LeafletMapCanvasProps {
  polygon: GeoJsonPolygon | null;
  mode: MapInteractionMode;
  centerTarget: { lat: number; lng: number; zoom?: number; nonce: number } | null;
  gpsMarker: { lat: number; lng: number; accuracyMeters?: number | null } | null;
  searchMarker?: { lat: number; lng: number; label: string } | null;
  onPolygonChange: (nextPolygon: GeoJsonPolygon | null) => void;
  onModeChange: (mode: MapInteractionMode) => void;
}

function normalizePolygonGeoJson(featureGeoJson: GeoJSON.Feature): GeoJsonPolygon | null {
  if (featureGeoJson.geometry?.type !== 'Polygon') return null;
  const coords = featureGeoJson.geometry.coordinates;
  if (!coords || !coords[0] || coords[0].length < 4) return null;

  // Ensure closed ring and [lng, lat] numeric pairs
  const ring = coords[0].map((pt) => [Number(pt[0]), Number(pt[1])]);
  const first = ring[0];
  const last = ring[ring.length - 1];
  if (first[0] !== last[0] || first[1] !== last[1]) {
    ring.push([first[0], first[1]]);
  }

  return {
    type: 'Polygon',
    coordinates: [ring],
  };
}

export default function LeafletMapCanvas({
  polygon,
  mode,
  centerTarget,
  gpsMarker,
  searchMarker = null,
  onPolygonChange,
  onModeChange,
}: LeafletMapCanvasProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const activeLayerRef = useRef<L.Polygon | null>(null);
  const gpsLayerRef = useRef<L.LayerGroup | null>(null);
  const searchLayerRef = useRef<L.LayerGroup | null>(null);
  const lastCenteredNonceRef = useRef<number | null>(null);
  const initialCenterTargetRef = useRef(centerTarget);
  const onPolygonChangeRef = useRef(onPolygonChange);
  const onModeChangeRef = useRef(onModeChange);
  const suppressSyncRef = useRef(false);

  onPolygonChangeRef.current = onPolygonChange;
  onModeChangeRef.current = onModeChange;

  // Initialize Leaflet map and Geoman once
  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;

    const initialTarget = initialCenterTargetRef.current;
    const initialCenter: [number, number] = initialTarget
      ? [initialTarget.lat, initialTarget.lng]
      : [20, 0];
    const initialZoom = initialTarget ? initialTarget.zoom || 17 : 2;
    if (initialTarget) {
      lastCenteredNonceRef.current = initialTarget.nonce;
    }

    const map = L.map(containerRef.current, {
      center: initialCenter,
      zoom: initialZoom,
      zoomControl: true,
    });

    L.tileLayer(appConfig.mapTileUrl, {
      attribution: appConfig.mapAttribution,
      maxZoom: 20,
    }).addTo(map);

    L.control.scale({ imperial: false, position: 'bottomleft' }).addTo(map);

    gpsLayerRef.current = L.layerGroup().addTo(map);
    searchLayerRef.current = L.layerGroup().addTo(map);

    // Configure Geoman global styling
    map.pm.setGlobalOptions({
      allowSelfIntersection: false,
      snappable: true,
      snapDistance: 15,
      templineStyle: { color: '#2D6A4F', weight: 2 },
      hintlineStyle: { color: '#52B788', dashArray: [5, 5], weight: 2 },
      pathOptions: {
        color: '#2D6A4F',
        fillColor: '#52B788',
        fillOpacity: 0.3,
        weight: 2.5,
      },
    });

    const attachEditListeners = (layer: L.Polygon) => {
      const emitUpdated = () => {
        const geo = normalizePolygonGeoJson(layer.toGeoJSON());
        suppressSyncRef.current = true;
        onPolygonChangeRef.current(geo);
      };

      layer.on('pm:edit', emitUpdated);
      layer.on('pm:markerdragend', emitUpdated);
      layer.on('pm:vertexadded', emitUpdated);
      layer.on('pm:vertexremoved', emitUpdated);
    };

    map.on('pm:create', (e) => {
      if (activeLayerRef.current) {
        map.removeLayer(activeLayerRef.current);
      }
      const createdLayer = e.layer as L.Polygon;
      activeLayerRef.current = createdLayer;
      attachEditListeners(createdLayer);

      const geo = normalizePolygonGeoJson(createdLayer.toGeoJSON());
      suppressSyncRef.current = true;
      onPolygonChangeRef.current(geo);
      onModeChangeRef.current('edit');
    });

    mapRef.current = map;

    return () => {
      map.remove();
      mapRef.current = null;
      activeLayerRef.current = null;
      gpsLayerRef.current = null;
      searchLayerRef.current = null;
    };
  }, []);

  // Sync external polygon prop (initial load, undo/redo, clear) into Leaflet
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    if (suppressSyncRef.current) {
      suppressSyncRef.current = false;
      return;
    }

    if (activeLayerRef.current) {
      activeLayerRef.current.pm?.disable();
      map.removeLayer(activeLayerRef.current);
      activeLayerRef.current = null;
    }

    if (polygon && polygon.coordinates?.[0]?.length >= 4) {
      const latLngs = polygon.coordinates[0].map(([lng, lat]) => [lat, lng] as [number, number]);
      const layer = L.polygon(latLngs, {
        color: '#2D6A4F',
        fillColor: '#52B788',
        fillOpacity: 0.3,
        weight: 2.5,
      }).addTo(map);

      const emitUpdated = () => {
        const geo = normalizePolygonGeoJson(layer.toGeoJSON());
        suppressSyncRef.current = true;
        onPolygonChangeRef.current(geo);
      };

      layer.on('pm:edit', emitUpdated);
      layer.on('pm:markerdragend', emitUpdated);
      layer.on('pm:vertexadded', emitUpdated);
      layer.on('pm:vertexremoved', emitUpdated);

      activeLayerRef.current = layer;

      if (mode === 'edit') {
        layer.pm.enable({ allowSelfIntersection: false });
      }
    }
  }, [polygon, mode]);

  // Sync interaction mode (draw / edit / idle)
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    if (mode === 'draw') {
      if (activeLayerRef.current) {
        activeLayerRef.current.pm?.disable();
      }
      map.pm.enableDraw('Polygon', {
        snappable: true,
        allowSelfIntersection: false,
        finishOn: 'dblclick',
      });
    } else if (mode === 'edit') {
      map.pm.disableDraw('Polygon');
      if (activeLayerRef.current) {
        activeLayerRef.current.pm.enable({ allowSelfIntersection: false });
      }
    } else {
      map.pm.disableDraw('Polygon');
      if (activeLayerRef.current) {
        activeLayerRef.current.pm?.disable();
      }
    }
  }, [mode]);

  // Center map on target (GPS or existing farm polygon) only when nonce changes
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !centerTarget) return;
    if (lastCenteredNonceRef.current === centerTarget.nonce) return;
    lastCenteredNonceRef.current = centerTarget.nonce;
    map.setView([centerTarget.lat, centerTarget.lng], centerTarget.zoom || 17, {
      animate: true,
    });
  }, [centerTarget]);

  // Render GPS location marker & accuracy circle
  useEffect(() => {
    const group = gpsLayerRef.current;
    if (!group) return;
    group.clearLayers();

    if (gpsMarker) {
      const marker = L.circleMarker([gpsMarker.lat, gpsMarker.lng], {
        radius: 7,
        color: '#FFFFFF',
        weight: 2,
        fillColor: '#1D4ED8',
        fillOpacity: 1,
      }).addTo(group);
      marker.bindTooltip('Your current GPS position', { direction: 'top' });

      if (gpsMarker.accuracyMeters && gpsMarker.accuracyMeters > 0) {
        L.circle([gpsMarker.lat, gpsMarker.lng], {
          radius: Math.min(gpsMarker.accuracyMeters, 500),
          color: '#2563EB',
          weight: 1,
          fillColor: '#3B82F6',
          fillOpacity: 0.12,
        }).addTo(group);
      }
    }
  }, [gpsMarker]);

  // Render searched location marker (distinct from current GPS marker)
  useEffect(() => {
    const group = searchLayerRef.current;
    if (!group) return;
    group.clearLayers();

    if (searchMarker) {
      const marker = L.circleMarker([searchMarker.lat, searchMarker.lng], {
        radius: 7,
        color: '#FFFFFF',
        weight: 2,
        fillColor: '#D97706',
        fillOpacity: 1,
      }).addTo(group);
      marker.bindTooltip(`Searched area: ${searchMarker.label}`, { direction: 'top' });
    }
  }, [searchMarker]);

  return <div ref={containerRef} className="h-full w-full min-h-[460px]" />;
}

