import React, { useEffect, useRef, useState } from 'react';
import {
  AdvancedMarker,
  InfoWindow,
  Map as GoogleMapView,
  Pin,
  useAdvancedMarkerRef,
  useMap,
  useMapsLibrary,
} from '@vis.gl/react-google-maps';
import { AlertTriangle, Truck } from 'lucide-react';
import type { Complaint, RouteOptimizationResult, Vehicle, Zone } from '../types.ts';

interface MapsCanvasProps {
  center?: { lat: number; lng: number };
  zoom?: number;
  complaints?: Complaint[];
  vehicles?: Vehicle[];
  zones?: Zone[];
  showZones?: boolean;
  showVehicles?: boolean;
  showComplaints?: boolean;
  selectedPin?: { lat: number; lng: number } | null;
  onPickLocation?: (coords: { lat: number; lng: number }) => void;
  activeRoute?: RouteOptimizationResult | null;
  onSelectComplaint?: (complaint: Complaint) => void;
  focusCoords?: { lat: number; lng: number } | null;
  heightClass?: string;
}

function ComplaintPinMarker({
  complaint,
  onSelect,
}: {
  complaint: Complaint;
  onSelect?: (c: Complaint) => void;
}) {
  const [open, setOpen] = useState(false);
  const [markerRef, marker] = useAdvancedMarkerRef();

  const colors =
    complaint.status === 'Collected'
      ? { bg: '#059669', border: '#065F46', glyph: '#ECFDF5' }
      : complaint.severity === 'Critical'
        ? { bg: '#DC2626', border: '#991B1B', glyph: '#FEF2F2' }
        : complaint.severity === 'High'
          ? { bg: '#D97706', border: '#92400E', glyph: '#FFFBEB' }
          : { bg: '#2563EB', border: '#1E40AF', glyph: '#EFF6FF' };

  return (
    <>
      <AdvancedMarker
        ref={markerRef}
        position={{ lat: complaint.lat, lng: complaint.lng }}
        title={`${complaint.trackingCode} · ${complaint.category}`}
        onClick={() => setOpen(true)}
      >
        <Pin
          background={colors.bg}
          borderColor={colors.border}
          glyphColor={colors.glyph}
          scale={complaint.severity === 'Critical' && complaint.status !== 'Collected' ? 1.15 : 0.95}
        />
      </AdvancedMarker>
      {open && marker && (
        <InfoWindow anchor={marker} maxWidth={270} onCloseClick={() => setOpen(false)}>
          <div className="p-1 text-slate-900 space-y-1.5">
            <div className="flex items-center justify-between gap-2 text-xs">
              <span className="font-mono font-semibold text-slate-900">{complaint.trackingCode}</span>
              <span className="font-medium text-slate-600">{complaint.status}</span>
            </div>
            <div className="text-sm font-semibold leading-snug">{complaint.category}</div>
            <div className="text-xs text-slate-600">{complaint.address}</div>
            <div className="text-xs text-slate-500 tabular-nums">
              {complaint.severity} · {complaint.estimatedVolumeKg} kg · Risk {complaint.overflowRiskScore}/100
            </div>
            {onSelect && (
              <button
                type="button"
                onClick={() => {
                  setOpen(false);
                  onSelect(complaint);
                }}
                className="mt-1 w-full rounded bg-slate-900 px-2.5 py-1.5 text-xs font-medium text-white hover:bg-slate-800 transition-colors"
              >
                Inspect Ticket
              </button>
            )}
          </div>
        </InfoWindow>
      )}
    </>
  );
}

function VehiclePinMarker({ vehicle }: { vehicle: Vehicle }) {
  const [open, setOpen] = useState(false);
  const [markerRef, marker] = useAdvancedMarkerRef();

  const isBreakdown = vehicle.status === 'Breakdown';
  const loadPct = Math.round((vehicle.currentLoadKg / Math.max(1, vehicle.capacityKg)) * 100);

  return (
    <>
      <AdvancedMarker
        ref={markerRef}
        position={{ lat: vehicle.lat, lng: vehicle.lng }}
        title={`${vehicle.code} (${vehicle.status})`}
        onClick={() => setOpen(true)}
      >
        <div
          className={`flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-mono font-semibold shadow-sm border cursor-pointer ${
            isBreakdown
              ? 'bg-red-700 text-white border-red-900'
              : vehicle.status === 'Collecting'
                ? 'bg-emerald-700 text-white border-emerald-900'
                : vehicle.status === 'En Route'
                  ? 'bg-slate-900 text-white border-slate-700'
                  : 'bg-white text-slate-800 border-slate-300'
          }`}
        >
          {isBreakdown ? <AlertTriangle className="w-3 h-3" /> : <Truck className="w-3 h-3" />}
          <span>{vehicle.code.replace('WW-', '')}</span>
        </div>
      </AdvancedMarker>
      {open && marker && (
        <InfoWindow anchor={marker} maxWidth={240} onCloseClick={() => setOpen(false)}>
          <div className="p-1 text-slate-900 space-y-1">
            <div className="font-mono text-xs font-semibold">{vehicle.code}</div>
            <div className="text-sm font-semibold">{vehicle.name}</div>
            <div className="text-xs text-slate-600">
              Driver: {vehicle.driverName} · {vehicle.type}
            </div>
            <div className="text-xs text-slate-700 tabular-nums">
              Status: <span className="font-medium">{vehicle.status}</span> · Load {loadPct}% (
              {vehicle.currentLoadKg} kg)
            </div>
            {vehicle.breakdownNote && (
              <div className="text-xs text-red-700 font-medium">{vehicle.breakdownNote}</div>
            )}
          </div>
        </InfoWindow>
      )}
    </>
  );
}

function ZonePriorityMarker({ zone }: { zone: Zone }) {
  const [open, setOpen] = useState(false);
  const [markerRef, marker] = useAdvancedMarkerRef();

  const colorClass =
    zone.riskTier === 'Critical'
      ? 'bg-red-50/95 text-red-900 border-red-400'
      : zone.riskTier === 'Elevated'
        ? 'bg-amber-50/95 text-amber-900 border-amber-400'
        : 'bg-emerald-50/95 text-emerald-900 border-emerald-400';

  return (
    <>
      <AdvancedMarker
        ref={markerRef}
        position={{ lat: zone.centerLat, lng: zone.centerLng }}
        title={`${zone.name} — Priority ${zone.priorityScore}/100`}
        onClick={() => setOpen(true)}
      >
        <div
          className={`rounded-md border px-2 py-0.5 text-[11px] font-mono font-semibold shadow-sm cursor-pointer tabular-nums ${colorClass}`}
        >
          {zone.id} · {zone.priorityScore}
        </div>
      </AdvancedMarker>
      {open && marker && (
        <InfoWindow anchor={marker} maxWidth={260} onCloseClick={() => setOpen(false)}>
          <div className="p-1 text-slate-900 space-y-1">
            <div className="text-xs font-mono text-slate-500">
              {zone.id} · {zone.district}
            </div>
            <div className="text-sm font-semibold">{zone.name}</div>
            <div className="text-xs font-medium tabular-nums">
              Priority {zone.priorityScore}/100 · {zone.riskTier} · Overflow in {zone.predictedOverflowHours}h
            </div>
            <p className="text-xs text-slate-600 leading-relaxed">{zone.aiRationale}</p>
          </div>
        </InfoWindow>
      )}
    </>
  );
}

function RoutePolylineLayer({ routePlan }: { routePlan: RouteOptimizationResult | null | undefined }) {
  const map = useMap();
  const routesLib = useMapsLibrary('routes');
  const polylinesRef = useRef<google.maps.Polyline[]>([]);

  useEffect(() => {
    polylinesRef.current.forEach((p) => p.setMap(null));
    polylinesRef.current = [];

    if (!map || !routesLib || !routePlan || routePlan.orderedStops.length === 0) {
      return;
    }

    let cancelled = false;

    const intermediates = routePlan.orderedStops.map((s) => ({
      location: { lat: s.lat, lng: s.lng },
    }));

    const request = {
      origin: { lat: routePlan.origin.lat, lng: routePlan.origin.lng },
      destination: { lat: routePlan.destination.lat, lng: routePlan.destination.lng },
      intermediates,
      travelMode: 'DRIVING',
      fields: ['path', 'distanceMeters', 'durationMillis', 'viewport', 'legs'],
    };

    (routesLib.Route as any)
      .computeRoutes(request)
      .then(({ routes }: { routes: any[] }) => {
        if (cancelled || !routes || routes.length === 0) return;
        const primaryRoute = routes[0];
        const newPolylines: google.maps.Polyline[] = primaryRoute.createPolylines();
        newPolylines.forEach((poly) => {
          poly.setOptions({
            strokeColor: '#059669',
            strokeWeight: 5,
            strokeOpacity: 0.9,
          });
          poly.setMap(map);
        });
        polylinesRef.current = newPolylines;
        if (primaryRoute.viewport) {
          map.fitBounds(primaryRoute.viewport);
        }
      })
      .catch((err: unknown) => {
        const msg = String((err as Error)?.message ?? err);
        if (msg.includes('RESOURCE_EXHAUSTED') || msg.includes('OVER_QUERY_LIMIT') || msg.includes('429')) {
          window.dispatchEvent(new CustomEvent('gmp-quota-exceeded'));
        }
        // Fallback geodesic polyline so route visualization never fails silently
        if (!cancelled && map && typeof google !== 'undefined' && google.maps) {
          const fallbackPath = [
            { lat: routePlan.origin.lat, lng: routePlan.origin.lng },
            ...routePlan.orderedStops.map((s) => ({ lat: s.lat, lng: s.lng })),
            { lat: routePlan.destination.lat, lng: routePlan.destination.lng },
          ];
          const poly = new google.maps.Polyline({
            path: fallbackPath,
            geodesic: true,
            strokeColor: '#059669',
            strokeOpacity: 0.85,
            strokeWeight: 4,
            map,
          });
          polylinesRef.current = [poly];
        }
      });

    return () => {
      cancelled = true;
      polylinesRef.current.forEach((p) => p.setMap(null));
      polylinesRef.current = [];
    };
  }, [map, routesLib, routePlan]);

  return null;
}

function MapCameraController({ focusCoords }: { focusCoords?: { lat: number; lng: number } | null }) {
  const map = useMap();
  useEffect(() => {
    if (!map || !focusCoords) return;
    map.panTo(focusCoords);
    map.setZoom(15);
  }, [map, focusCoords]);
  return null;
}

export function MapsCanvas({
  center = { lat: 37.7793, lng: -122.4115 },
  zoom = 13,
  complaints = [],
  vehicles = [],
  zones = [],
  showZones = false,
  showVehicles = true,
  showComplaints = true,
  selectedPin = null,
  onPickLocation,
  activeRoute = null,
  onSelectComplaint,
  focusCoords = null,
  heightClass = 'h-[540px]',
}: MapsCanvasProps) {
  return (
    <div className={`w-full overflow-hidden rounded-xl border border-slate-200 bg-slate-100 ${heightClass}`}>
      <GoogleMapView
        mapId="DEMO_MAP_ID"
        defaultCenter={center}
        defaultZoom={zoom}
        gestureHandling="greedy"
        mapTypeControl={false}
        streetViewControl={false}
        internalUsageAttributionIds={['gmp_mcp_codeassist_v1_aistudio']}
        onClick={(e) => {
          if (onPickLocation && e.detail.latLng) {
            onPickLocation({ lat: e.detail.latLng.lat, lng: e.detail.latLng.lng });
          }
        }}
        style={{ width: '100%', height: '100%' }}
      >
        <MapCameraController focusCoords={focusCoords} />
        <RoutePolylineLayer routePlan={activeRoute} />

        {showZones && zones.map((z) => <ZonePriorityMarker key={z.id} zone={z} />)}

        {showComplaints &&
          complaints.map((c) => (
            <ComplaintPinMarker key={c.id} complaint={c} onSelect={onSelectComplaint} />
          ))}

        {showVehicles && vehicles.map((v) => <VehiclePinMarker key={v.id} vehicle={v} />)}

        {selectedPin && (
          <AdvancedMarker position={selectedPin} title="Tagged Waste Location">
            <Pin background="#059669" borderColor="#064E3B" glyphColor="#FFFFFF" scale={1.2} />
          </AdvancedMarker>
        )}
      </GoogleMapView>
    </div>
  );
}
