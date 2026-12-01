import React, { useMemo, useState } from 'react';
import { Check, GitMerge, MapPin, Search, Star } from 'lucide-react';
import type {
  AuthUser,
  Complaint,
  ComplaintStatus,
  Vehicle,
  Worker,
} from '../types.ts';

interface ComplaintsLedgerViewProps {
  currentUser: AuthUser;
  authToken: string | null;
  complaints: Complaint[];
  vehicles: Vehicle[];
  workers: Worker[];
  initialSearch?: string;
  onRefresh: () => Promise<void>;
  onFocusMap?: (coords: { lat: number; lng: number }) => void;
}

const STATUS_TABS: Array<'All' | ComplaintStatus> = [
  'All',
  'Reported',
  'Triaged',
  'Assigned',
  'In Transit',
  'Collected',
];

const TIMELINE_STEPS: ComplaintStatus[] = [
  'Reported',
  'Triaged',
  'Assigned',
  'In Transit',
  'Collected',
];

export function ComplaintsLedgerView({
  currentUser,
  authToken,
  complaints,
  vehicles,
  workers,
  initialSearch = '',
  onRefresh,
  onFocusMap,
}: ComplaintsLedgerViewProps) {
  const [statusFilter, setStatusFilter] = useState<'All' | ComplaintStatus>('All');
  const [search, setSearch] = useState(initialSearch);
  const [selectedId, setSelectedId] = useState<string | null>(complaints[0]?.id ?? null);
  const [selectedDetail, setSelectedDetail] = useState<Complaint | null>(null);

  const [assignVehicleId, setAssignVehicleId] = useState('');
  const [assignWorkerId, setAssignWorkerId] = useState('');
  const [nextStatus, setNextStatus] = useState<ComplaintStatus>('Assigned');
  const [operatorNote, setOperatorNote] = useState('');
  const [actionBusy, setActionBusy] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

  const [ratingValue, setRatingValue] = useState(5);
  const [ratingFeedback, setRatingFeedback] = useState('');

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return complaints.filter((c) => {
      if (statusFilter !== 'All' && c.status !== statusFilter) return false;
      if (!q) return true;
      return (
        c.trackingCode.toLowerCase().includes(q) ||
        c.address.toLowerCase().includes(q) ||
        c.description.toLowerCase().includes(q) ||
        (c.zoneName ?? '').toLowerCase().includes(q)
      );
    });
  }, [complaints, statusFilter, search]);

  const activeComplaint = useMemo(() => {
    if (selectedDetail && selectedDetail.id === selectedId) return selectedDetail;
    return filtered.find((c) => c.id === selectedId) ?? filtered[0] ?? null;
  }, [selectedDetail, selectedId, filtered]);

  async function loadDetail(complaint: Complaint) {
    setSelectedId(complaint.id);
    setAssignVehicleId(complaint.assignedVehicleId ?? '');
    setAssignWorkerId(complaint.assignedWorkerId ?? '');
    setNextStatus(complaint.status);
    setActionError(null);
    try {
      const res = await fetch(`/api/complaints/${complaint.id}`);
      if (res.ok) {
        const data = await res.json();
        setSelectedDetail(data.complaint);
      }
    } catch {
      setSelectedDetail(complaint);
    }
  }

  async function handleOperatorUpdate(e: React.FormEvent) {
    e.preventDefault();
    if (!activeComplaint) return;
    setActionBusy(true);
    setActionError(null);
    try {
      const res = await fetch(`/api/complaints/${activeComplaint.id}`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          ...(authToken ? { Authorization: `Bearer ${authToken}` } : {}),
        },
        body: JSON.stringify({
          status: nextStatus,
          assignedVehicleId: assignVehicleId || null,
          assignedWorkerId: assignWorkerId || null,
          note: operatorNote || undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to update ticket.');
      setSelectedDetail(data.complaint);
      setOperatorNote('');
      await onRefresh();
    } catch (err) {
      setActionError((err as Error).message);
    } finally {
      setActionBusy(false);
    }
  }

  async function handleMergeDuplicate(complaintId: string) {
    setActionBusy(true);
    setActionError(null);
    try {
      const res = await fetch(`/api/complaints/${complaintId}/merge-duplicate`, {
        method: 'POST',
        headers: {
          ...(authToken ? { Authorization: `Bearer ${authToken}` } : {}),
        },
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to merge duplicate.');
      setSelectedDetail(data.complaint);
      setSelectedId(data.complaint.id);
      await onRefresh();
    } catch (err) {
      setActionError((err as Error).message);
    } finally {
      setActionBusy(false);
    }
  }

  async function handleCitizenRating(e: React.FormEvent) {
    e.preventDefault();
    if (!activeComplaint) return;
    setActionBusy(true);
    setActionError(null);
    try {
      const res = await fetch(`/api/complaints/${activeComplaint.id}/rate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ rating: ratingValue, feedback: ratingFeedback }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Rating failed.');
      setSelectedDetail(data.complaint);
      setRatingFeedback('');
      await onRefresh();
    } catch (err) {
      setActionError((err as Error).message);
    } finally {
      setActionBusy(false);
    }
  }

  return (
    <div className="space-y-5">
      {/* Search + Segmented Status Filter */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="relative w-full lg:w-80">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Track ID (WW-2026-1041) or street..."
            className="w-full rounded-lg border border-slate-300 bg-white pl-9 pr-3 py-2 text-sm text-slate-900 focus:outline-none focus:border-emerald-600"
          />
        </div>

        <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg border border-slate-200 overflow-x-auto">
          {STATUS_TABS.map((tab) => (
            <button
              key={tab}
              type="button"
              onClick={() => setStatusFilter(tab)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                statusFilter === tab
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {tab}
            </button>
          ))}
        </div>
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        {/* Ledger Table */}
        <div className="xl:col-span-7 bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-500">
                  <th className="py-2.5 px-4">Ticket</th>
                  <th className="py-2.5 px-3">Location & Category</th>
                  <th className="py-2.5 px-3">Status</th>
                  <th className="py-2.5 px-3 text-right">Risk</th>
                  <th className="py-2.5 px-4 text-right">Est. kg</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-sm">
                {filtered.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="py-12 text-center text-sm text-slate-500">
                      No waste complaints match your filter. Clear the search or submit a new citizen report.
                    </td>
                  </tr>
                ) : (
                  filtered.map((c) => {
                    const isSelected = activeComplaint?.id === c.id;
                    return (
                      <tr
                        key={c.id}
                        onClick={() => void loadDetail(c)}
                        className={`cursor-pointer transition-colors ${
                          isSelected ? 'bg-emerald-50/60' : 'hover:bg-slate-50'
                        }`}
                      >
                        <td className="py-2.5 px-4 align-top">
                          <div className="font-mono text-xs font-semibold text-slate-900 tabular-nums">
                            {c.trackingCode}
                          </div>
                          {c.duplicateOfId && (
                            <div className="text-[11px] font-medium text-amber-700">
                              Duplicate match
                            </div>
                          )}
                        </td>
                        <td className="py-2.5 px-3 align-top">
                          <div className="font-medium text-slate-900 text-xs sm:text-sm truncate max-w-[240px]">
                            {c.address}
                          </div>
                          <div className="text-xs text-slate-500">
                            {c.category} · {c.severity}
                            {c.assignedVehicleName ? ` · ${c.assignedVehicleName}` : ''}
                          </div>
                        </td>
                        <td className="py-2.5 px-3 align-top">
                          <span
                            className={`text-xs font-semibold whitespace-nowrap ${
                              c.status === 'Collected'
                                ? 'text-emerald-700'
                                : c.status === 'In Transit' || c.status === 'Assigned'
                                  ? 'text-blue-700'
                                  : 'text-amber-700'
                            }`}
                          >
                            {c.status}
                          </span>
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono text-xs font-semibold tabular-nums align-top">
                          <span
                            className={
                              c.overflowRiskScore >= 85
                                ? 'text-red-700'
                                : c.overflowRiskScore >= 65
                                  ? 'text-amber-700'
                                  : 'text-slate-700'
                            }
                          >
                            {c.overflowRiskScore}
                          </span>
                        </td>
                        <td className="py-2.5 px-4 text-right font-mono text-xs text-slate-600 tabular-nums align-top">
                          {c.estimatedVolumeKg}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>

        {/* Detail Inspector */}
        <div className="xl:col-span-5 bg-white border border-slate-200 rounded-xl p-6 space-y-5">
          {!activeComplaint ? (
            <div className="py-12 text-center text-sm text-slate-500">
              Select any complaint row to inspect photographs, tracking timeline, and dispatch controls.
            </div>
          ) : (
            <>
              <div className="flex items-start justify-between gap-3">
                <div>
                  <div className="font-mono text-xs font-semibold text-slate-500 tabular-nums">
                    {activeComplaint.trackingCode} · {activeComplaint.zoneName}
                  </div>
                  <h3 className="text-base font-semibold text-slate-900 mt-0.5">
                    {activeComplaint.address}
                  </h3>
                  <div className="text-xs text-slate-500 mt-0.5">
                    Reported by {activeComplaint.reporterName} · {activeComplaint.category} ·{' '}
                    {activeComplaint.severity}
                  </div>
                </div>
                {onFocusMap && (
                  <button
                    type="button"
                    onClick={() => onFocusMap({ lat: activeComplaint.lat, lng: activeComplaint.lng })}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors shrink-0"
                  >
                    <MapPin className="w-3.5 h-3.5" />
                    <span>Map</span>
                  </button>
                )}
              </div>

              {/* Duplicate Detection Banner */}
              {activeComplaint.duplicateOfId && (
                <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 flex items-center justify-between gap-3">
                  <div className="text-xs text-amber-900">
                    <span className="font-semibold">Duplicate cluster detected:</span> Within 160m of primary ticket.
                  </div>
                  {currentUser.role === 'admin' && (
                    <button
                      type="button"
                      disabled={actionBusy}
                      onClick={() => void handleMergeDuplicate(activeComplaint.id)}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium bg-amber-700 text-white hover:bg-amber-800 rounded-md whitespace-nowrap shrink-0"
                    >
                      <GitMerge className="w-3.5 h-3.5" />
                      <span>Merge Task</span>
                    </button>
                  )}
                </div>
              )}

              {/* Before & After Photo Evidence */}
              {(activeComplaint.photoUrl || activeComplaint.afterPhotoUrl) && (
                <div
                  className={`grid gap-3 ${
                    activeComplaint.afterPhotoUrl ? 'grid-cols-2' : 'grid-cols-1'
                  }`}
                >
                  {activeComplaint.photoUrl && (
                    <div className="space-y-1">
                      <div className="text-[11px] font-medium text-slate-500">
                        Before (Citizen Report)
                      </div>
                      <div className="aspect-4/3 rounded-lg overflow-hidden border border-slate-200 bg-slate-100">
                        <img
                          src={activeComplaint.photoUrl}
                          alt="Reported waste condition"
                          referrerPolicy="no-referrer"
                          className="w-full h-full object-cover"
                        />
                      </div>
                    </div>
                  )}
                  {activeComplaint.afterPhotoUrl && (
                    <div className="space-y-1">
                      <div className="text-[11px] font-medium text-emerald-700">
                        After (Crew Verified)
                      </div>
                      <div className="aspect-4/3 rounded-lg overflow-hidden border border-emerald-200 bg-slate-100">
                        <img
                          src={activeComplaint.afterPhotoUrl}
                          alt="Post-collection verification"
                          referrerPolicy="no-referrer"
                          className="w-full h-full object-cover"
                        />
                      </div>
                    </div>
                  )}
                </div>
              )}

              <div className="text-xs text-slate-700 leading-relaxed bg-slate-50 border border-slate-200 rounded-lg p-3 space-y-1">
                <p>{activeComplaint.description}</p>
                {activeComplaint.aiSummary && (
                  <p className="text-slate-500 pt-1 border-t border-slate-200">
                    AI Triage: {activeComplaint.aiSummary}
                  </p>
                )}
              </div>

              {/* 5-step Visual Progress */}
              <div className="space-y-2">
                <div className="text-xs font-semibold text-slate-900">Collection Progress</div>
                <div className="grid grid-cols-5 gap-1">
                  {TIMELINE_STEPS.map((step) => {
                    const currentIdx = TIMELINE_STEPS.indexOf(activeComplaint.status);
                    const stepIdx = TIMELINE_STEPS.indexOf(step);
                    const done = stepIdx <= currentIdx;
                    return (
                      <div key={step} className="space-y-1">
                        <div
                          className={`h-1.5 rounded-full ${
                            done ? 'bg-emerald-600' : 'bg-slate-200'
                          }`}
                        />
                        <div
                          className={`text-[11px] flex items-center gap-0.5 ${
                            done ? 'font-semibold text-slate-900' : 'text-slate-400'
                          }`}
                        >
                          {done && <Check className="w-3 h-3 text-emerald-600 shrink-0" />}
                          <span className="truncate">{step}</span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Timeline Audit Log */}
              {activeComplaint.events && activeComplaint.events.length > 0 && (
                <div className="space-y-2 pt-2 border-t border-slate-200">
                  <div className="text-xs font-semibold text-slate-900">Activity Timeline</div>
                  <div className="space-y-2 max-h-40 overflow-y-auto pr-1">
                    {activeComplaint.events.map((ev) => (
                      <div key={ev.id} className="text-xs text-slate-600 flex justify-between gap-2">
                        <div>
                          <span className="font-semibold text-slate-800">{ev.status}:</span>{' '}
                          {ev.note}
                        </div>
                        <span className="font-mono text-[11px] text-slate-400 shrink-0 tabular-nums">
                          {new Date(ev.createdAt).toLocaleTimeString([], {
                            hour: '2-digit',
                            minute: '2-digit',
                          })}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {actionError && (
                <div className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2">
                  {actionError}
                </div>
              )}

              {/* Admin / Worker Dispatch & Status Form */}
              {(currentUser.role === 'admin' || currentUser.role === 'worker') && (
                <form
                  onSubmit={handleOperatorUpdate}
                  className="pt-3 border-t border-slate-200 space-y-3"
                >
                  <div className="text-xs font-semibold text-slate-900">
                    Dispatch & Status Update
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                    <select
                      value={nextStatus}
                      onChange={(e) => setNextStatus(e.target.value as ComplaintStatus)}
                      className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs bg-white"
                    >
                      {TIMELINE_STEPS.map((st) => (
                        <option key={st} value={st}>
                          {st}
                        </option>
                      ))}
                    </select>
                    <select
                      value={assignVehicleId}
                      onChange={(e) => setAssignVehicleId(e.target.value)}
                      className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs bg-white"
                    >
                      <option value="">Unassigned Vehicle</option>
                      {vehicles.map((v) => (
                        <option key={v.id} value={v.id}>
                          {v.code} ({v.status})
                        </option>
                      ))}
                    </select>
                    <select
                      value={assignWorkerId}
                      onChange={(e) => setAssignWorkerId(e.target.value)}
                      className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs bg-white"
                    >
                      <option value="">Unassigned Crew</option>
                      {workers.map((w) => (
                        <option key={w.id} value={w.id}>
                          {w.name}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="flex gap-2">
                    <input
                      type="text"
                      value={operatorNote}
                      onChange={(e) => setOperatorNote(e.target.value)}
                      placeholder="Optional dispatch note..."
                      className="flex-1 rounded-lg border border-slate-300 px-3 py-1.5 text-xs"
                    />
                    <button
                      type="submit"
                      disabled={actionBusy}
                      className="px-4 py-1.5 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg whitespace-nowrap"
                    >
                      {actionBusy ? 'Saving...' : 'Update'}
                    </button>
                  </div>
                </form>
              )}

              {/* Citizen Service Rating on Collected Tickets */}
              {activeComplaint.status === 'Collected' && (
                <div className="pt-3 border-t border-slate-200 space-y-2">
                  <div className="text-xs font-semibold text-slate-900">
                    Citizen Service Rating
                  </div>
                  {activeComplaint.citizenRating ? (
                    <div className="text-xs text-slate-700 bg-emerald-50 border border-emerald-200 rounded-lg p-3">
                      <div className="flex items-center gap-1 font-semibold text-emerald-800">
                        <Star className="w-3.5 h-3.5 fill-emerald-600 text-emerald-600" />
                        <span>{activeComplaint.citizenRating}/5 Verified Rating</span>
                      </div>
                      {activeComplaint.citizenFeedback && (
                        <p className="mt-1 text-emerald-900">{activeComplaint.citizenFeedback}</p>
                      )}
                    </div>
                  ) : (
                    <form onSubmit={handleCitizenRating} className="space-y-2">
                      <div className="flex items-center gap-1">
                        {[1, 2, 3, 4, 5].map((star) => (
                          <button
                            key={star}
                            type="button"
                            onClick={() => setRatingValue(star)}
                            className="p-1"
                            aria-label={`Rate ${star} stars`}
                          >
                            <Star
                              className={`w-4 h-4 ${
                                star <= ratingValue
                                  ? 'fill-amber-400 text-amber-500'
                                  : 'text-slate-300'
                              }`}
                            />
                          </button>
                        ))}
                      </div>
                      <div className="flex gap-2">
                        <input
                          type="text"
                          value={ratingFeedback}
                          onChange={(e) => setRatingFeedback(e.target.value)}
                          placeholder="Share feedback on cleanup quality..."
                          className="flex-1 rounded-lg border border-slate-300 px-3 py-1.5 text-xs"
                        />
                        <button
                          type="submit"
                          disabled={actionBusy}
                          className="px-3 py-1.5 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded-lg whitespace-nowrap"
                        >
                          Submit Rating
                        </button>
                      </div>
                    </form>
                  )}
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
