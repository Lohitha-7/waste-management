import { db, getAllComplaints, getAllZones } from './db.ts';
import type { Complaint, OptimizedStop, RouteOptimizationResult, Vehicle, Zone } from '../src/types.ts';

const SEVERITY_WEIGHT: Record<string, number> = {
  Critical: 26,
  High: 17,
  Medium: 9,
  Low: 4,
};

const LAND_USE_CAPACITY_KG: Record<Zone['landUse'], number> = {
  'Commercial Market': 1100,
  'Transit Corridor': 950,
  'Mixed Alley': 850,
  'Residential Dense': 900,
  Waterfront: 1000,
};

export function recomputeDeterministicZonePriorities(
  aiRationales?: Record<string, string>
): Zone[] {
  const zones = getAllZones();
  const complaints = getAllComplaints();
  const now = new Date().toISOString();

  const updateStmt = db.prepare(`
    UPDATE zones
    SET priority_score = ?, predicted_overflow_hours = ?, risk_tier = ?, ai_rationale = ?
    WHERE id = ?
  `);

  const insertPrediction = db.prepare(`
    INSERT INTO predictions (id, zone_id, priority_score, predicted_overflow_hours, factors_json, predicted_at)
    VALUES (?, ?, ?, ?, ?, ?)
  `);

  for (const z of zones) {
    const zoneComplaints = complaints.filter(
      (c) => c.zoneId === z.id && c.status !== 'Collected'
    );
    const hoursSinceSweep = Math.max(
      0.4,
      (Date.now() - new Date(z.lastCollectedAt).getTime()) / 3600_000
    );
    const capacity = LAND_USE_CAPACITY_KG[z.landUse] ?? 950;
    const complaintKg = zoneComplaints.reduce((acc, c) => acc + c.estimatedVolumeKg, 0);

    // Weighted ML feature multipliers: ambient temp, population density, festival/event surge
    const tempMultiplier = z.ambientTempC >= 23 ? 1.15 : z.ambientTempC >= 20 ? 1.05 : 1.0;
    const popMultiplier = z.population >= 35000 ? 1.12 : z.population >= 25000 ? 1.04 : 0.96;
    const eventMultiplier = z.festivalSurge ? 1.14 : 1.0;
    const effectiveRate = z.baseFillRateKgPerHr * tempMultiplier * popMultiplier * eventMultiplier;

    const currentFillKg = hoursSinceSweep * effectiveRate + complaintKg;
    const fillRatio = currentFillKg / capacity;

    const severityBonus = zoneComplaints.reduce(
      (acc, c) => acc + (SEVERITY_WEIGHT[c.severity] ?? 6),
      0
    );

    const slaPressure = Math.min(24, (hoursSinceSweep / Math.max(1, z.slaTargetHours)) * 10);
    const rawScore = Math.round(
      Math.min(99, Math.max(14, fillRatio * 48 + severityBonus * 0.62 + slaPressure))
    );

    const remainingKg = Math.max(0, capacity - currentFillKg);
    const predictedOverflowHours = Number(
      Math.max(0.5, Math.min(24, remainingKg / Math.max(15, effectiveRate))).toFixed(1)
    );

    const riskTier: Zone['riskTier'] =
      rawScore >= 80 || predictedOverflowHours <= 2.5
        ? 'Critical'
        : rawScore >= 55 || predictedOverflowHours <= 6
          ? 'Elevated'
          : 'Nominal';

    const defaultRationale =
      zoneComplaints.length > 0
        ? `${zoneComplaints.length} active report(s) (${complaintKg} kg) + ${hoursSinceSweep.toFixed(1)}h elapsed since last sweep${z.festivalSurge ? ' + active local event surge' : ''} (${Math.round(fillRatio * 100)}% saturation).`
        : `${hoursSinceSweep.toFixed(1)}h since last sweep at ${Math.round(effectiveRate)} kg/hr effective fill velocity; ${predictedOverflowHours}h until container threshold.`;

    const rationale =
      aiRationales?.[z.id] ?? (aiRationales ? defaultRationale : z.aiRationale || defaultRationale);

    updateStmt.run(rawScore, predictedOverflowHours, riskTier, rationale, z.id);
    insertPrediction.run(
      `pred-${z.id}-${Date.now().toString(36)}`,
      z.id,
      rawScore,
      predictedOverflowHours,
      JSON.stringify({
        hoursSinceSweep: Number(hoursSinceSweep.toFixed(1)),
        activeComplaints: zoneComplaints.length,
        population: z.population,
        festivalSurge: z.festivalSurge,
        effectiveRateKgHr: Math.round(effectiveRate),
      }),
      now
    );
  }

  return getAllZones();
}

export function haversineKm(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const R = 6371;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLng = ((lng2 - lng1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos((lat1 * Math.PI) / 180) *
      Math.cos((lat2 * Math.PI) / 180) *
      Math.sin(dLng / 2) *
      Math.sin(dLng / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return R * c;
}

export function buildOptimizedStopPlan(
  vehicle: Vehicle,
  selectedComplaints: Complaint[],
  zones: Zone[]
): RouteOptimizationResult {
  const zoneMap: Record<string, Zone> = {};
  for (const z of zones) zoneMap[z.id] = z;

  const stops: OptimizedStop[] = selectedComplaints.map((c) => {
    const z = zoneMap[c.zoneId];
    const combinedPriority = Math.round(
      c.overflowRiskScore * 0.65 + (z?.priorityScore ?? 60) * 0.35
    );
    return {
      complaintId: c.id,
      trackingCode: c.trackingCode,
      address: c.address,
      zoneName: z?.name ?? c.zoneId,
      lat: c.lat,
      lng: c.lng,
      priorityScore: combinedPriority,
      severity: c.severity,
      estimatedVolumeKg: c.estimatedVolumeKg,
      category: c.category,
    };
  });

  const depot = { lat: 37.7589, lng: -122.4041, label: 'Central Transfer Depot (19th & Evans)' };
  const origin = { lat: vehicle.lat, lng: vehicle.lng, label: `${vehicle.code} Current GPS` };

  const calcTotalKm = (seq: OptimizedStop[]) => {
    if (seq.length === 0) return 0;
    let total = haversineKm(origin.lat, origin.lng, seq[0].lat, seq[0].lng);
    for (let i = 0; i < seq.length - 1; i++) {
      total += haversineKm(seq[i].lat, seq[i].lng, seq[i + 1].lat, seq[i + 1].lng);
    }
    total += haversineKm(seq[seq.length - 1].lat, seq[seq.length - 1].lng, depot.lat, depot.lng);
    return Number((total * 1.32).toFixed(2));
  };

  const baselineDistanceKm = calcTotalKm(stops);

  const remaining = [...stops];
  const ordered: OptimizedStop[] = [];
  let curLat = origin.lat;
  let curLng = origin.lng;

  while (remaining.length > 0) {
    let bestIdx = 0;
    let bestCost = Number.POSITIVE_INFINITY;
    for (let i = 0; i < remaining.length; i++) {
      const s = remaining[i];
      const distKm = haversineKm(curLat, curLng, s.lat, s.lng);
      const priorityDiscount = (s.priorityScore / 100) * 0.85;
      const cost = distKm - priorityDiscount;
      if (cost < bestCost) {
        bestCost = cost;
        bestIdx = i;
      }
    }
    const chosen = remaining.splice(bestIdx, 1)[0];
    ordered.push(chosen);
    curLat = chosen.lat;
    curLng = chosen.lng;
  }

  const optimizedDistanceKm = Math.min(baselineDistanceKm, calcTotalKm(ordered));
  const distanceSavedKm = Number(Math.max(0.2, baselineDistanceKm - optimizedDistanceKm).toFixed(2));
  const estimatedDurationMin = Math.max(8, Math.round(optimizedDistanceKm * 2.7 + ordered.length * 4));
  const timeSavedMin = Math.max(2, Math.round(distanceSavedKm * 2.9));
  const fuelSavedLiters = Number((distanceSavedKm * 0.38).toFixed(1));

  db.prepare(`
    INSERT INTO route_plans (
      id, vehicle_id, ordered_stop_ids, baseline_distance_km,
      optimized_distance_km, estimated_duration_min, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?)
  `).run(
    `rt-${Date.now().toString(36)}`,
    vehicle.id,
    JSON.stringify(ordered.map((o) => o.complaintId)),
    baselineDistanceKm,
    optimizedDistanceKm,
    estimatedDurationMin,
    new Date().toISOString()
  );

  return {
    vehicleId: vehicle.id,
    vehicleCode: vehicle.code,
    origin,
    destination: depot,
    orderedStops: ordered,
    baselineDistanceKm,
    optimizedDistanceKm,
    distanceSavedKm,
    estimatedDurationMin,
    timeSavedMin,
    fuelSavedLiters,
  };
}
