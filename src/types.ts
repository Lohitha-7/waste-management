export type UserRole = 'citizen' | 'admin' | 'worker';

export interface AuthUser {
  id: string;
  name: string;
  email: string;
  role: UserRole;
  workerId?: string | null;
}

export type WasteCategory =
  | 'Overflowing Bin'
  | 'Illegal Dumping'
  | 'Hazardous / E-Waste'
  | 'Organic / Market Waste'
  | 'Construction Debris';

export type SeverityLevel = 'Critical' | 'High' | 'Medium' | 'Low';

export type ComplaintStatus =
  | 'Reported'
  | 'Triaged'
  | 'Assigned'
  | 'In Transit'
  | 'Collected';

export type VehicleType =
  | 'Compactor'
  | 'Organic Tipper'
  | 'Hazmat Unit'
  | 'Grab Loader';

export type VehicleStatus = 'En Route' | 'Collecting' | 'Idle at Depot' | 'Breakdown';

export interface Zone {
  id: string;
  name: string;
  district: string;
  population: number;
  centerLat: number;
  centerLng: number;
  baseFillRateKgPerHr: number;
  lastCollectedAt: string;
  ambientTempC: number;
  festivalSurge: boolean;
  landUse: 'Commercial Market' | 'Transit Corridor' | 'Residential Dense' | 'Waterfront' | 'Mixed Alley';
  slaTargetHours: number;
  priorityScore: number;
  predictedOverflowHours: number;
  riskTier: 'Critical' | 'Elevated' | 'Nominal';
  aiRationale: string;
  nextScheduledWindow: string;
  activeComplaints?: number;
  estimatedAccumulatedKg?: number;
  predictionAccuracyPct?: number;
}

export interface Worker {
  id: string;
  name: string;
  phone: string;
  roleTitle: string;
  vehicleId: string | null;
  vehicleCode?: string | null;
  shift: 'Morning (06:00–14:00)' | 'Afternoon (14:00–22:00)' | 'Night (22:00–06:00)';
  availability: 'Active' | 'On Break' | 'Off Duty';
  completedToday: number;
}

export interface ComplaintEvent {
  id: number;
  complaintId: string;
  status: ComplaintStatus;
  note: string;
  actor: string;
  createdAt: string;
}

export interface Complaint {
  id: string;
  trackingCode: string;
  userId?: string | null;
  reporterName: string;
  reporterContact: string;
  language: 'en' | 'te';
  zoneId: string;
  zoneName?: string;
  address: string;
  lat: number;
  lng: number;
  category: WasteCategory;
  severity: SeverityLevel;
  status: ComplaintStatus;
  description: string;
  photoUrl: string | null;
  afterPhotoUrl: string | null;
  aiConfidence: number;
  aiSummary: string;
  estimatedVolumeKg: number;
  overflowRiskScore: number;
  assignedVehicleId: string | null;
  assignedVehicleName?: string | null;
  assignedWorkerId: string | null;
  assignedWorkerName?: string | null;
  duplicateOfId: string | null;
  duplicateClusterCount?: number;
  citizenRating: number | null;
  citizenFeedback: string | null;
  createdAt: string;
  updatedAt: string;
  events?: ComplaintEvent[];
}

export interface Vehicle {
  id: string;
  code: string;
  name: string;
  type: VehicleType;
  driverName: string;
  status: VehicleStatus;
  lat: number;
  lng: number;
  heading: number;
  capacityKg: number;
  currentLoadKg: number;
  assignedZoneId: string | null;
  activeStopIds: string[];
  breakdownNote: string | null;
  updatedAt: string;
}

export interface AppNotification {
  id: string;
  roleTarget: UserRole | 'all';
  complaintId: string | null;
  trackingCode?: string | null;
  message: string;
  readStatus: boolean;
  createdAt: string;
}

export interface CollectionHistoryRecord {
  id: string;
  zoneId: string;
  zoneName: string;
  vehicleCode: string;
  collectedAt: string;
  wasteQuantityKg: number;
  predictedScoreAtCollection: number;
}

export interface PhotoAnalysisResult {
  wasteCategory: WasteCategory;
  severity: SeverityLevel;
  estimatedVolumeKg: number;
  overflowRiskScore: number;
  aiSummary: string;
  recommendedTruckType: VehicleType;
  confidence: number;
}

export interface OptimizedStop {
  complaintId: string;
  trackingCode: string;
  address: string;
  zoneName: string;
  lat: number;
  lng: number;
  priorityScore: number;
  severity: SeverityLevel;
  estimatedVolumeKg: number;
  category: WasteCategory;
}

export interface RouteOptimizationResult {
  vehicleId: string;
  vehicleCode: string;
  origin: { lat: number; lng: number; label: string };
  destination: { lat: number; lng: number; label: string };
  orderedStops: OptimizedStop[];
  baselineDistanceKm: number;
  optimizedDistanceKm: number;
  distanceSavedKm: number;
  estimatedDurationMin: number;
  timeSavedMin: number;
  fuelSavedLiters: number;
}

export interface AnalyticsSummary {
  kpis: {
    activeReports: number;
    criticalZones: number;
    fleetUtilizationPct: number;
    avgResolutionHours: number;
    collectedTodayKg: number;
    predictionLeadAccuracyPct: number;
  };
  dailyTrend: Array<{
    date: string;
    label: string;
    reported: number;
    collected: number;
  }>;
  categoryBreakdown: Array<{
    category: WasteCategory;
    count: number;
    totalKg: number;
    sharePct: number;
  }>;
  zoneMetrics: Array<{
    zoneId: string;
    zoneName: string;
    district: string;
    population: number;
    activeReports: number;
    priorityScore: number;
    predictedOverflowHours: number;
    avgResponseHours: number;
    collectedTonsMtd: number;
    slaCompliancePct: number;
  }>;
  recentHistory: CollectionHistoryRecord[];
}
