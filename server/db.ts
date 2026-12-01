import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { hashPassword } from './auth.ts';
import type {
  AppNotification,
  AuthUser,
  CollectionHistoryRecord,
  Complaint,
  ComplaintEvent,
  ComplaintStatus,
  SeverityLevel,
  UserRole,
  Vehicle,
  VehicleStatus,
  WasteCategory,
  Worker,
  Zone,
} from '../src/types.ts';

const DATA_DIR = path.resolve(process.cwd(), 'data');
const DB_PATH = path.join(DATA_DIR, 'wastewise.db');

if (!fs.existsSync(DATA_DIR)) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
}

export const db = new DatabaseSync(DB_PATH);
db.exec('PRAGMA journal_mode = WAL;');
db.exec('PRAGMA foreign_keys = ON;');

export function initDatabase(): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      email TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      role TEXT NOT NULL,
      worker_id TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS zones (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      district TEXT NOT NULL,
      population INTEGER NOT NULL DEFAULT 18000,
      center_lat REAL NOT NULL,
      center_lng REAL NOT NULL,
      base_fill_rate_kg_hr REAL NOT NULL,
      last_collected_at TEXT NOT NULL,
      ambient_temp_c REAL NOT NULL,
      festival_surge INTEGER NOT NULL DEFAULT 0,
      land_use TEXT NOT NULL,
      sla_target_hours INTEGER NOT NULL,
      priority_score INTEGER NOT NULL,
      predicted_overflow_hours REAL NOT NULL,
      risk_tier TEXT NOT NULL,
      ai_rationale TEXT NOT NULL,
      next_scheduled_window TEXT NOT NULL DEFAULT 'Today 18:00'
    );

    CREATE TABLE IF NOT EXISTS vehicles (
      id TEXT PRIMARY KEY,
      code TEXT NOT NULL,
      name TEXT NOT NULL,
      type TEXT NOT NULL,
      driver_name TEXT NOT NULL,
      status TEXT NOT NULL,
      lat REAL NOT NULL,
      lng REAL NOT NULL,
      heading REAL NOT NULL DEFAULT 0,
      capacity_kg INTEGER NOT NULL,
      current_load_kg INTEGER NOT NULL,
      assigned_zone_id TEXT,
      active_stop_ids TEXT NOT NULL DEFAULT '[]',
      breakdown_note TEXT,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS workers (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      phone TEXT NOT NULL,
      role_title TEXT NOT NULL,
      vehicle_id TEXT,
      shift TEXT NOT NULL,
      availability TEXT NOT NULL,
      completed_today INTEGER NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS complaints (
      id TEXT PRIMARY KEY,
      tracking_code TEXT NOT NULL UNIQUE,
      user_id TEXT,
      reporter_name TEXT NOT NULL,
      reporter_contact TEXT NOT NULL,
      language TEXT NOT NULL DEFAULT 'en',
      zone_id TEXT NOT NULL,
      address TEXT NOT NULL,
      lat REAL NOT NULL,
      lng REAL NOT NULL,
      category TEXT NOT NULL,
      severity TEXT NOT NULL,
      status TEXT NOT NULL,
      description TEXT NOT NULL,
      photo_url TEXT,
      after_photo_url TEXT,
      ai_confidence REAL NOT NULL DEFAULT 0.9,
      ai_summary TEXT NOT NULL DEFAULT '',
      estimated_volume_kg INTEGER NOT NULL DEFAULT 60,
      overflow_risk_score INTEGER NOT NULL DEFAULT 50,
      assigned_vehicle_id TEXT,
      assigned_worker_id TEXT,
      duplicate_of_id TEXT,
      citizen_rating INTEGER,
      citizen_feedback TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      FOREIGN KEY (zone_id) REFERENCES zones(id)
    );

    CREATE TABLE IF NOT EXISTS complaint_events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      complaint_id TEXT NOT NULL,
      status TEXT NOT NULL,
      note TEXT NOT NULL,
      actor TEXT NOT NULL,
      created_at TEXT NOT NULL,
      FOREIGN KEY (complaint_id) REFERENCES complaints(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS collection_history (
      id TEXT PRIMARY KEY,
      zone_id TEXT NOT NULL,
      vehicle_code TEXT NOT NULL,
      collected_at TEXT NOT NULL,
      waste_quantity_kg INTEGER NOT NULL,
      predicted_score_at_collection INTEGER NOT NULL,
      FOREIGN KEY (zone_id) REFERENCES zones(id)
    );

    CREATE TABLE IF NOT EXISTS predictions (
      id TEXT PRIMARY KEY,
      zone_id TEXT NOT NULL,
      priority_score INTEGER NOT NULL,
      predicted_overflow_hours REAL NOT NULL,
      factors_json TEXT NOT NULL,
      predicted_at TEXT NOT NULL,
      FOREIGN KEY (zone_id) REFERENCES zones(id)
    );

    CREATE TABLE IF NOT EXISTS notifications (
      id TEXT PRIMARY KEY,
      role_target TEXT NOT NULL,
      complaint_id TEXT,
      tracking_code TEXT,
      message TEXT NOT NULL,
      read_status INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS route_plans (
      id TEXT PRIMARY KEY,
      vehicle_id TEXT NOT NULL,
      ordered_stop_ids TEXT NOT NULL,
      baseline_distance_km REAL NOT NULL,
      optimized_distance_km REAL NOT NULL,
      estimated_duration_min INTEGER NOT NULL,
      created_at TEXT NOT NULL
    );
  `);

  const countRow = db.prepare('SELECT COUNT(*) as count FROM zones').get() as { count: number };
  if (countRow.count === 0) {
    seedInitialData();
  }
}

function hoursAgoIso(hours: number): string {
  return new Date(Date.now() - hours * 3600_000).toISOString();
}

function seedInitialData(): void {
  const now = new Date().toISOString();

  // Seed default accounts for the 3 roles (plus citizen registration supported)
  const insertUser = db.prepare(`
    INSERT INTO users (id, name, email, password_hash, role, worker_id, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `);
  const defaultPass = process.env.WASTEWISE_DEMO_PASS || 'wastewise-portal';
  insertUser.run('usr-citizen-1', 'Hannah Alvarez', 'citizen@wastewise.city', hashPassword(defaultPass), 'citizen', null, now);
  insertUser.run('usr-admin-1', 'Director Raj Sharma', 'officer@wastewise.city', hashPassword(defaultPass), 'admin', null, now);
  insertUser.run('usr-worker-1', 'Elena Vance', 'crew@wastewise.city', hashPassword(defaultPass), 'worker', 'wrk-01', now);

  const zones: Zone[] = [
    {
      id: 'Z-01',
      name: 'Civic Center & Market Corridor',
      district: 'Central District',
      population: 34200,
      centerLat: 37.7793,
      centerLng: -122.4192,
      baseFillRateKgPerHr: 54,
      lastCollectedAt: hoursAgoIso(19.5),
      ambientTempC: 22.4,
      festivalSurge: true,
      landUse: 'Transit Corridor',
      slaTargetHours: 6,
      priorityScore: 91,
      predictedOverflowHours: 1.8,
      riskTier: 'Critical',
      aiRationale:
        'High footfall transit hub with active evening market event surge, 19.5h since last sweep, and repeated overflowing bin reports.',
      nextScheduledWindow: 'Immediate Priority Dispatch',
    },
    {
      id: 'Z-02',
      name: 'Mission & 16th Produce Hub',
      district: 'Mission District',
      population: 41500,
      centerLat: 37.7651,
      centerLng: -122.4197,
      baseFillRateKgPerHr: 68,
      lastCollectedAt: hoursAgoIso(17),
      ambientTempC: 24.1,
      festivalSurge: false,
      landUse: 'Commercial Market',
      slaTargetHours: 4,
      priorityScore: 95,
      predictedOverflowHours: 1.2,
      riskTier: 'Critical',
      aiRationale:
        'Organic produce surplus and cardboard volume spiked 38% post-delivery window; immediate organic tipper dispatch recommended.',
      nextScheduledWindow: 'Today 21:15 (Unit WW-TRK-02)',
    },
    {
      id: 'Z-03',
      name: 'SoMa Commercial & 4th St',
      district: 'South of Market',
      population: 22800,
      centerLat: 37.7786,
      centerLng: -122.4056,
      baseFillRateKgPerHr: 36,
      lastCollectedAt: hoursAgoIso(11),
      ambientTempC: 21.0,
      festivalSurge: false,
      landUse: 'Commercial Market',
      slaTargetHours: 8,
      priorityScore: 68,
      predictedOverflowHours: 5.4,
      riskTier: 'Elevated',
      aiRationale:
        'Moderate packaging accumulation and e-waste curb drop flagged near 4th & Howard; schedule within afternoon window.',
      nextScheduledWindow: 'Tomorrow 06:30',
    },
    {
      id: 'Z-04',
      name: 'Chinatown & Stockton Alleyways',
      district: 'Chinatown',
      population: 38900,
      centerLat: 37.7941,
      centerLng: -122.4078,
      baseFillRateKgPerHr: 58,
      lastCollectedAt: hoursAgoIso(15.5),
      ambientTempC: 21.8,
      festivalSurge: true,
      landUse: 'Mixed Alley',
      slaTargetHours: 5,
      priorityScore: 86,
      predictedOverflowHours: 2.5,
      riskTier: 'Critical',
      aiRationale:
        'High-density alley containers approaching 92% capacity with illegal crate dumping obstructing curb clearance.',
      nextScheduledWindow: 'Tonight 22:00',
    },
    {
      id: 'Z-05',
      name: 'Tenderloin & Turk St Grid',
      district: 'Tenderloin',
      population: 31400,
      centerLat: 37.7834,
      centerLng: -122.4148,
      baseFillRateKgPerHr: 49,
      lastCollectedAt: hoursAgoIso(13),
      ambientTempC: 22.0,
      festivalSurge: false,
      landUse: 'Residential Dense',
      slaTargetHours: 6,
      priorityScore: 79,
      predictedOverflowHours: 3.6,
      riskTier: 'Elevated',
      aiRationale:
        'Sustained residential container turnover and open overflow reports near Turk St require evening sweep.',
      nextScheduledWindow: 'Tonight 23:00',
    },
    {
      id: 'Z-06',
      name: 'Embarcadero Ferry Waterfront',
      district: 'Waterfront',
      population: 14600,
      centerLat: 37.7955,
      centerLng: -122.3937,
      baseFillRateKgPerHr: 29,
      lastCollectedAt: hoursAgoIso(5.5),
      ambientTempC: 19.6,
      festivalSurge: false,
      landUse: 'Waterfront',
      slaTargetHours: 10,
      priorityScore: 34,
      predictedOverflowHours: 11.2,
      riskTier: 'Nominal',
      aiRationale:
        'Recent morning compactor sweep cleared primary bins; accumulation remains well below overflow threshold.',
      nextScheduledWindow: 'Tomorrow 08:00',
    },
  ];

  const insertZone = db.prepare(`
    INSERT INTO zones (
      id, name, district, population, center_lat, center_lng, base_fill_rate_kg_hr,
      last_collected_at, ambient_temp_c, festival_surge, land_use, sla_target_hours,
      priority_score, predicted_overflow_hours, risk_tier, ai_rationale, next_scheduled_window
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  for (const z of zones) {
    insertZone.run(
      z.id,
      z.name,
      z.district,
      z.population,
      z.centerLat,
      z.centerLng,
      z.baseFillRateKgPerHr,
      z.lastCollectedAt,
      z.ambientTempC,
      z.festivalSurge ? 1 : 0,
      z.landUse,
      z.slaTargetHours,
      z.priorityScore,
      z.predictedOverflowHours,
      z.riskTier,
      z.aiRationale,
      z.nextScheduledWindow
    );
  }

  const vehicles: Vehicle[] = [
    {
      id: 'veh-01',
      code: 'WW-TRK-01',
      name: 'Compactor Unit Alpha',
      type: 'Compactor',
      driverName: 'Elena Vance',
      status: 'En Route',
      lat: 37.7775,
      lng: -122.4162,
      heading: 38,
      capacityKg: 8000,
      currentLoadKg: 3450,
      assignedZoneId: 'Z-01',
      activeStopIds: ['cmp-101', 'cmp-105'],
      breakdownNote: null,
      updatedAt: hoursAgoIso(0.05),
    },
    {
      id: 'veh-02',
      code: 'WW-TRK-02',
      name: 'Organic Tipper Beta',
      type: 'Organic Tipper',
      driverName: 'Marcus Chen',
      status: 'Collecting',
      lat: 37.7664,
      lng: -122.4209,
      heading: 185,
      capacityKg: 6500,
      currentLoadKg: 2800,
      assignedZoneId: 'Z-02',
      activeStopIds: ['cmp-102'],
      breakdownNote: null,
      updatedAt: hoursAgoIso(0.02),
    },
    {
      id: 'veh-03',
      code: 'WW-TRK-03',
      name: 'Hazmat & E-Waste Van',
      type: 'Hazmat Unit',
      driverName: 'Priya Nair',
      status: 'En Route',
      lat: 37.7812,
      lng: -122.4038,
      heading: 310,
      capacityKg: 3500,
      currentLoadKg: 950,
      assignedZoneId: 'Z-03',
      activeStopIds: ['cmp-103'],
      breakdownNote: null,
      updatedAt: hoursAgoIso(0.08),
    },
    {
      id: 'veh-04',
      code: 'WW-TRK-04',
      name: 'Heavy Grab Loader',
      type: 'Grab Loader',
      driverName: 'David Ortiz',
      status: 'Idle at Depot',
      lat: 37.7589,
      lng: -122.4041,
      heading: 0,
      capacityKg: 10000,
      currentLoadKg: 1200,
      assignedZoneId: null,
      activeStopIds: [],
      breakdownNote: null,
      updatedAt: hoursAgoIso(0.3),
    },
  ];

  const insertVehicle = db.prepare(`
    INSERT INTO vehicles (
      id, code, name, type, driver_name, status, lat, lng, heading,
      capacity_kg, current_load_kg, assigned_zone_id, active_stop_ids, breakdown_note, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  for (const v of vehicles) {
    insertVehicle.run(
      v.id,
      v.code,
      v.name,
      v.type,
      v.driverName,
      v.status,
      v.lat,
      v.lng,
      v.heading,
      v.capacityKg,
      v.currentLoadKg,
      v.assignedZoneId,
      JSON.stringify(v.activeStopIds),
      v.breakdownNote,
      v.updatedAt
    );
  }

  const workers: Worker[] = [
    {
      id: 'wrk-01',
      name: 'Elena Vance',
      phone: '+1 (415) 555-0114',
      roleTitle: 'Lead Compactor Operator',
      vehicleId: 'veh-01',
      shift: 'Afternoon (14:00–22:00)',
      availability: 'Active',
      completedToday: 6,
    },
    {
      id: 'wrk-02',
      name: 'Marcus Chen',
      phone: '+1 (415) 555-0132',
      roleTitle: 'Organic Fleet Specialist',
      vehicleId: 'veh-02',
      shift: 'Afternoon (14:00–22:00)',
      availability: 'Active',
      completedToday: 5,
    },
    {
      id: 'wrk-03',
      name: 'Priya Nair',
      phone: '+1 (415) 555-0167',
      roleTitle: 'Hazmat & E-Waste Technician',
      vehicleId: 'veh-03',
      shift: 'Afternoon (14:00–22:00)',
      availability: 'Active',
      completedToday: 3,
    },
    {
      id: 'wrk-04',
      name: 'David Ortiz',
      phone: '+1 (415) 555-0189',
      roleTitle: 'Heavy Loader Operator',
      vehicleId: 'veh-04',
      shift: 'Night (22:00–06:00)',
      availability: 'Active',
      completedToday: 2,
    },
  ];

  const insertWorker = db.prepare(`
    INSERT INTO workers (id, name, phone, role_title, vehicle_id, shift, availability, completed_today)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `);
  for (const w of workers) {
    insertWorker.run(w.id, w.name, w.phone, w.roleTitle, w.vehicleId, w.shift, w.availability, w.completedToday);
  }

  const complaints: Array<
    Omit<
      Complaint,
      'zoneName' | 'assignedVehicleName' | 'assignedWorkerName' | 'events' | 'duplicateClusterCount'
    >
  > = [
    {
      id: 'cmp-101',
      trackingCode: 'WW-2026-1041',
      userId: 'usr-citizen-1',
      reporterName: 'Hannah Alvarez',
      reporterContact: 'hannah.alvarez@civicmail.org',
      language: 'en',
      zoneId: 'Z-01',
      address: '1155 Market St, San Francisco, CA',
      lat: 37.7796,
      lng: -122.4139,
      category: 'Overflowing Bin',
      severity: 'Critical',
      status: 'In Transit',
      description:
        'Public corner bin completely full with 14+ tied bags piled around pedestrian walkway outside bakery.',
      photoUrl: '/src/assets/images/waste_overflow_bin_1796100297499.jpg',
      afterPhotoUrl: null,
      aiConfidence: 0.96,
      aiSummary:
        'Severe sidewalk bin overflow with ~185 kg bagged mixed municipal refuse encroaching on pedestrian zone.',
      estimatedVolumeKg: 185,
      overflowRiskScore: 93,
      assignedVehicleId: 'veh-01',
      assignedWorkerId: 'wrk-01',
      duplicateOfId: null,
      citizenRating: null,
      citizenFeedback: null,
      createdAt: hoursAgoIso(4.2),
      updatedAt: hoursAgoIso(0.4),
    },
    {
      id: 'cmp-102',
      trackingCode: 'WW-2026-1042',
      userId: null,
      reporterName: 'Carlos Mendez',
      reporterContact: '+1 (415) 555-0148',
      language: 'en',
      zoneId: 'Z-02',
      address: '3040 16th St, San Francisco, CA',
      lat: 37.7649,
      lng: -122.4204,
      category: 'Organic / Market Waste',
      severity: 'Critical',
      status: 'Assigned',
      description:
        'Large mound of produce boxes and spoiled vegetables left along loading curb next to fresh market.',
      photoUrl: '/src/assets/images/waste_organic_market_1796100299415.jpg',
      afterPhotoUrl: null,
      aiConfidence: 0.94,
      aiSummary:
        'High-perishability organic produce & wet corrugated cardboard (~310 kg); high odor and vector risk.',
      estimatedVolumeKg: 310,
      overflowRiskScore: 96,
      assignedVehicleId: 'veh-02',
      assignedWorkerId: 'wrk-02',
      duplicateOfId: null,
      citizenRating: null,
      citizenFeedback: null,
      createdAt: hoursAgoIso(3.1),
      updatedAt: hoursAgoIso(0.7),
    },
    {
      id: 'cmp-103',
      trackingCode: 'WW-2026-1043',
      userId: null,
      reporterName: 'Nadia Patel',
      reporterContact: 'n.patel@soma-neighborhood.org',
      language: 'en',
      zoneId: 'Z-03',
      address: '820 Howard St, San Francisco, CA',
      lat: 37.7824,
      lng: -122.4036,
      category: 'Hazardous / E-Waste',
      severity: 'High',
      status: 'Assigned',
      description:
        'Multiple CRT computer monitors, power supplies, and tangled cables dumped beside residential curb.',
      photoUrl: '/src/assets/images/waste_ewaste_pile_1796100298970.jpg',
      afterPhotoUrl: null,
      aiConfidence: 0.97,
      aiSummary:
        'Electronic waste cluster containing CRT displays and leaded solder components (~240 kg); requires specialized hazmat van.',
      estimatedVolumeKg: 240,
      overflowRiskScore: 81,
      assignedVehicleId: 'veh-03',
      assignedWorkerId: 'wrk-03',
      duplicateOfId: null,
      citizenRating: null,
      citizenFeedback: null,
      createdAt: hoursAgoIso(6.5),
      updatedAt: hoursAgoIso(1.2),
    },
    {
      id: 'cmp-104',
      trackingCode: 'WW-2026-1044',
      userId: null,
      reporterName: 'Kevin Wong',
      reporterContact: 'kwong@chinatownwatch.org',
      language: 'en',
      zoneId: 'Z-04',
      address: '42 Ross Alley, San Francisco, CA',
      lat: 37.7951,
      lng: -122.4071,
      category: 'Illegal Dumping',
      severity: 'Critical',
      status: 'Triaged',
      description:
        'Unmarked black contractor bags and broken wooden produce crates blocking service alley access.',
      photoUrl: '/src/assets/images/waste_illegal_dump_1796100297493.jpg',
      afterPhotoUrl: null,
      aiConfidence: 0.93,
      aiSummary:
        'Unpermitted alley dumping of mixed bagged waste and splintered timber crates (~275 kg) obstructing fire lane.',
      estimatedVolumeKg: 275,
      overflowRiskScore: 89,
      assignedVehicleId: null,
      assignedWorkerId: null,
      duplicateOfId: null,
      citizenRating: null,
      citizenFeedback: null,
      createdAt: hoursAgoIso(2.4),
      updatedAt: hoursAgoIso(1.8),
    },
    {
      id: 'cmp-105',
      trackingCode: 'WW-2026-1045',
      userId: null,
      reporterName: 'Miriam Foster',
      reporterContact: 'mfoster@civiccenter.net',
      language: 'en',
      zoneId: 'Z-01',
      address: '350 McAllister St, San Francisco, CA',
      lat: 37.7803,
      lng: -122.4181,
      category: 'Overflowing Bin',
      severity: 'High',
      status: 'Assigned',
      description:
        'Dual-stream plaza receptacles overflowing after morning commuter rush; lid cannot close.',
      photoUrl: null,
      afterPhotoUrl: null,
      aiConfidence: 0.88,
      aiSummary:
        'Commuter corridor container saturation (~140 kg); scheduled on Compactor Unit Alpha active loop.',
      estimatedVolumeKg: 140,
      overflowRiskScore: 84,
      assignedVehicleId: 'veh-01',
      assignedWorkerId: 'wrk-01',
      duplicateOfId: null,
      citizenRating: null,
      citizenFeedback: null,
      createdAt: hoursAgoIso(5.0),
      updatedAt: hoursAgoIso(0.9),
    },
    {
      id: 'cmp-106',
      trackingCode: 'WW-2026-1046',
      userId: null,
      reporterName: 'Srinivas Rao',
      reporterContact: '+1 (415) 555-0192',
      language: 'te',
      zoneId: 'Z-05',
      address: '245 Turk St, San Francisco, CA',
      lat: 37.7829,
      lng: -122.4132,
      category: 'Overflowing Bin',
      severity: 'High',
      status: 'Reported',
      description:
        'బస్సు స్టాప్ పక్కన ఉన్న చెత్త డబ్బా నిండిపోయి వీధిలో చెత్త పేరుకుపోయింది. తక్షణమే శుభ్రం చేయగలరు.',
      photoUrl: null,
      afterPhotoUrl: null,
      aiConfidence: 0.85,
      aiSummary:
        'High-density residential bin spillover near bus shelter (~160 kg) requiring priority evening compaction.',
      estimatedVolumeKg: 160,
      overflowRiskScore: 78,
      assignedVehicleId: null,
      assignedWorkerId: null,
      duplicateOfId: null,
      citizenRating: null,
      citizenFeedback: null,
      createdAt: hoursAgoIso(1.6),
      updatedAt: hoursAgoIso(1.6),
    },
    {
      id: 'cmp-107',
      trackingCode: 'WW-2026-1047',
      userId: 'usr-citizen-1',
      reporterName: 'Grace Lin',
      reporterContact: 'glin@bayfront.org',
      language: 'en',
      zoneId: 'Z-06',
      address: '1 Ferry Building Plaza, San Francisco, CA',
      lat: 37.7956,
      lng: -122.3935,
      category: 'Overflowing Bin',
      severity: 'Medium',
      status: 'Collected',
      description: 'Weekend food stall packaging overflow near south promenade kiosk.',
      photoUrl: '/src/assets/images/waste_overflow_bin_1796100297499.jpg',
      afterPhotoUrl: null,
      aiConfidence: 0.91,
      aiSummary: 'Cleared by morning waterfront sweep; area restored to nominal capacity.',
      estimatedVolumeKg: 95,
      overflowRiskScore: 22,
      assignedVehicleId: 'veh-01',
      assignedWorkerId: 'wrk-01',
      duplicateOfId: null,
      citizenRating: 5,
      citizenFeedback: 'Crew arrived within 3 hours and washed down the promenade curb.',
      createdAt: hoursAgoIso(14.0),
      updatedAt: hoursAgoIso(5.5),
    },
    {
      id: 'cmp-108',
      trackingCode: 'WW-2026-1048',
      userId: null,
      reporterName: 'Samuel Okafor',
      reporterContact: 's.okafor@missionclean.org',
      language: 'en',
      zoneId: 'Z-02',
      address: '2140 Mission St, San Francisco, CA',
      lat: 37.7628,
      lng: -122.4191,
      category: 'Construction Debris',
      severity: 'Medium',
      status: 'Triaged',
      description: 'Discarded drywall sheets and broken tile buckets stacked near corner tree well.',
      photoUrl: null,
      afterPhotoUrl: null,
      aiConfidence: 0.87,
      aiSummary: 'Inert renovation debris (~220 kg); requires Grab Loader rather than standard compactor.',
      estimatedVolumeKg: 220,
      overflowRiskScore: 74,
      assignedVehicleId: null,
      assignedWorkerId: null,
      duplicateOfId: null,
      citizenRating: null,
      citizenFeedback: null,
      createdAt: hoursAgoIso(7.3),
      updatedAt: hoursAgoIso(4.0),
    },
    {
      id: 'cmp-109',
      trackingCode: 'WW-2026-1049',
      userId: null,
      reporterName: 'Lakshmi Devi',
      reporterContact: '+1 (415) 555-0211',
      language: 'en',
      zoneId: 'Z-01',
      address: '1149 Market St, San Francisco, CA',
      lat: 37.7794,
      lng: -122.4136,
      category: 'Overflowing Bin',
      severity: 'High',
      status: 'Triaged',
      description: 'Same corner bin cluster spilling bags toward streetcar boarding island.',
      photoUrl: null,
      afterPhotoUrl: null,
      aiConfidence: 0.9,
      aiSummary: 'Spatial proximity match (42m from WW-2026-1041) — candidate for duplicate task merge.',
      estimatedVolumeKg: 75,
      overflowRiskScore: 86,
      assignedVehicleId: null,
      assignedWorkerId: null,
      duplicateOfId: 'cmp-101',
      citizenRating: null,
      citizenFeedback: null,
      createdAt: hoursAgoIso(1.1),
      updatedAt: hoursAgoIso(1.0),
    },
  ];

  const insertComplaint = db.prepare(`
    INSERT INTO complaints (
      id, tracking_code, user_id, reporter_name, reporter_contact, language, zone_id, address,
      lat, lng, category, severity, status, description, photo_url, after_photo_url,
      ai_confidence, ai_summary, estimated_volume_kg, overflow_risk_score,
      assigned_vehicle_id, assigned_worker_id, duplicate_of_id, citizen_rating, citizen_feedback,
      created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  const insertEvent = db.prepare(`
    INSERT INTO complaint_events (complaint_id, status, note, actor, created_at)
    VALUES (?, ?, ?, ?, ?)
  `);

  for (const c of complaints) {
    insertComplaint.run(
      c.id,
      c.trackingCode,
      c.userId ?? null,
      c.reporterName,
      c.reporterContact,
      c.language,
      c.zoneId,
      c.address,
      c.lat,
      c.lng,
      c.category,
      c.severity,
      c.status,
      c.description,
      c.photoUrl,
      c.afterPhotoUrl,
      c.aiConfidence,
      c.aiSummary,
      c.estimatedVolumeKg,
      c.overflowRiskScore,
      c.assignedVehicleId,
      c.assignedWorkerId,
      c.duplicateOfId,
      c.citizenRating,
      c.citizenFeedback,
      c.createdAt,
      c.updatedAt
    );

    insertEvent.run(c.id, 'Reported', 'Citizen report submitted with geotagged coordinates.', c.reporterName, c.createdAt);
    if (c.status !== 'Reported') {
      insertEvent.run(
        c.id,
        'Triaged',
        `AI triage classified as ${c.category} (${c.severity}) — est. ${c.estimatedVolumeKg} kg.`,
        'WasteWise Intelligence Engine',
        hoursAgoIso(Math.max(0.2, (Date.now() - new Date(c.createdAt).getTime()) / 3600_000 - 0.3))
      );
    }
    if (c.status === 'Assigned' || c.status === 'In Transit' || c.status === 'Collected') {
      insertEvent.run(
        c.id,
        'Assigned',
        `Dispatched to ${c.assignedVehicleId ?? 'municipal unit'}.`,
        'Municipal Dispatch',
        hoursAgoIso(0.9)
      );
    }
    if (c.status === 'In Transit' || c.status === 'Collected') {
      insertEvent.run(
        c.id,
        'In Transit',
        'Collection crew en route to tagged location.',
        'Fleet Telemetry',
        hoursAgoIso(0.4)
      );
    }
    if (c.status === 'Collected') {
      insertEvent.run(c.id, 'Collected', 'Waste cleared and curb sanitized.', 'Field Crew', c.updatedAt);
    }
  }

  // Seed historical collection logs for ML validation
  const insertHist = db.prepare(`
    INSERT INTO collection_history (id, zone_id, vehicle_code, collected_at, waste_quantity_kg, predicted_score_at_collection)
    VALUES (?, ?, ?, ?, ?, ?)
  `);
  insertHist.run('hist-01', 'Z-06', 'WW-TRK-01', hoursAgoIso(5.5), 890, 82);
  insertHist.run('hist-02', 'Z-02', 'WW-TRK-02', hoursAgoIso(17.0), 1240, 93);
  insertHist.run('hist-03', 'Z-01', 'WW-TRK-01', hoursAgoIso(19.5), 1120, 89);
  insertHist.run('hist-04', 'Z-04', 'WW-TRK-04', hoursAgoIso(15.5), 980, 84);

  // Seed notifications
  const insertNotif = db.prepare(`
    INSERT INTO notifications (id, role_target, complaint_id, tracking_code, message, read_status, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `);
  insertNotif.run(
    'ntf-01',
    'citizen',
    'cmp-101',
    'WW-2026-1041',
    'Compactor Unit Alpha (WW-TRK-01) is In Transit to 1155 Market St.',
    0,
    hoursAgoIso(0.4)
  );
  insertNotif.run(
    'ntf-02',
    'admin',
    'cmp-109',
    'WW-2026-1049',
    'Duplicate cluster detected: WW-2026-1049 is 42m from WW-2026-1041.',
    0,
    hoursAgoIso(1.0)
  );
  insertNotif.run(
    'ntf-03',
    'worker',
    'cmp-102',
    'WW-2026-1042',
    'Priority Critical stop assigned at 3040 16th St (Mission Produce Hub).',
    0,
    hoursAgoIso(0.7)
  );
}

export function getUserByEmail(email: string): (AuthUser & { passwordHash: string }) | null {
  const row = db
    .prepare('SELECT * FROM users WHERE LOWER(email) = LOWER(?)')
    .get(email.trim()) as Record<string, unknown> | undefined;
  if (!row) return null;
  return {
    id: String(row.id),
    name: String(row.name),
    email: String(row.email),
    role: String(row.role) as UserRole,
    workerId: row.worker_id ? String(row.worker_id) : null,
    passwordHash: String(row.password_hash),
  };
}

export function getFirstUserByRole(role: UserRole): AuthUser | null {
  const row = db.prepare('SELECT * FROM users WHERE role = ? LIMIT 1').get(role) as
    | Record<string, unknown>
    | undefined;
  if (!row) return null;
  return {
    id: String(row.id),
    name: String(row.name),
    email: String(row.email),
    role: String(row.role) as UserRole,
    workerId: row.worker_id ? String(row.worker_id) : null,
  };
}

export function createUserAccount(input: {
  name: string;
  email: string;
  passwordHash: string;
  role: UserRole;
}): AuthUser {
  const id = `usr-${Date.now().toString(36)}`;
  const now = new Date().toISOString();
  db.prepare(
    'INSERT INTO users (id, name, email, password_hash, role, worker_id, created_at) VALUES (?, ?, ?, ?, ?, NULL, ?)'
  ).run(id, input.name, input.email.toLowerCase(), input.passwordHash, input.role, now);
  return {
    id,
    name: input.name,
    email: input.email.toLowerCase(),
    role: input.role,
    workerId: null,
  };
}

export function getAllZones(): Zone[] {
  const rows = db
    .prepare(
      `SELECT z.*,
        (SELECT COUNT(*) FROM complaints c WHERE c.zone_id = z.id AND c.status != 'Collected') as active_complaints,
        (SELECT COALESCE(SUM(c.estimated_volume_kg), 0) FROM complaints c WHERE c.zone_id = z.id AND c.status != 'Collected') as complaint_kg
       FROM zones z
       ORDER BY z.priority_score DESC, z.predicted_overflow_hours ASC`
    )
    .all() as Array<Record<string, unknown>>;

  return rows.map((r) => {
    const hoursSince = Math.max(
      0.5,
      (Date.now() - new Date(String(r.last_collected_at)).getTime()) / 3600_000
    );
    const baseFill = Number(r.base_fill_rate_kg_hr);
    const complaintKg = Number(r.complaint_kg ?? 0);
    return {
      id: String(r.id),
      name: String(r.name),
      district: String(r.district),
      population: Number(r.population),
      centerLat: Number(r.center_lat),
      centerLng: Number(r.center_lng),
      baseFillRateKgPerHr: baseFill,
      lastCollectedAt: String(r.last_collected_at),
      ambientTempC: Number(r.ambient_temp_c),
      festivalSurge: Boolean(r.festival_surge),
      landUse: String(r.land_use) as Zone['landUse'],
      slaTargetHours: Number(r.sla_target_hours),
      priorityScore: Number(r.priority_score),
      predictedOverflowHours: Number(r.predicted_overflow_hours),
      riskTier: String(r.risk_tier) as Zone['riskTier'],
      aiRationale: String(r.ai_rationale),
      nextScheduledWindow: String(r.next_scheduled_window),
      activeComplaints: Number(r.active_complaints ?? 0),
      estimatedAccumulatedKg: Math.round(baseFill * hoursSince + complaintKg),
      predictionAccuracyPct: 91,
    };
  });
}

export function getAllComplaints(filters?: { status?: string; search?: string }): Complaint[] {
  const conditions: string[] = [];
  const params: Array<string> = [];

  if (filters?.status && filters.status !== 'All') {
    conditions.push('c.status = ?');
    params.push(filters.status);
  }

  if (filters?.search && filters.search.trim().length > 0) {
    const q = `%${filters.search.trim().toLowerCase()}%`;
    conditions.push(
      '(LOWER(c.tracking_code) LIKE ? OR LOWER(c.address) LIKE ? OR LOWER(c.description) LIKE ? OR LOWER(z.name) LIKE ?)'
    );
    params.push(q, q, q, q);
  }

  const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
  const sql = `
    SELECT c.*, z.name as zone_name, v.code as vehicle_code, w.name as worker_name,
      (SELECT COUNT(*) FROM complaints d WHERE d.duplicate_of_id = c.id) as dup_count
    FROM complaints c
    LEFT JOIN zones z ON c.zone_id = z.id
    LEFT JOIN vehicles v ON c.assigned_vehicle_id = v.id
    LEFT JOIN workers w ON c.assigned_worker_id = w.id
    ${whereClause}
    ORDER BY
      CASE WHEN c.status = 'Collected' THEN 1 ELSE 0 END ASC,
      c.overflow_risk_score DESC,
      c.created_at DESC
  `;

  const rows = db.prepare(sql).all(...params) as Array<Record<string, unknown>>;
  return rows.map(mapComplaintRow);
}

export function getComplaintByIdOrCode(idOrCode: string): Complaint | null {
  const row = db
    .prepare(
      `SELECT c.*, z.name as zone_name, v.code as vehicle_code, w.name as worker_name,
        (SELECT COUNT(*) FROM complaints d WHERE d.duplicate_of_id = c.id) as dup_count
       FROM complaints c
       LEFT JOIN zones z ON c.zone_id = z.id
       LEFT JOIN vehicles v ON c.assigned_vehicle_id = v.id
       LEFT JOIN workers w ON c.assigned_worker_id = w.id
       WHERE c.id = ? OR UPPER(c.tracking_code) = UPPER(?)`
    )
    .get(idOrCode, idOrCode) as Record<string, unknown> | undefined;

  if (!row) return null;
  const complaint = mapComplaintRow(row);
  const events = db
    .prepare('SELECT * FROM complaint_events WHERE complaint_id = ? ORDER BY id ASC')
    .all(complaint.id) as Array<Record<string, unknown>>;

  complaint.events = events.map(
    (e): ComplaintEvent => ({
      id: Number(e.id),
      complaintId: String(e.complaint_id),
      status: String(e.status) as ComplaintStatus,
      note: String(e.note),
      actor: String(e.actor),
      createdAt: String(e.created_at),
    })
  );

  return complaint;
}

function mapComplaintRow(r: Record<string, unknown>): Complaint {
  return {
    id: String(r.id),
    trackingCode: String(r.tracking_code),
    userId: r.user_id ? String(r.user_id) : null,
    reporterName: String(r.reporter_name),
    reporterContact: String(r.reporter_contact),
    language: (r.language === 'te' ? 'te' : 'en') as 'en' | 'te',
    zoneId: String(r.zone_id),
    zoneName: r.zone_name ? String(r.zone_name) : undefined,
    address: String(r.address),
    lat: Number(r.lat),
    lng: Number(r.lng),
    category: String(r.category) as WasteCategory,
    severity: String(r.severity) as SeverityLevel,
    status: String(r.status) as ComplaintStatus,
    description: String(r.description),
    photoUrl: r.photo_url ? String(r.photo_url) : null,
    afterPhotoUrl: r.after_photo_url ? String(r.after_photo_url) : null,
    aiConfidence: Number(r.ai_confidence),
    aiSummary: String(r.ai_summary),
    estimatedVolumeKg: Number(r.estimated_volume_kg),
    overflowRiskScore: Number(r.overflow_risk_score),
    assignedVehicleId: r.assigned_vehicle_id ? String(r.assigned_vehicle_id) : null,
    assignedVehicleName: r.vehicle_code ? String(r.vehicle_code) : null,
    assignedWorkerId: r.assigned_worker_id ? String(r.assigned_worker_id) : null,
    assignedWorkerName: r.worker_name ? String(r.worker_name) : null,
    duplicateOfId: r.duplicate_of_id ? String(r.duplicate_of_id) : null,
    duplicateClusterCount: Number(r.dup_count ?? 0),
    citizenRating: r.citizen_rating !== null && r.citizen_rating !== undefined ? Number(r.citizen_rating) : null,
    citizenFeedback: r.citizen_feedback ? String(r.citizen_feedback) : null,
    createdAt: String(r.created_at),
    updatedAt: String(r.updated_at),
  };
}

export function findNearestZone(lat: number, lng: number): Zone {
  const zones = getAllZones();
  let best = zones[0];
  let bestDist = Number.POSITIVE_INFINITY;
  for (const z of zones) {
    const dLat = z.centerLat - lat;
    const dLng = z.centerLng - lng;
    const d2 = dLat * dLat + dLng * dLng;
    if (d2 < bestDist) {
      bestDist = d2;
      best = z;
    }
  }
  return best;
}

export function findNearbyDuplicateComplaint(lat: number, lng: number): Complaint | null {
  const active = getAllComplaints().filter((c) => c.status !== 'Collected' && !c.duplicateOfId);
  for (const c of active) {
    const dLatM = (c.lat - lat) * 111_000;
    const dLngM = (c.lng - lng) * 88_000;
    const distMeters = Math.sqrt(dLatM * dLatM + dLngM * dLngM);
    if (distMeters <= 160) {
      return c;
    }
  }
  return null;
}

export function createNotification(input: {
  roleTarget: UserRole | 'all';
  complaintId?: string | null;
  trackingCode?: string | null;
  message: string;
}): void {
  db.prepare(
    'INSERT INTO notifications (id, role_target, complaint_id, tracking_code, message, read_status, created_at) VALUES (?, ?, ?, ?, ?, 0, ?)'
  ).run(
    `ntf-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    input.roleTarget,
    input.complaintId ?? null,
    input.trackingCode ?? null,
    input.message,
    new Date().toISOString()
  );
}

export function getNotifications(role?: string): AppNotification[] {
  const rows = role
    ? (db
        .prepare(
          "SELECT * FROM notifications WHERE role_target = ? OR role_target = 'all' ORDER BY created_at DESC LIMIT 20"
        )
        .all(role) as Array<Record<string, unknown>>)
    : (db.prepare('SELECT * FROM notifications ORDER BY created_at DESC LIMIT 20').all() as Array<
        Record<string, unknown>
      >);

  return rows.map((r) => ({
    id: String(r.id),
    roleTarget: String(r.role_target) as AppNotification['roleTarget'],
    complaintId: r.complaint_id ? String(r.complaint_id) : null,
    trackingCode: r.tracking_code ? String(r.tracking_code) : null,
    message: String(r.message),
    readStatus: Boolean(r.read_status),
    createdAt: String(r.created_at),
  }));
}

export function markNotificationsRead(): void {
  db.prepare('UPDATE notifications SET read_status = 1').run();
}

export function createComplaint(input: {
  userId?: string | null;
  reporterName: string;
  reporterContact: string;
  language: 'en' | 'te';
  address: string;
  lat: number;
  lng: number;
  category: WasteCategory;
  severity: SeverityLevel;
  description: string;
  photoUrl: string | null;
  aiConfidence: number;
  aiSummary: string;
  estimatedVolumeKg: number;
  overflowRiskScore: number;
}): { complaint: Complaint; duplicateCandidate: Complaint | null } {
  const zone = findNearestZone(input.lat, input.lng);
  const duplicateCandidate = findNearbyDuplicateComplaint(input.lat, input.lng);
  const now = new Date().toISOString();
  const id = `cmp-${Date.now().toString(36)}`;
  const countRow = db.prepare('SELECT COUNT(*) as cnt FROM complaints').get() as { cnt: number };
  const trackingCode = `WW-2026-${1041 + countRow.cnt}`;
  const initialStatus: ComplaintStatus = input.photoUrl ? 'Triaged' : 'Reported';

  db.prepare(`
    INSERT INTO complaints (
      id, tracking_code, user_id, reporter_name, reporter_contact, language, zone_id, address,
      lat, lng, category, severity, status, description, photo_url, after_photo_url,
      ai_confidence, ai_summary, estimated_volume_kg, overflow_risk_score,
      assigned_vehicle_id, assigned_worker_id, duplicate_of_id, citizen_rating, citizen_feedback,
      created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, ?, NULL, NULL, ?, NULL, NULL, ?, ?)
  `).run(
    id,
    trackingCode,
    input.userId ?? null,
    input.reporterName,
    input.reporterContact,
    input.language,
    zone.id,
    input.address,
    input.lat,
    input.lng,
    input.category,
    input.severity,
    initialStatus,
    input.description,
    input.photoUrl,
    input.aiConfidence,
    input.aiSummary,
    input.estimatedVolumeKg,
    input.overflowRiskScore,
    duplicateCandidate ? duplicateCandidate.id : null,
    now,
    now
  );

  db.prepare(
    'INSERT INTO complaint_events (complaint_id, status, note, actor, created_at) VALUES (?, ?, ?, ?, ?)'
  ).run(
    id,
    'Reported',
    `Citizen report submitted (${input.language === 'te' ? 'Telugu/English' : 'English'}) with geotagged coordinates.`,
    input.reporterName,
    now
  );

  if (initialStatus === 'Triaged') {
    db.prepare(
      'INSERT INTO complaint_events (complaint_id, status, note, actor, created_at) VALUES (?, ?, ?, ?, ?)'
    ).run(
      id,
      'Triaged',
      `AI triage: ${input.category} (${input.severity}), est. ${input.estimatedVolumeKg} kg.`,
      'WasteWise Intelligence Engine',
      now
    );
  }

  if (duplicateCandidate) {
    createNotification({
      roleTarget: 'admin',
      complaintId: id,
      trackingCode,
      message: `Potential duplicate report ${trackingCode} detected near ${duplicateCandidate.trackingCode} (${duplicateCandidate.address}).`,
    });
  } else {
    createNotification({
      roleTarget: 'admin',
      complaintId: id,
      trackingCode,
      message: `New ${input.severity} report ${trackingCode} registered in ${zone.name}.`,
    });
  }

  return { complaint: getComplaintByIdOrCode(id)!, duplicateCandidate };
}

export function updateComplaintStatus(
  id: string,
  updates: {
    status?: ComplaintStatus;
    assignedVehicleId?: string | null;
    assignedWorkerId?: string | null;
    afterPhotoUrl?: string | null;
    note?: string;
    actor?: string;
  }
): Complaint | null {
  const existing = getComplaintByIdOrCode(id);
  if (!existing) return null;

  const now = new Date().toISOString();
  const nextStatus = updates.status ?? existing.status;
  const nextVehicleId =
    updates.assignedVehicleId !== undefined ? updates.assignedVehicleId : existing.assignedVehicleId;
  const nextWorkerId =
    updates.assignedWorkerId !== undefined ? updates.assignedWorkerId : existing.assignedWorkerId;
  const nextAfterPhoto =
    updates.afterPhotoUrl !== undefined ? updates.afterPhotoUrl : existing.afterPhotoUrl;

  db.prepare(
    `UPDATE complaints
     SET status = ?, assigned_vehicle_id = ?, assigned_worker_id = ?, after_photo_url = ?, updated_at = ?
     WHERE id = ?`
  ).run(nextStatus, nextVehicleId, nextWorkerId, nextAfterPhoto, now, existing.id);

  const eventNote =
    updates.note?.trim() ||
    (nextStatus === 'Collected'
      ? 'Collection completed and site verified.'
      : nextVehicleId
        ? `Status updated to ${nextStatus} (Assigned to ${nextVehicleId}).`
        : `Status updated to ${nextStatus}.`);

  db.prepare(
    'INSERT INTO complaint_events (complaint_id, status, note, actor, created_at) VALUES (?, ?, ?, ?, ?)'
  ).run(existing.id, nextStatus, eventNote, updates.actor || 'Municipal Dispatcher', now);

  if (nextStatus === 'Collected') {
    db.prepare('UPDATE zones SET last_collected_at = ? WHERE id = ?').run(now, existing.zoneId);
    const zone = getAllZones().find((z) => z.id === existing.zoneId);
    db.prepare(
      'INSERT INTO collection_history (id, zone_id, vehicle_code, collected_at, waste_quantity_kg, predicted_score_at_collection) VALUES (?, ?, ?, ?, ?, ?)'
    ).run(
      `hist-${Date.now().toString(36)}`,
      existing.zoneId,
      existing.assignedVehicleName || 'WW-TRK-01',
      now,
      existing.estimatedVolumeKg,
      zone?.priorityScore ?? existing.overflowRiskScore
    );

    if (nextWorkerId) {
      db.prepare('UPDATE workers SET completed_today = completed_today + 1 WHERE id = ?').run(nextWorkerId);
    }

    createNotification({
      roleTarget: 'citizen',
      complaintId: existing.id,
      trackingCode: existing.trackingCode,
      message: `Your report ${existing.trackingCode} at ${existing.address} has been Collected & Verified.`,
    });
  } else if (nextStatus === 'Assigned' || nextStatus === 'In Transit') {
    createNotification({
      roleTarget: 'citizen',
      complaintId: existing.id,
      trackingCode: existing.trackingCode,
      message: `Report ${existing.trackingCode} is now ${nextStatus}.`,
    });
  }

  return getComplaintByIdOrCode(existing.id);
}

export function mergeDuplicateComplaint(duplicateId: string): Complaint | null {
  const dup = getComplaintByIdOrCode(duplicateId);
  if (!dup || !dup.duplicateOfId) return null;
  const parent = getComplaintByIdOrCode(dup.duplicateOfId);
  if (!parent) return null;

  const now = new Date().toISOString();
  const combinedKg = parent.estimatedVolumeKg + dup.estimatedVolumeKg;
  db.prepare('UPDATE complaints SET estimated_volume_kg = ?, updated_at = ? WHERE id = ?').run(
    combinedKg,
    now,
    parent.id
  );
  db.prepare(
    "UPDATE complaints SET status = 'Assigned', assigned_vehicle_id = ?, updated_at = ? WHERE id = ?"
  ).run(parent.assignedVehicleId, now, dup.id);

  db.prepare(
    'INSERT INTO complaint_events (complaint_id, status, note, actor, created_at) VALUES (?, ?, ?, ?, ?)'
  ).run(
    parent.id,
    parent.status,
    `Merged duplicate report ${dup.trackingCode} (+${dup.estimatedVolumeKg} kg) into primary task.`,
    'Municipal Dispatcher',
    now
  );

  db.prepare(
    'INSERT INTO complaint_events (complaint_id, status, note, actor, created_at) VALUES (?, ?, ?, ?, ?)'
  ).run(
    dup.id,
    'Assigned',
    `Consolidated into primary ticket ${parent.trackingCode} by duplicate detection.`,
    'Municipal Dispatcher',
    now
  );

  return getComplaintByIdOrCode(parent.id);
}

export function rateComplaintService(id: string, rating: number, feedback: string): Complaint | null {
  const existing = getComplaintByIdOrCode(id);
  if (!existing) return null;
  const now = new Date().toISOString();
  db.prepare(
    'UPDATE complaints SET citizen_rating = ?, citizen_feedback = ?, updated_at = ? WHERE id = ?'
  ).run(rating, feedback.trim().slice(0, 400), now, existing.id);
  return getComplaintByIdOrCode(existing.id);
}

export function getAllVehicles(): Vehicle[] {
  const rows = db.prepare('SELECT * FROM vehicles ORDER BY code ASC').all() as Array<
    Record<string, unknown>
  >;
  return rows.map((r) => ({
    id: String(r.id),
    code: String(r.code),
    name: String(r.name),
    type: String(r.type) as Vehicle['type'],
    driverName: String(r.driver_name),
    status: String(r.status) as VehicleStatus,
    lat: Number(r.lat),
    lng: Number(r.lng),
    heading: Number(r.heading),
    capacityKg: Number(r.capacity_kg),
    currentLoadKg: Number(r.current_load_kg),
    assignedZoneId: r.assigned_zone_id ? String(r.assigned_zone_id) : null,
    activeStopIds: JSON.parse(String(r.active_stop_ids || '[]')) as string[],
    breakdownNote: r.breakdown_note ? String(r.breakdown_note) : null,
    updatedAt: String(r.updated_at),
  }));
}

export function updateVehicleState(
  id: string,
  updates: Partial<
    Pick<
      Vehicle,
      'status' | 'lat' | 'lng' | 'heading' | 'currentLoadKg' | 'assignedZoneId' | 'activeStopIds' | 'breakdownNote'
    >
  >
): Vehicle | null {
  const existing = getAllVehicles().find((v) => v.id === id);
  if (!existing) return null;

  const now = new Date().toISOString();
  db.prepare(`
    UPDATE vehicles
    SET status = ?, lat = ?, lng = ?, heading = ?, current_load_kg = ?,
        assigned_zone_id = ?, active_stop_ids = ?, breakdown_note = ?, updated_at = ?
    WHERE id = ?
  `).run(
    updates.status ?? existing.status,
    updates.lat ?? existing.lat,
    updates.lng ?? existing.lng,
    updates.heading ?? existing.heading,
    updates.currentLoadKg ?? existing.currentLoadKg,
    updates.assignedZoneId !== undefined ? updates.assignedZoneId : existing.assignedZoneId,
    JSON.stringify(updates.activeStopIds ?? existing.activeStopIds),
    updates.breakdownNote !== undefined ? updates.breakdownNote : existing.breakdownNote,
    now,
    id
  );

  return getAllVehicles().find((v) => v.id === id) ?? null;
}

export function getAllWorkers(): Worker[] {
  const rows = db
    .prepare(
      `SELECT w.*, v.code as vehicle_code
       FROM workers w
       LEFT JOIN vehicles v ON w.vehicle_id = v.id
       ORDER BY w.id ASC`
    )
    .all() as Array<Record<string, unknown>>;

  return rows.map((r) => ({
    id: String(r.id),
    name: String(r.name),
    phone: String(r.phone),
    roleTitle: String(r.role_title),
    vehicleId: r.vehicle_id ? String(r.vehicle_id) : null,
    vehicleCode: r.vehicle_code ? String(r.vehicle_code) : null,
    shift: String(r.shift) as Worker['shift'],
    availability: String(r.availability) as Worker['availability'],
    completedToday: Number(r.completed_today),
  }));
}

export function updateWorkerAvailability(
  id: string,
  availability: Worker['availability'],
  vehicleId?: string | null
): Worker | null {
  const existing = getAllWorkers().find((w) => w.id === id);
  if (!existing) return null;
  db.prepare('UPDATE workers SET availability = ?, vehicle_id = ? WHERE id = ?').run(
    availability,
    vehicleId !== undefined ? vehicleId : existing.vehicleId,
    id
  );
  return getAllWorkers().find((w) => w.id === id) ?? null;
}

export function getRecentCollectionHistory(): CollectionHistoryRecord[] {
  const rows = db
    .prepare(
      `SELECT h.*, z.name as zone_name
       FROM collection_history h
       LEFT JOIN zones z ON h.zone_id = z.id
       ORDER BY h.collected_at DESC
       LIMIT 15`
    )
    .all() as Array<Record<string, unknown>>;
  return rows.map((r) => ({
    id: String(r.id),
    zoneId: String(r.zone_id),
    zoneName: r.zone_name ? String(r.zone_name) : String(r.zone_id),
    vehicleCode: String(r.vehicle_code),
    collectedAt: String(r.collected_at),
    wasteQuantityKg: Number(r.waste_quantity_kg),
    predictedScoreAtCollection: Number(r.predicted_score_at_collection),
  }));
}
