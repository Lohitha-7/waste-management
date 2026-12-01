import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Camera,
  CheckCircle2,
  Navigation,
  Pause,
  Play,
  Route,
  Truck,
  Users,
} from 'lucide-react';
import type {
  AuthUser,
  Complaint,
  RouteOptimizationResult,
  Vehicle,
  Worker,
  Zone,
} from '../types.ts';
import { MapsCanvas } from './MapsCanvas.tsx';

interface FleetAndRouteViewProps {
  currentUser: AuthUser;
  authToken: string | null;
  vehicles: Vehicle[];
  workers: Worker[];
  complaints: Complaint[];
  zones: Zone[];
  activeRoute: RouteOptimizationResult | null;
  onSetActiveRoute: (plan: RouteOptimizationResult | null) => void;
  onRefresh: () => Promise<void>;
}

export function FleetAndRouteView({
  currentUser,
  authToken,
  vehicles,
  workers,
  complaints,
  zones,
  activeRoute,
  onSetActiveRoute,
  onRefresh,
}: FleetAndRouteViewProps) {
  const [selectedVehicleId, setSelectedVehicleId] = useState<string>(
    vehicles.find((v) => v.status !== 'Breakdown')?.id ?? vehicles[0]?.id ?? ''
  );
  const [selectedStopIds, setSelectedStopIds] = useState<string[]>(() =>
    complaints
      .filter((c) => c.status !== 'Collected')
      .slice(0, 4)
      .map((c) => c.id)
  );

  const [liveSim, setLiveSim] = useState(false);
  const [busy, setBusy] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [breakdownReason, setBreakdownReason] = useState('');
  const [verifyingComplaintId, setVerifyingComplaintId] = useState<string | null>(null);
  const afterFileRef = useRef<HTMLInputElement | null>(null);

  const openComplaints = useMemo(
    () => complaints.filter((c) => c.status !== 'Collected'),
    [complaints]
  );

  const selectedVehicle = useMemo(
    () => vehicles.find((v) => v.id === selectedVehicleId) ?? vehicles[0] ?? null,
    [vehicles, selectedVehicleId]
  );

  const assignedCrewStops = useMemo(() => {
    if (!selectedVehicle) return [];
    return openComplaints.filter(
      (c) =>
        selectedVehicle.activeStopIds.includes(c.id) ||
        c.assignedVehicleId === selectedVehicle.id
    );
  }, [selectedVehicle, openComplaints]);

  useEffect(() => {
    if (!liveSim) return;
    const timer = setInterval(() => {
      void fetch('/api/vehicles/simulate-step', { method: 'POST' }).then(() => {
        void onRefresh();
      });
    }, 1800);
    return () => clearInterval(timer);
  }, [liveSim, onRefresh]);

  function toggleStop(id: string) {
    setSelectedStopIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  }

  function autoSelectTopPriority() {
    const top4 = [...openComplaints]
      .sort((a, b) => b.overflowRiskScore - a.overflowRiskScore)
      .slice(0, 4)
      .map((c) => c.id);
    setSelectedStopIds(top4);
  }

  async function runOptimization(dispatch: boolean) {
    if (!selectedVehicleId || selectedStopIds.length === 0) {
      setErrorMsg('Select an active vehicle and at least one collection stop.');
      return;
    }
    setBusy(true);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const res = await fetch('/api/routes/optimize', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(authToken ? { Authorization: `Bearer ${authToken}` } : {}),
        },
        body: JSON.stringify({
          vehicleId: selectedVehicleId,
          complaintIds: selectedStopIds,
          dispatch,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Route optimization failed.');
      onSetActiveRoute(data.plan);
      if (dispatch) {
        setStatusMsg(
          `Dispatched ${data.plan.orderedStops.length} optimized stops to ${data.plan.vehicleCode} (${data.plan.optimizedDistanceKm} km · ${data.plan.estimatedDurationMin} min).`
        );
        await onRefresh();
      }
    } catch (err) {
      setErrorMsg((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function handleCompleteWithPhoto(complaintId: string, afterPhotoUrl: string | null) {
    setBusy(true);
    setErrorMsg(null);
    try {
      const res = await fetch(`/api/complaints/${complaintId}`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          ...(authToken ? { Authorization: `Bearer ${authToken}` } : {}),
        },
        body: JSON.stringify({
          status: 'Collected',
          afterPhotoUrl,
          note: afterPhotoUrl
            ? 'Waste collected and verified with completion photograph.'
            : 'Waste collected and curb cleared by field team.',
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to mark collected.');
      setStatusMsg(`Ticket ${data.complaint.trackingCode} marked Collected & Verified.`);
      await onRefresh();
    } catch (err) {
      setErrorMsg((err as Error).message);
    } finally {
      setBusy(false);
      setVerifyingComplaintId(null);
    }
  }

  function handleAfterPhotoSelected(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    const targetId = verifyingComplaintId;
    if (!file || !targetId) return;
    const reader = new FileReader();
    reader.onload = () => {
      void handleCompleteWithPhoto(targetId, String(reader.result));
    };
    reader.readAsDataURL(file);
    e.target.value = '';
  }

  async function handleMarkInTransit(complaintId: string) {
    setBusy(true);
    setErrorMsg(null);
    try {
      const res = await fetch(`/api/complaints/${complaintId}`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          ...(authToken ? { Authorization: `Bearer ${authToken}` } : {}),
        },
        body: JSON.stringify({
          status: 'In Transit',
          note: 'Collection crew en route to stop.',
        }),
      });
      if (!res.ok) {
        const d = await res.json();
        throw new Error(d.error || 'Status update failed.');
      }
      await onRefresh();
    } catch (err) {
      setErrorMsg((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function handleReportBreakdown() {
    if (!selectedVehicle) return;
    setBusy(true);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const res = await fetch(`/api/vehicles/${selectedVehicle.id}/breakdown`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(authToken ? { Authorization: `Bearer ${authToken}` } : {}),
        },
        body: JSON.stringify({
          note: breakdownReason.trim() || 'Hydraulic compactor pressure fault',
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Breakdown report failed.');
      setBreakdownReason('');
      setStatusMsg(
        data.reassignedToCode
          ? `Breakdown logged for ${selectedVehicle.code}. Active stops dynamically re-routed to ${data.reassignedToCode}.`
          : `Breakdown logged for ${selectedVehicle.code}.`
      );
      await onRefresh();
    } catch (err) {
      setErrorMsg((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function handleRestoreVehicle(vehicleId: string) {
    setBusy(true);
    try {
      await fetch(`/api/vehicles/${vehicleId}`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          ...(authToken ? { Authorization: `Bearer ${authToken}` } : {}),
        },
        body: JSON.stringify({ status: 'Idle at Depot', breakdownNote: null }),
      });
      await onRefresh();
    } finally {
      setBusy(false);
    }
  }

  async function handleToggleWorkerAvailability(w: Worker) {
    const next = w.availability === 'Active' ? 'On Break' : 'Active';
    await fetch(`/api/workers/${w.id}`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        ...(authToken ? { Authorization: `Bearer ${authToken}` } : {}),
      },
      body: JSON.stringify({ availability: next }),
    });
    await onRefresh();
  }

  return (
    <div className="space-y-6">
      <input
        ref={afterFileRef}
        type="file"
        accept="image/jpeg,image/png,image/webp"
        className="hidden"
        onChange={handleAfterPhotoSelected}
      />

      {/* Top Controls */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b border-slate-200">
        <div>
          <h2 className="text-xl font-semibold text-slate-900">
            {currentUser.role === 'worker'
              ? 'Collection Team Route & Task Verification'
              : 'Live Fleet Tracking & Route Optimization'}
          </h2>
          <p className="text-sm text-slate-600 mt-0.5">
            Priority-weighted vehicle routing powered by Google Maps Routes API and real-time GPS telemetry.
          </p>
        </div>

        <button
          type="button"
          onClick={() => setLiveSim((v) => !v)}
          className={`inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded-lg border transition-colors whitespace-nowrap self-start ${
            liveSim
              ? 'bg-emerald-700 text-white border-emerald-800 hover:bg-emerald-800'
              : 'bg-white text-slate-800 border-slate-300 hover:bg-slate-50'
          }`}
        >
          {liveSim ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
          <span>{liveSim ? 'Pause Live GPS' : 'Simulate Live Fleet'}</span>
        </button>
      </div>

      {statusMsg && (
        <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-xs font-medium text-emerald-900">
          {statusMsg}
        </div>
      )}
      {errorMsg && (
        <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-2.5 text-xs font-medium text-red-800">
          {errorMsg}
        </div>
      )}

      {/* Map + Route Optimizer Split */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        <div className="xl:col-span-7 space-y-4">
          <MapsCanvas
            vehicles={vehicles}
            complaints={openComplaints}
            zones={zones}
            showVehicles={true}
            showComplaints={true}
            activeRoute={activeRoute}
            heightClass="h-[460px]"
          />

          {/* Optimization Gains Summary */}
          {activeRoute && (
            <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="text-xs font-mono text-emerald-700 font-semibold">
                    {activeRoute.vehicleCode} · Optimized Collection Loop
                  </div>
                  <h3 className="text-sm font-semibold text-slate-900 mt-0.5">
                    {activeRoute.orderedStops.length} Stops Sequenced by Risk & Distance
                  </h3>
                </div>
                <div className="flex items-center gap-4 text-xs tabular-nums">
                  <div>
                    <span className="text-slate-500">Distance:</span>{' '}
                    <span className="font-mono font-semibold text-slate-900">
                      {activeRoute.optimizedDistanceKm} km
                    </span>{' '}
                    <span className="text-emerald-700 font-medium">
                      (-{activeRoute.distanceSavedKm} km)
                    </span>
                  </div>
                  <div>
                    <span className="text-slate-500">ETA:</span>{' '}
                    <span className="font-mono font-semibold text-slate-900">
                      {activeRoute.estimatedDurationMin} min
                    </span>{' '}
                    <span className="text-emerald-700 font-medium">
                      (-{activeRoute.timeSavedMin} min)
                    </span>
                  </div>
                  <div>
                    <span className="text-slate-500">Fuel Saved:</span>{' '}
                    <span className="font-mono font-semibold text-emerald-700">
                      {activeRoute.fuelSavedLiters} L
                    </span>
                  </div>
                </div>
              </div>

              <div className="divide-y divide-slate-100 border-t border-slate-100">
                {activeRoute.orderedStops.map((stop, idx) => (
                  <div
                    key={stop.complaintId}
                    className="py-2 flex items-center justify-between gap-3 text-xs"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <span className="w-5 h-5 rounded bg-slate-900 text-white font-mono text-[11px] font-semibold flex items-center justify-center shrink-0">
                        {idx + 1}
                      </span>
                      <div className="min-w-0">
                        <div className="font-medium text-slate-900 truncate">
                          {stop.trackingCode} · {stop.address}
                        </div>
                        <div className="text-slate-500 truncate">
                          {stop.zoneName} · {stop.category}
                        </div>
                      </div>
                    </div>
                    <div className="font-mono text-slate-700 shrink-0 tabular-nums">
                      Priority {stop.priorityScore} · {stop.estimatedVolumeKg} kg
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* Right Panel: Route Planner + Crew Task Verification */}
        <div className="xl:col-span-5 space-y-5">
          {/* Vehicle Selector & Route Optimizer */}
          <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
                <Route className="w-4 h-4 text-emerald-700" />
                <span>Route Optimizer & Dispatch</span>
              </h3>
              <button
                type="button"
                onClick={autoSelectTopPriority}
                className="text-xs font-medium text-emerald-700 hover:text-emerald-800 underline"
              >
                Auto-Select Top 4
              </button>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Active Collection Vehicle
              </label>
              <select
                value={selectedVehicleId}
                onChange={(e) => setSelectedVehicleId(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs bg-white text-slate-900"
              >
                {vehicles.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.code} — {v.name} ({v.status} · {Math.round((v.currentLoadKg / v.capacityKg) * 100)}% load)
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-1.5">
              <div className="text-xs font-medium text-slate-700">
                Candidate High-Priority Stops ({selectedStopIds.length} selected)
              </div>
              <div className="max-h-48 overflow-y-auto divide-y divide-slate-100 border border-slate-200 rounded-lg">
                {openComplaints.map((c) => {
                  const checked = selectedStopIds.includes(c.id);
                  return (
                    <label
                      key={c.id}
                      className="flex items-center justify-between gap-2 px-3 py-2 text-xs hover:bg-slate-50 cursor-pointer"
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => toggleStop(c.id)}
                          className="rounded border-slate-300 text-emerald-600 focus:ring-emerald-600"
                        />
                        <div className="min-w-0">
                          <div className="font-medium text-slate-900 truncate">{c.address}</div>
                          <div className="text-slate-500 font-mono text-[11px] tabular-nums">
                            {c.trackingCode} · {c.category}
                          </div>
                        </div>
                      </div>
                      <span
                        className={`font-mono font-semibold shrink-0 tabular-nums ${
                          c.overflowRiskScore >= 85 ? 'text-red-700' : 'text-slate-700'
                        }`}
                      >
                        {c.overflowRiskScore}
                      </span>
                    </label>
                  );
                })}
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                disabled={busy}
                onClick={() => void runOptimization(false)}
                className="px-3 py-2 text-xs font-semibold text-slate-800 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors whitespace-nowrap"
              >
                Preview Optimized Route
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => void runOptimization(true)}
                className="px-3 py-2 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded-lg transition-colors whitespace-nowrap"
              >
                Dispatch to Vehicle
              </button>
            </div>
          </div>

          {/* Collection Team Assigned Stops & Before/After Verification */}
          <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
                <Navigation className="w-4 h-4 text-slate-700" />
                <span>
                  Crew Task Queue {selectedVehicle ? `· ${selectedVehicle.code}` : ''}
                </span>
              </h3>
              <span className="text-xs font-mono text-slate-500 tabular-nums">
                {assignedCrewStops.length} assigned
              </span>
            </div>

            {assignedCrewStops.length === 0 ? (
              <p className="text-xs text-slate-500 py-3">
                No active stops assigned to this vehicle. Use Route Optimizer above to dispatch priority stops.
              </p>
            ) : (
              <div className="space-y-3">
                {assignedCrewStops.map((stop) => (
                  <div
                    key={stop.id}
                    className="rounded-lg border border-slate-200 p-3 space-y-2.5 bg-slate-50/50"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="font-mono text-xs font-semibold text-slate-900">
                          {stop.trackingCode} · {stop.status}
                        </div>
                        <div className="text-xs font-medium text-slate-800 truncate">
                          {stop.address}
                        </div>
                        <div className="text-[11px] text-slate-500">
                          {stop.category} · {stop.estimatedVolumeKg} kg
                        </div>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      {stop.status === 'Assigned' && (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void handleMarkInTransit(stop.id)}
                          className="px-2.5 py-1.5 text-xs font-medium text-slate-800 bg-white border border-slate-300 hover:bg-slate-50 rounded-md whitespace-nowrap"
                        >
                          Mark In Transit
                        </button>
                      )}
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => {
                          setVerifyingComplaintId(stop.id);
                          afterFileRef.current?.click();
                        }}
                        className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-white bg-emerald-700 hover:bg-emerald-800 rounded-md whitespace-nowrap"
                      >
                        <Camera className="w-3.5 h-3.5" />
                        <span>Upload After-Photo & Complete</span>
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void handleCompleteWithPhoto(stop.id, null)}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-emerald-800 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 rounded-md whitespace-nowrap"
                      >
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        <span>Quick Verify</span>
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}

            {/* Report Vehicle Breakdown (Dynamic Re-routing) */}
            {selectedVehicle && (
              <div className="pt-3 border-t border-slate-200 space-y-2">
                {selectedVehicle.status === 'Breakdown' ? (
                  <div className="flex items-center justify-between gap-2 rounded-lg bg-red-50 border border-red-200 px-3 py-2 text-xs text-red-900">
                    <span>
                      <span className="font-semibold">Breakdown active:</span>{' '}
                      {selectedVehicle.breakdownNote}
                    </span>
                    <button
                      type="button"
                      onClick={() => void handleRestoreVehicle(selectedVehicle.id)}
                      className="px-2.5 py-1 bg-white border border-red-300 rounded text-xs font-medium text-red-800 hover:bg-red-100 shrink-0"
                    >
                      Clear Fault
                    </button>
                  </div>
                ) : (
                  <div className="flex gap-2">
                    <input
                      type="text"
                      value={breakdownReason}
                      onChange={(e) => setBreakdownReason(e.target.value)}
                      placeholder="Report breakdown fault (auto-reroutes stops)..."
                      className="flex-1 rounded-lg border border-slate-300 px-3 py-1.5 text-xs"
                    />
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void handleReportBreakdown()}
                      className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold text-red-700 bg-red-50 hover:bg-red-100 border border-red-200 rounded-lg whitespace-nowrap"
                    >
                      <AlertTriangle className="w-3.5 h-3.5" />
                      <span>Breakdown</span>
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Fleet Vehicles & Crew Roster Table */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
            <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
              <Truck className="w-4 h-4 text-slate-600" />
              <span>Municipal Collection Fleet</span>
            </h3>
            <span className="text-xs font-mono text-slate-500 tabular-nums">
              {vehicles.length} units
            </span>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-slate-500">
                  <th className="py-2 px-4">Unit</th>
                  <th className="py-2 px-3">Driver</th>
                  <th className="py-2 px-3">Status</th>
                  <th className="py-2 px-4 text-right">Payload</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {vehicles.map((v) => {
                  const pct = Math.round((v.currentLoadKg / v.capacityKg) * 100);
                  return (
                    <tr key={v.id} className="hover:bg-slate-50">
                      <td className="py-2.5 px-4">
                        <div className="font-mono font-semibold text-slate-900">{v.code}</div>
                        <div className="text-slate-500">{v.type}</div>
                      </td>
                      <td className="py-2.5 px-3 text-slate-700">{v.driverName}</td>
                      <td className="py-2.5 px-3">
                        <span
                          className={`font-semibold ${
                            v.status === 'Breakdown'
                              ? 'text-red-700'
                              : v.status === 'Collecting'
                                ? 'text-emerald-700'
                                : v.status === 'En Route'
                                  ? 'text-blue-700'
                                  : 'text-slate-600'
                          }`}
                        >
                          {v.status}
                        </span>
                      </td>
                      <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-700">
                        {v.currentLoadKg} / {v.capacityKg} kg ({pct}%)
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
            <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
              <Users className="w-4 h-4 text-slate-600" />
              <span>Collection Workers & Shifts</span>
            </h3>
            <span className="text-xs font-mono text-slate-500 tabular-nums">
              {workers.length} personnel
            </span>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-slate-500">
                  <th className="py-2 px-4">Worker</th>
                  <th className="py-2 px-3">Shift & Unit</th>
                  <th className="py-2 px-3 text-right">Cleared</th>
                  <th className="py-2 px-4 text-right">Availability</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {workers.map((w) => (
                  <tr key={w.id} className="hover:bg-slate-50">
                    <td className="py-2.5 px-4">
                      <div className="font-semibold text-slate-900">{w.name}</div>
                      <div className="text-slate-500">{w.roleTitle}</div>
                    </td>
                    <td className="py-2.5 px-3 text-slate-600">
                      <div>{w.shift}</div>
                      <div className="font-mono text-slate-500">{w.vehicleCode ?? 'Unassigned'}</div>
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-800">
                      {w.completedToday}
                    </td>
                    <td className="py-2.5 px-4 text-right">
                      {currentUser.role === 'admin' ? (
                        <button
                          type="button"
                          onClick={() => void handleToggleWorkerAvailability(w)}
                          className={`px-2.5 py-1 rounded border text-xs font-medium ${
                            w.availability === 'Active'
                              ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                              : 'bg-slate-100 text-slate-700 border-slate-200'
                          }`}
                        >
                          {w.availability}
                        </button>
                      ) : (
                        <span className="font-medium text-slate-700">{w.availability}</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </div>
  );
}
