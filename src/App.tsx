import React, { useCallback, useEffect, useState } from 'react';
import { APIProvider } from '@vis.gl/react-google-maps';
import {
  BarChart3,
  Bell,
  ClipboardList,
  Layers,
  LogIn,
  MapPin,
  Menu,
  Plus,
  RefreshCw,
  Route,
  Sparkles,
  Truck,
  UserCheck,
  X,
} from 'lucide-react';
import { AnalyticsView } from './components/AnalyticsView.tsx';
import { ComplaintReportView } from './components/ComplaintReportView.tsx';
import { ComplaintsLedgerView } from './components/ComplaintsLedgerView.tsx';
import { FleetAndRouteView } from './components/FleetAndRouteView.tsx';
import { MapsCanvas } from './components/MapsCanvas.tsx';
import type {
  AnalyticsSummary,
  AppNotification,
  AuthUser,
  Complaint,
  RouteOptimizationResult,
  UserRole,
  Vehicle,
  Worker,
  Zone,
} from './types.ts';

type ViewTab = 'overview' | 'report' | 'complaints' | 'fleet' | 'analytics';

const MAPS_API_KEY = (import.meta.env.VITE_GOOGLE_MAPS_API_KEY as string) || '';

export default function App() {
  const [quotaExceeded, setQuotaExceeded] = useState(false);
  const [activeTab, setActiveTab] = useState<ViewTab>('overview');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  // In-memory session state (never stored in localStorage/sessionStorage)
  const [currentUser, setCurrentUser] = useState<AuthUser>({
    id: 'usr-admin-1',
    name: 'Director Raj Sharma',
    email: 'officer@wastewise.city',
    role: 'admin',
  });
  const [authToken, setAuthToken] = useState<string | null>(null);

  const [zones, setZones] = useState<Zone[]>([]);
  const [complaints, setComplaints] = useState<Complaint[]>([]);
  const [vehicles, setVehicles] = useState<Vehicle[]>([]);
  const [workers, setWorkers] = useState<Worker[]>([]);
  const [analytics, setAnalytics] = useState<AnalyticsSummary | null>(null);
  const [notifications, setNotifications] = useState<AppNotification[]>([]);
  const [notifOpen, setNotifOpen] = useState(false);

  const [loading, setLoading] = useState(true);
  const [recomputing, setRecomputing] = useState(false);
  const [activeRoute, setActiveRoute] = useState<RouteOptimizationResult | null>(null);
  const [focusCoords, setFocusCoords] = useState<{ lat: number; lng: number } | null>(null);
  const [complaintSearchPreset, setComplaintSearchPreset] = useState('');

  // Map Layer toggles on Overview
  const [showComplaints, setShowComplaints] = useState(true);
  const [showVehicles, setShowVehicles] = useState(true);
  const [showZones, setShowZones] = useState(true);

  // Optional Auth Modal
  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [authMode, setAuthMode] = useState<'login' | 'register'>('login');
  const [authName, setAuthName] = useState('');
  const [authEmail, setAuthEmail] = useState('');
  const [authPassword, setAuthPassword] = useState('');
  const [authError, setAuthError] = useState<string | null>(null);

  useEffect(() => {
    const handler = () => setQuotaExceeded(true);
    window.addEventListener('gmp-quota-exceeded', handler);
    return () => window.removeEventListener('gmp-quota-exceeded', handler);
  }, []);

  const switchRoleSession = useCallback(async (role: UserRole) => {
    try {
      const res = await fetch('/api/auth/role-session', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ role }),
      });
      if (res.ok) {
        const data = await res.json();
        setCurrentUser(data.user);
        setAuthToken(data.token);
      }
    } catch {
      // Keep UI usable if offline
    }
  }, []);

  const loadWorkspaceData = useCallback(async (roleParam?: UserRole) => {
    try {
      const role = roleParam ?? 'admin';
      const [zRes, cRes, vRes, wRes, aRes, nRes] = await Promise.all([
        fetch('/api/zones'),
        fetch('/api/complaints'),
        fetch('/api/vehicles'),
        fetch('/api/workers'),
        fetch('/api/analytics'),
        fetch(`/api/notifications?role=${encodeURIComponent(role)}`),
      ]);
      if (zRes.ok) {
        const d = await zRes.json();
        setZones(d.zones ?? []);
      }
      if (cRes.ok) {
        const d = await cRes.json();
        setComplaints(d.complaints ?? []);
      }
      if (vRes.ok) {
        const d = await vRes.json();
        setVehicles(d.vehicles ?? []);
      }
      if (wRes.ok) {
        const d = await wRes.json();
        setWorkers(d.workers ?? []);
      }
      if (aRes.ok) {
        const d = await aRes.json();
        setAnalytics(d);
      }
      if (nRes.ok) {
        const d = await nRes.json();
        setNotifications(d.notifications ?? []);
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void switchRoleSession('admin');
    void loadWorkspaceData('admin');
  }, [switchRoleSession, loadWorkspaceData]);

  async function handleRoleChange(role: UserRole) {
    await switchRoleSession(role);
    await loadWorkspaceData(role);
    if (role === 'citizen') setActiveTab('report');
    else if (role === 'worker') setActiveTab('fleet');
    else setActiveTab('overview');
  }

  async function handleRecomputePredictions() {
    setRecomputing(true);
    try {
      const res = await fetch('/api/predictions/recompute', {
        method: 'POST',
        headers: {
          ...(authToken ? { Authorization: `Bearer ${authToken}` } : {}),
        },
      });
      if (res.ok) {
        const data = await res.json();
        setZones(data.zones ?? []);
        await loadWorkspaceData(currentUser.role);
      }
    } finally {
      setRecomputing(false);
    }
  }

  async function handleQuickDispatchTopRoute() {
    const activeUnit = vehicles.find((v) => v.status !== 'Breakdown') ?? vehicles[0];
    const topStops = complaints
      .filter((c) => c.status !== 'Collected')
      .sort((a, b) => b.overflowRiskScore - a.overflowRiskScore)
      .slice(0, 4)
      .map((c) => c.id);

    if (!activeUnit || topStops.length === 0) return;
    const res = await fetch('/api/routes/optimize', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(authToken ? { Authorization: `Bearer ${authToken}` } : {}),
      },
      body: JSON.stringify({
        vehicleId: activeUnit.id,
        complaintIds: topStops,
        dispatch: currentUser.role === 'admin',
      }),
    });
    if (res.ok) {
      const data = await res.json();
      setActiveRoute(data.plan);
      await loadWorkspaceData(currentUser.role);
    }
  }

  async function handleMarkNotificationsRead() {
    await fetch('/api/notifications/read', { method: 'POST' });
    setNotifications((prev) => prev.map((n) => ({ ...n, readStatus: true })));
  }

  async function handleAuthSubmit(e: React.FormEvent) {
    e.preventDefault();
    setAuthError(null);
    const endpoint = authMode === 'register' ? '/api/auth/register' : '/api/auth/login';
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: authName,
        email: authEmail,
        password: authPassword,
      }),
    });
    const data = await res.json();
    if (!res.ok) {
      setAuthError(data.error || 'Authentication failed.');
      return;
    }
    setCurrentUser(data.user);
    setAuthToken(data.token);
    setAuthModalOpen(false);
    setAuthPassword('');
    await loadWorkspaceData(data.user.role);
  }

  const unreadCount = notifications.filter((n) => !n.readStatus).length;

  const navItems: Array<{ id: ViewTab; label: string; icon: React.ReactNode }> = [
    { id: 'overview', label: 'Predictive Map', icon: <Sparkles className="w-4 h-4" /> },
    { id: 'report', label: 'Report Waste', icon: <MapPin className="w-4 h-4" /> },
    { id: 'complaints', label: 'Complaint Tracker', icon: <ClipboardList className="w-4 h-4" /> },
    { id: 'fleet', label: 'Fleet & Routes', icon: <Truck className="w-4 h-4" /> },
    { id: 'analytics', label: 'Municipal Analytics', icon: <BarChart3 className="w-4 h-4" /> },
  ];

  const activeTabTitle: Record<ViewTab, string> = {
    overview: 'Command Map & AI Waste Priority',
    report: 'Citizen Reporting Portal',
    complaints: 'Complaint Status Tracker',
    fleet: 'Fleet Tracking & Route Optimization',
    analytics: 'Municipal Analytics',
  };

  return (
    <APIProvider apiKey={MAPS_API_KEY} libraries={['places', 'routes', 'marker']}>
      <div className="min-h-screen flex flex-col bg-slate-50 text-slate-900">
        {/* Google Maps Platform Case A Quota Defense Banner */}
        {quotaExceeded && (
          <div className="bg-amber-50 border-b border-amber-200 text-amber-900 px-4 py-2.5 text-xs md:text-sm text-center sticky top-0 z-50 shadow-sm">
            <span>
              Google Maps Platform quota reached. If you are the app owner, visit{' '}
              <a
                href="https://developers.google.com/maps/ai/ai-studio?utm_campaign=gmp_mcp_codeassist_v1_aistudio#quota_exceeded_errors"
                target="_blank"
                rel="noopener noreferrer"
                className="underline font-semibold text-amber-950 hover:text-amber-800"
              >
                maps developer site
              </a>{' '}
              for instructions to update your account.
            </span>
          </div>
        )}

        <div className="flex-1 flex min-h-0">
          {/* Desktop Sidebar (256px) */}
          <aside
            className={`fixed inset-y-0 left-0 z-40 w-64 bg-slate-900 text-slate-100 flex flex-col border-r border-slate-800 transition-transform duration-200 lg:static lg:translate-x-0 ${
              mobileMenuOpen ? 'translate-x-0' : '-translate-x-full'
            }`}
          >
            <div className="h-16 px-5 flex items-center justify-between border-b border-slate-800 shrink-0">
              <button
                type="button"
                onClick={() => {
                  setActiveTab('overview');
                  setMobileMenuOpen(false);
                }}
                className="text-lg font-display font-bold tracking-tight text-white whitespace-nowrap shrink-0"
              >
                WasteWise
              </button>
              <button
                type="button"
                onClick={() => setMobileMenuOpen(false)}
                className="lg:hidden p-1 text-slate-400 hover:text-white"
                aria-label="Close navigation"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Workspace Role Switcher */}
            <div className="px-4 py-4 border-b border-slate-800 space-y-2">
              <div className="text-xs font-medium text-slate-400">Active Dashboard Role</div>
              <div className="grid grid-cols-3 gap-1 p-1 bg-slate-950 rounded-lg border border-slate-800">
                {(
                  [
                    { id: 'citizen', label: 'Citizen' },
                    { id: 'admin', label: 'Officer' },
                    { id: 'worker', label: 'Crew' },
                  ] as Array<{ id: UserRole; label: string }>
                ).map((r) => (
                  <button
                    key={r.id}
                    type="button"
                    onClick={() => void handleRoleChange(r.id)}
                    className={`py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                      currentUser.role === r.id
                        ? 'bg-emerald-600 text-white'
                        : 'text-slate-400 hover:text-white'
                    }`}
                  >
                    {r.label}
                  </button>
                ))}
              </div>
              <div className="flex items-center justify-between text-xs pt-1">
                <span className="text-slate-300 truncate">{currentUser.name}</span>
                <button
                  type="button"
                  onClick={() => setAuthModalOpen(true)}
                  className="inline-flex items-center gap-1 text-emerald-400 hover:text-emerald-300 font-medium shrink-0"
                >
                  <LogIn className="w-3 h-3" />
                  <span>Account</span>
                </button>
              </div>
            </div>

            {/* Primary Navigation */}
            <nav className="flex-1 px-3 py-4 space-y-1 overflow-y-auto">
              {navItems.map((item) => {
                const active = activeTab === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      setActiveTab(item.id);
                      setMobileMenuOpen(false);
                    }}
                    className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm font-medium transition-colors whitespace-nowrap ${
                      active
                        ? 'bg-slate-800 text-white'
                        : 'text-slate-300 hover:bg-slate-800/60 hover:text-white'
                    }`}
                  >
                    <span className={active ? 'text-emerald-400' : 'text-slate-400'}>
                      {item.icon}
                    </span>
                    <span>{item.label}</span>
                  </button>
                );
              })}
            </nav>

            {/* Notifications Summary */}
            <div className="p-4 border-t border-slate-800 space-y-2">
              <button
                type="button"
                onClick={() => {
                  setNotifOpen((o) => !o);
                  if (unreadCount > 0) void handleMarkNotificationsRead();
                }}
                className="w-full flex items-center justify-between px-3 py-2 rounded-lg bg-slate-800/70 hover:bg-slate-800 text-xs text-slate-200 transition-colors"
              >
                <span className="inline-flex items-center gap-2">
                  <Bell className="w-3.5 h-3.5 text-emerald-400" />
                  <span>Alerts & Updates</span>
                </span>
                <span className="font-mono font-semibold tabular-nums text-emerald-400">
                  {unreadCount}
                </span>
              </button>

              {notifOpen && (
                <div className="rounded-lg bg-slate-950 border border-slate-800 p-2.5 space-y-2 max-h-48 overflow-y-auto">
                  {notifications.length === 0 ? (
                    <div className="text-xs text-slate-400">No recent alerts.</div>
                  ) : (
                    notifications.slice(0, 5).map((n) => (
                      <div key={n.id} className="text-[11px] text-slate-300 border-b border-slate-800/80 pb-1.5 last:border-0 last:pb-0">
                        {n.message}
                      </div>
                    ))
                  )}
                </div>
              )}
            </div>
          </aside>

          {/* Main Workspace */}
          <div className="flex-1 flex flex-col min-w-0">
            {/* Workspace Top Bar (SaaS Top Bar Contract) */}
            <header className="h-16 bg-white border-b border-slate-200 px-4 sm:px-6 flex items-center justify-between gap-8 shrink-0">
              <div className="flex items-center gap-3 min-w-0">
                <button
                  type="button"
                  onClick={() => setMobileMenuOpen(true)}
                  className="lg:hidden p-2 -ml-2 text-slate-600 hover:text-slate-900"
                  aria-label="Open navigation"
                >
                  <Menu className="w-5 h-5" />
                </button>
                <div className="flex items-center gap-2 text-sm truncate">
                  <span className="text-slate-400 hidden sm:inline">WasteWise</span>
                  <span className="text-slate-300 hidden sm:inline">/</span>
                  <span className="font-semibold text-slate-900 truncate">
                    {activeTabTitle[activeTab]}
                  </span>
                </div>
              </div>

              <div className="flex items-center gap-3 shrink-0">
                {activeTab === 'overview' && currentUser.role === 'admin' && (
                  <button
                    type="button"
                    disabled={recomputing}
                    onClick={() => void handleRecomputePredictions()}
                    className="hidden sm:inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors whitespace-nowrap shrink-0"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${recomputing ? 'animate-spin' : ''}`} />
                    <span>{recomputing ? 'Scoring...' : 'Recompute AI Priority'}</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setActiveTab('report')}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded-lg transition-colors whitespace-nowrap shrink-0"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Report Waste</span>
                </button>
              </div>
            </header>

            <main className="flex-1 p-4 sm:p-6 max-w-[1440px] w-full mx-auto">
              {loading ? (
                <div className="space-y-4">
                  <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
                    {[1, 2, 3, 4].map((k) => (
                      <div key={k} className="h-24 rounded-xl bg-white border border-slate-200 animate-pulse" />
                    ))}
                  </div>
                  <div className="h-[520px] rounded-xl bg-white border border-slate-200 animate-pulse" />
                </div>
              ) : activeTab === 'overview' ? (
                <div className="space-y-6">
                  {/* 4-column KPI Strip */}
                  <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
                    <div className="bg-white border border-slate-200 rounded-xl p-4">
                      <div className="text-xs text-slate-500">Active Open Reports</div>
                      <div className="text-2xl font-bold font-mono text-slate-900 mt-1 tabular-nums">
                        {analytics?.kpis.activeReports ?? complaints.filter((c) => c.status !== 'Collected').length}
                      </div>
                      <div className="text-xs text-slate-500 mt-0.5">Geotagged & prioritized</div>
                    </div>
                    <div className="bg-white border border-slate-200 rounded-xl p-4">
                      <div className="text-xs text-slate-500">Critical Overflow Zones</div>
                      <div className="text-2xl font-bold font-mono text-red-700 mt-1 tabular-nums">
                        {zones.filter((z) => z.riskTier === 'Critical').length}
                      </div>
                      <div className="text-xs text-slate-500 mt-0.5">Priority score &ge; 80/100</div>
                    </div>
                    <div className="bg-white border border-slate-200 rounded-xl p-4">
                      <div className="text-xs text-slate-500">Fleet Load Utilization</div>
                      <div className="text-2xl font-bold font-mono text-slate-900 mt-1 tabular-nums">
                        {analytics?.kpis.fleetUtilizationPct ?? 0}%
                      </div>
                      <div className="text-xs text-slate-500 mt-0.5">
                        {vehicles.filter((v) => v.status !== 'Breakdown' && v.status !== 'Idle at Depot').length} trucks deployed
                      </div>
                    </div>
                    <div className="bg-white border border-slate-200 rounded-xl p-4">
                      <div className="text-xs text-slate-500">Avg Resolution SLA</div>
                      <div className="text-2xl font-bold font-mono text-emerald-700 mt-1 tabular-nums">
                        {analytics?.kpis.avgResolutionHours ?? 5.4} hrs
                      </div>
                      <div className="text-xs text-slate-500 mt-0.5">
                        Prediction accuracy {analytics?.kpis.predictionLeadAccuracyPct ?? 91}%
                      </div>
                    </div>
                  </div>

                  {/* Primary Split: Google Map (Left) + Collect-First Predictive Queue (Right) */}
                  <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-stretch">
                    <div className="xl:col-span-7 flex flex-col gap-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-1.5 text-xs font-medium text-slate-600">
                          <Layers className="w-4 h-4 text-slate-500" />
                          <span>Live City Operations Map</span>
                        </div>
                        <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg border border-slate-200">
                          <button
                            type="button"
                            onClick={() => setShowComplaints((s) => !s)}
                            className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors ${
                              showComplaints ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-500'
                            }`}
                          >
                            Reports
                          </button>
                          <button
                            type="button"
                            onClick={() => setShowVehicles((s) => !s)}
                            className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors ${
                              showVehicles ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-500'
                            }`}
                          >
                            Fleet
                          </button>
                          <button
                            type="button"
                            onClick={() => setShowZones((s) => !s)}
                            className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors ${
                              showZones ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-500'
                            }`}
                          >
                            Zone Scores
                          </button>
                        </div>
                      </div>

                      <MapsCanvas
                        complaints={complaints.filter((c) => c.status !== 'Collected')}
                        vehicles={vehicles}
                        zones={zones}
                        showComplaints={showComplaints}
                        showVehicles={showVehicles}
                        showZones={showZones}
                        activeRoute={activeRoute}
                        focusCoords={focusCoords}
                        onSelectComplaint={(c) => {
                          setComplaintSearchPreset(c.trackingCode);
                          setActiveTab('complaints');
                        }}
                        heightClass="h-[540px]"
                      />
                    </div>

                    {/* Unique Feature: Predict Which Locations Need Waste Collection First */}
                    <div className="xl:col-span-5 bg-white border border-slate-200 rounded-xl flex flex-col overflow-hidden">
                      <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-2">
                        <div>
                          <h2 className="text-sm font-semibold text-slate-900">
                            Collect First — AI Priority Queue
                          </h2>
                          <p className="text-xs text-slate-500 mt-0.5">
                            Ranked by fill velocity, elapsed hours, population density, and open reports
                          </p>
                        </div>
                      </div>

                      <div className="flex-1 divide-y divide-slate-100 overflow-y-auto max-h-[430px]">
                        {zones.map((z, idx) => {
                          const riskColor =
                            z.riskTier === 'Critical'
                              ? 'text-red-700'
                              : z.riskTier === 'Elevated'
                                ? 'text-amber-700'
                                : 'text-emerald-700';

                          return (
                            <div
                              key={z.id}
                              onClick={() => setFocusCoords({ lat: z.centerLat, lng: z.centerLng })}
                              className="px-5 py-3.5 hover:bg-slate-50 transition-colors cursor-pointer space-y-1.5"
                            >
                              <div className="flex items-start justify-between gap-3">
                                <div className="min-w-0">
                                  <div className="text-xs text-slate-500 font-mono tabular-nums">
                                    #{idx + 1} · {z.id} · {z.district}
                                    {z.festivalSurge ? ' · Event Surge' : ''}
                                  </div>
                                  <div className="text-sm font-semibold text-slate-900 truncate">
                                    {z.name}
                                  </div>
                                </div>
                                <div className="text-right shrink-0">
                                  <div className={`font-mono text-sm font-bold tabular-nums ${riskColor}`}>
                                    {z.priorityScore}/100
                                  </div>
                                  <div className={`text-[11px] font-semibold ${riskColor}`}>
                                    {z.riskTier}
                                  </div>
                                </div>
                              </div>

                              <div className="text-xs text-slate-600 font-mono tabular-nums">
                                Overflow in {z.predictedOverflowHours}h · {z.activeComplaints ?? 0}{' '}
                                open reports · ~{z.estimatedAccumulatedKg ?? 0} kg
                              </div>
                              <p className="text-xs text-slate-600 leading-relaxed">{z.aiRationale}</p>
                            </div>
                          );
                        })}
                      </div>

                      <div className="p-4 border-t border-slate-200 bg-slate-50 flex items-center justify-between gap-3">
                        <button
                          type="button"
                          onClick={() => void handleQuickDispatchTopRoute()}
                          className="flex-1 inline-flex items-center justify-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg transition-colors whitespace-nowrap"
                        >
                          <Route className="w-3.5 h-3.5 text-emerald-400" />
                          <span>Optimize & Preview Top Priority Route</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => setActiveTab('fleet')}
                          className="px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-100 rounded-lg transition-colors whitespace-nowrap"
                        >
                          Fleet Console
                        </button>
                      </div>
                    </div>
                  </div>
                </div>
              ) : activeTab === 'report' ? (
                <ComplaintReportView
                  currentUser={currentUser}
                  zones={zones}
                  onCreated={() => void loadWorkspaceData(currentUser.role)}
                  onTrackTicket={(code) => {
                    setComplaintSearchPreset(code);
                    setActiveTab('complaints');
                  }}
                />
              ) : activeTab === 'complaints' ? (
                <ComplaintsLedgerView
                  currentUser={currentUser}
                  authToken={authToken}
                  complaints={complaints}
                  vehicles={vehicles}
                  workers={workers}
                  initialSearch={complaintSearchPreset}
                  onRefresh={() => loadWorkspaceData(currentUser.role)}
                  onFocusMap={(c) => {
                    setFocusCoords(c);
                    setActiveTab('overview');
                  }}
                />
              ) : activeTab === 'fleet' ? (
                <FleetAndRouteView
                  currentUser={currentUser}
                  authToken={authToken}
                  vehicles={vehicles}
                  workers={workers}
                  complaints={complaints}
                  zones={zones}
                  activeRoute={activeRoute}
                  onSetActiveRoute={setActiveRoute}
                  onRefresh={() => loadWorkspaceData(currentUser.role)}
                />
              ) : (
                <AnalyticsView analytics={analytics} />
              )}
            </main>
          </div>
        </div>

        {/* Account Sign-In / Citizen Registration Modal */}
        {authModalOpen && (
          <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
            <div className="bg-white border border-slate-200 rounded-xl max-w-md w-full p-6 space-y-4 shadow-lg">
              <div className="flex items-center justify-between">
                <h3 className="text-base font-semibold text-slate-900 flex items-center gap-2">
                  <UserCheck className="w-4 h-4 text-emerald-700" />
                  <span>{authMode === 'login' ? 'Sign In to WasteWise' : 'Create Citizen Account'}</span>
                </h3>
                <button
                  type="button"
                  onClick={() => setAuthModalOpen(false)}
                  className="text-slate-400 hover:text-slate-700"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="flex gap-1 p-1 bg-slate-100 rounded-lg">
                <button
                  type="button"
                  onClick={() => setAuthMode('login')}
                  className={`flex-1 py-1.5 text-xs font-medium rounded-md ${
                    authMode === 'login' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                  }`}
                >
                  Sign In
                </button>
                <button
                  type="button"
                  onClick={() => setAuthMode('register')}
                  className={`flex-1 py-1.5 text-xs font-medium rounded-md ${
                    authMode === 'register' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                  }`}
                >
                  Citizen Register
                </button>
              </div>

              <form onSubmit={handleAuthSubmit} className="space-y-3">
                {authMode === 'register' && (
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">Full Name</label>
                    <input
                      type="text"
                      required
                      value={authName}
                      onChange={(e) => setAuthName(e.target.value)}
                      className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                    />
                  </div>
                )}
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Email</label>
                  <input
                    type="email"
                    required
                    value={authEmail}
                    onChange={(e) => setAuthEmail(e.target.value)}
                    placeholder="citizen@wastewise.city"
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Password</label>
                  <input
                    type="password"
                    required
                    minLength={6}
                    value={authPassword}
                    onChange={(e) => setAuthPassword(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  />
                </div>
                {authError && (
                  <div className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2">
                    {authError}
                  </div>
                )}
                <button
                  type="submit"
                  className="w-full py-2.5 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded-lg transition-colors"
                >
                  {authMode === 'login' ? 'Sign In' : 'Create Account'}
                </button>
              </form>
            </div>
          </div>
        )}
      </div>
    </APIProvider>
  );
}
