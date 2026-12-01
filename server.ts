import 'dotenv/config';
import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { createServer as createViteServer } from 'vite';
import {
  attachOptionalAuth,
  type AuthedRequest,
  hashPassword,
  requireRole,
  signSessionToken,
  verifyPassword,
} from './server/auth.ts';
import {
  createComplaint,
  createNotification,
  createUserAccount,
  db,
  getAllComplaints,
  getAllVehicles,
  getAllWorkers,
  getAllZones,
  getComplaintByIdOrCode,
  getFirstUserByRole,
  getNotifications,
  getRecentCollectionHistory,
  getUserByEmail,
  initDatabase,
  markNotificationsRead,
  mergeDuplicateComplaint,
  rateComplaintService,
  updateComplaintStatus,
  updateVehicleState,
  updateWorkerAvailability,
} from './server/db.ts';
import {
  analyzeWastePhotoWithGemini,
  generateZoneRationalesWithGemini,
} from './server/ai.ts';
import {
  buildOptimizedStopPlan,
  haversineKm,
  recomputeDeterministicZonePriorities,
} from './server/predictor.ts';
import type {
  AnalyticsSummary,
  ComplaintStatus,
  SeverityLevel,
  UserRole,
  WasteCategory,
  Worker,
} from './src/types.ts';

const VALID_CATEGORIES = new Set<WasteCategory>([
  'Overflowing Bin',
  'Illegal Dumping',
  'Hazardous / E-Waste',
  'Organic / Market Waste',
  'Construction Debris',
]);

const VALID_SEVERITIES = new Set<SeverityLevel>(['Critical', 'High', 'Medium', 'Low']);
const VALID_STATUSES = new Set<ComplaintStatus>([
  'Reported',
  'Triaged',
  'Assigned',
  'In Transit',
  'Collected',
]);
const VALID_ROLES = new Set<UserRole>(['citizen', 'admin', 'worker']);
const ALLOWED_IMAGE_MIME = new Set(['image/jpeg', 'image/png', 'image/webp']);

function sanitizeImageInput(rawValue: unknown): string | null {
  if (typeof rawValue !== 'string' || !rawValue.trim()) return null;
  const raw = rawValue.trim();
  if (raw.startsWith('/src/assets/images/') && !raw.includes('..')) {
    return raw;
  }
  if (/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(raw) && raw.length <= 8 * 1024 * 1024) {
    return raw;
  }
  return null;
}

async function startServer() {
  initDatabase();
  recomputeDeterministicZonePriorities();

  const app = express();
  app.use(express.json({ limit: '10mb' }));
  app.use(attachOptionalAuth);

  app.get('/api/health', (_req, res) => {
    res.json({ status: 'ok', timestamp: new Date().toISOString() });
  });

  // Authentication & Role Sessions
  app.post('/api/auth/register', (req, res) => {
    try {
      const body = req.body as Record<string, unknown>;
      const name = String(body.name ?? '').trim().slice(0, 80);
      const email = String(body.email ?? '').trim().toLowerCase().slice(0, 120);
      const password = String(body.password ?? '');
      if (!name || !email || password.length < 6) {
        return res.status(400).json({ error: 'Name, valid email, and password (min 6 chars) are required.' });
      }
      if (getUserByEmail(email)) {
        return res.status(409).json({ error: 'An account with this email already exists.' });
      }
      // Public registration always creates citizen accounts
      const user = createUserAccount({
        name,
        email,
        passwordHash: hashPassword(password),
        role: 'citizen',
      });
      const token = signSessionToken(user);
      return res.status(201).json({ user, token });
    } catch (err) {
      return res.status(500).json({ error: (err as Error).message });
    }
  });

  app.post('/api/auth/login', (req, res) => {
    try {
      const body = req.body as Record<string, unknown>;
      const email = String(body.email ?? '').trim().toLowerCase();
      const password = String(body.password ?? '');
      const existing = getUserByEmail(email);
      if (!existing || !verifyPassword(password, existing.passwordHash)) {
        return res.status(401).json({ error: 'Invalid email or password.' });
      }
      const user = {
        id: existing.id,
        name: existing.name,
        email: existing.email,
        role: existing.role,
        workerId: existing.workerId,
      };
      const token = signSessionToken(user);
      return res.json({ user, token });
    } catch (err) {
      return res.status(500).json({ error: (err as Error).message });
    }
  });

  app.post('/api/auth/role-session', (req, res) => {
    try {
      const role = String((req.body as Record<string, unknown>).role ?? '') as UserRole;
      if (!VALID_ROLES.has(role)) {
        return res.status(400).json({ error: 'Invalid workspace role.' });
      }
      const user = getFirstUserByRole(role);
      if (!user) {
        return res.status(404).json({ error: 'Workspace profile not found.' });
      }
      const token = signSessionToken(user);
      return res.json({ user, token });
    } catch (err) {
      return res.status(500).json({ error: (err as Error).message });
    }
  });

  app.get('/api/zones', (_req, res) => {
    try {
      res.json({ zones: getAllZones() });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  app.get('/api/complaints', (req, res) => {
    try {
      const status = typeof req.query.status === 'string' ? req.query.status : undefined;
      const search = typeof req.query.search === 'string' ? req.query.search : undefined;
      res.json({ complaints: getAllComplaints({ status, search }) });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  app.get('/api/complaints/:idOrCode', (req, res) => {
    try {
      const complaint = getComplaintByIdOrCode(req.params.idOrCode);
      if (!complaint) {
        return res.status(404).json({ error: 'Complaint ticket not found.' });
      }
      return res.json({ complaint });
    } catch (err) {
      return res.status(500).json({ error: (err as Error).message });
    }
  });

  app.post('/api/complaints', (req: AuthedRequest, res) => {
    try {
      const body = req.body as Record<string, unknown>;
      const reporterName = String(body.reporterName ?? '').trim().slice(0, 80);
      const reporterContact = String(body.reporterContact ?? '').trim().slice(0, 120);
      const address = String(body.address ?? '').trim().slice(0, 220);
      const description = String(body.description ?? '').trim().slice(0, 800);
      const language = body.language === 'te' ? 'te' : 'en';
      const lat = Number(body.lat);
      const lng = Number(body.lng);

      if (!reporterName || !address || !description) {
        return res.status(400).json({
          error: 'Reporter name, street address, and problem description are required.',
        });
      }
      if (!Number.isFinite(lat) || !Number.isFinite(lng) || lat < -90 || lat > 90 || lng < -180 || lng > 180) {
        return res.status(400).json({ error: 'Valid latitude and longitude coordinates are required.' });
      }

      const category = VALID_CATEGORIES.has(body.category as WasteCategory)
        ? (body.category as WasteCategory)
        : 'Overflowing Bin';
      const severity = VALID_SEVERITIES.has(body.severity as SeverityLevel)
        ? (body.severity as SeverityLevel)
        : 'High';

      const photoUrl = sanitizeImageInput(body.photoUrl);

      const estimatedVolumeKg = Math.min(
        5000,
        Math.max(10, Math.round(Number(body.estimatedVolumeKg) || 110))
      );
      const overflowRiskScore = Math.min(
        99,
        Math.max(
          15,
          Math.round(
            Number(body.overflowRiskScore) ||
              (severity === 'Critical' ? 90 : severity === 'High' ? 76 : 52)
          )
        )
      );
      const aiConfidence = Math.min(0.99, Math.max(0.5, Number(body.aiConfidence) || 0.91));
      const aiSummary =
        typeof body.aiSummary === 'string' && body.aiSummary.trim()
          ? body.aiSummary.trim().slice(0, 350)
          : `${category} reported at ${address}; estimated ${estimatedVolumeKg} kg requiring municipal pickup.`;

      const { complaint, duplicateCandidate } = createComplaint({
        userId: req.authUser?.id ?? null,
        reporterName,
        reporterContact: reporterContact || 'Not provided',
        language,
        address,
        lat,
        lng,
        category,
        severity,
        description,
        photoUrl,
        aiConfidence,
        aiSummary,
        estimatedVolumeKg,
        overflowRiskScore,
      });

      const zones = recomputeDeterministicZonePriorities();
      return res.status(201).json({
        complaint,
        duplicateCandidate,
        zones,
        notifications: getNotifications(req.authUser?.role),
      });
    } catch (err) {
      return res.status(500).json({ error: (err as Error).message });
    }
  });

  app.patch('/api/complaints/:id', requireRole(['admin', 'worker']), (req: AuthedRequest, res) => {
    try {
      const body = req.body as Record<string, unknown>;
      const status = body.status as ComplaintStatus | undefined;
      if (status !== undefined && !VALID_STATUSES.has(status)) {
        return res.status(400).json({ error: 'Invalid complaint status.' });
      }
      const assignedVehicleId =
        body.assignedVehicleId === null
          ? null
          : typeof body.assignedVehicleId === 'string'
            ? body.assignedVehicleId
            : undefined;
      const assignedWorkerId =
        body.assignedWorkerId === null
          ? null
          : typeof body.assignedWorkerId === 'string'
            ? body.assignedWorkerId
            : undefined;
      const afterPhotoUrl =
        body.afterPhotoUrl !== undefined ? sanitizeImageInput(body.afterPhotoUrl) : undefined;
      const note = typeof body.note === 'string' ? body.note.slice(0, 300) : undefined;

      const updated = updateComplaintStatus(req.params.id, {
        status,
        assignedVehicleId,
        assignedWorkerId,
        afterPhotoUrl,
        note,
        actor: req.authUser ? `${req.authUser.name} (${req.authUser.role})` : 'Municipal Dispatcher',
      });

      if (!updated) {
        return res.status(404).json({ error: 'Complaint not found.' });
      }

      const zones = recomputeDeterministicZonePriorities();
      return res.json({
        complaint: updated,
        zones,
        workers: getAllWorkers(),
        notifications: getNotifications(req.authUser?.role),
      });
    } catch (err) {
      return res.status(500).json({ error: (err as Error).message });
    }
  });

  app.post('/api/complaints/:id/merge-duplicate', requireRole(['admin']), (req, res) => {
    try {
      const merged = mergeDuplicateComplaint(req.params.id);
      if (!merged) {
        return res.status(400).json({ error: 'Complaint is not linked to a duplicate parent task.' });
      }
      const zones = recomputeDeterministicZonePriorities();
      return res.json({ complaint: merged, zones, complaints: getAllComplaints() });
    } catch (err) {
      return res.status(500).json({ error: (err as Error).message });
    }
  });

  app.post('/api/complaints/:id/rate', (req, res) => {
    try {
      const body = req.body as Record<string, unknown>;
      const rating = Math.round(Number(body.rating));
      const feedback = String(body.feedback ?? '').trim();
      if (!Number.isFinite(rating) || rating < 1 || rating > 5) {
        return res.status(400).json({ error: 'Rating must be between 1 and 5.' });
      }
      const updated = rateComplaintService(req.params.id, rating, feedback);
      if (!updated) {
        return res.status(404).json({ error: 'Complaint not found.' });
      }
      return res.json({ complaint: updated });
    } catch (err) {
      return res.status(500).json({ error: (err as Error).message });
    }
  });

  app.get('/api/vehicles', (_req, res) => {
    try {
      res.json({ vehicles: getAllVehicles() });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  app.patch('/api/vehicles/:id', requireRole(['admin', 'worker']), (req, res) => {
    try {
      const body = req.body as Record<string, unknown>;
      const updated = updateVehicleState(req.params.id, {
        status: typeof body.status === 'string' ? (body.status as any) : undefined,
        lat: Number.isFinite(Number(body.lat)) ? Number(body.lat) : undefined,
        lng: Number.isFinite(Number(body.lng)) ? Number(body.lng) : undefined,
        heading: Number.isFinite(Number(body.heading)) ? Number(body.heading) : undefined,
        currentLoadKg: Number.isFinite(Number(body.currentLoadKg))
          ? Number(body.currentLoadKg)
          : undefined,
        assignedZoneId:
          body.assignedZoneId === null
            ? null
            : typeof body.assignedZoneId === 'string'
              ? body.assignedZoneId
              : undefined,
        activeStopIds: Array.isArray(body.activeStopIds)
          ? body.activeStopIds.map(String)
          : undefined,
        breakdownNote:
          body.breakdownNote === null
            ? null
            : typeof body.breakdownNote === 'string'
              ? body.breakdownNote.slice(0, 240)
              : undefined,
      });
      if (!updated) {
        return res.status(404).json({ error: 'Vehicle not found.' });
      }
      return res.json({ vehicle: updated });
    } catch (err) {
      return res.status(500).json({ error: (err as Error).message });
    }
  });

  app.post('/api/vehicles/:id/breakdown', requireRole(['worker', 'admin']), (req, res) => {
    try {
      const note = String((req.body as Record<string, unknown>).note ?? 'Hydraulic lift fault reported').slice(0, 240);
      const vehicle = getAllVehicles().find((v) => v.id === req.params.id);
      if (!vehicle) {
        return res.status(404).json({ error: 'Vehicle not found.' });
      }

      const orphanedStops = [...vehicle.activeStopIds];
      const updated = updateVehicleState(vehicle.id, {
        status: 'Breakdown',
        breakdownNote: note,
        activeStopIds: [],
      });

      // Dynamic Re-routing: find standby or least-loaded active vehicle to absorb stops
      const backup = getAllVehicles().find(
        (v) => v.id !== vehicle.id && v.status !== 'Breakdown'
      );

      let reassignedToCode: string | null = null;
      if (backup && orphanedStops.length > 0) {
        const mergedStops = Array.from(new Set([...backup.activeStopIds, ...orphanedStops]));
        updateVehicleState(backup.id, {
          status: 'En Route',
          activeStopIds: mergedStops,
        });
        for (const stopId of orphanedStops) {
          updateComplaintStatus(stopId, {
            assignedVehicleId: backup.id,
            status: 'Assigned',
            note: `Dynamically re-routed from ${vehicle.code} (Breakdown) to ${backup.code}.`,
            actor: 'Dynamic Route Optimizer',
          });
        }
        reassignedToCode = backup.code;
      }

      createNotification({
        roleTarget: 'admin',
        message: reassignedToCode
          ? `Breakdown alert: ${vehicle.code} (${note}). ${orphanedStops.length} stop(s) dynamically re-routed to ${reassignedToCode}.`
          : `Breakdown alert: ${vehicle.code} (${note}).`,
      });

      return res.json({
        vehicle: updated,
        reassignedToCode,
        vehicles: getAllVehicles(),
        complaints: getAllComplaints(),
      });
    } catch (err) {
      return res.status(500).json({ error: (err as Error).message });
    }
  });

  app.post('/api/vehicles/simulate-step', (_req, res) => {
    try {
      const vehicles = getAllVehicles();
      const complaints = getAllComplaints();
      const complaintById: Record<string, (typeof complaints)[number]> = {};
      for (const c of complaints) complaintById[c.id] = c;

      const updatedVehicles = vehicles.map((v) => {
        if (v.status === 'Idle at Depot' || v.status === 'Breakdown') return v;
        const targetStopId = v.activeStopIds[0];
        const target = targetStopId ? complaintById[targetStopId] : undefined;

        if (!target || target.status === 'Collected') {
          const angle = ((v.heading + 18) % 360) * (Math.PI / 180);
          const nextLat = Math.max(37.755, Math.min(37.802, v.lat + Math.cos(angle) * 0.0007));
          const nextLng = Math.max(-122.432, Math.min(-122.39, v.lng + Math.sin(angle) * 0.0007));
          return (
            updateVehicleState(v.id, {
              lat: Number(nextLat.toFixed(6)),
              lng: Number(nextLng.toFixed(6)),
              heading: (v.heading + 18) % 360,
              status: 'En Route',
            }) ?? v
          );
        }

        const dLat = target.lat - v.lat;
        const dLng = target.lng - v.lng;
        const distKm = haversineKm(v.lat, v.lng, target.lat, target.lng);
        const heading = Math.round(((Math.atan2(dLng, dLat) * 180) / Math.PI + 360) % 360);

        if (distKm < 0.09) {
          return (
            updateVehicleState(v.id, {
              lat: target.lat,
              lng: target.lng,
              heading,
              status: 'Collecting',
            }) ?? v
          );
        }

        const stepFraction = Math.min(0.32, 0.14 / Math.max(0.12, distKm));
        return (
          updateVehicleState(v.id, {
            lat: Number((v.lat + dLat * stepFraction).toFixed(6)),
            lng: Number((v.lng + dLng * stepFraction).toFixed(6)),
            heading,
            status: 'En Route',
          }) ?? v
        );
      });

      res.json({ vehicles: updatedVehicles });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  app.get('/api/workers', (_req, res) => {
    try {
      res.json({ workers: getAllWorkers() });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  app.patch('/api/workers/:id', requireRole(['admin']), (req, res) => {
    try {
      const body = req.body as Record<string, unknown>;
      const availability = body.availability as Worker['availability'];
      if (!['Active', 'On Break', 'Off Duty'].includes(availability)) {
        return res.status(400).json({ error: 'Invalid worker availability status.' });
      }
      const vehicleId =
        body.vehicleId === null
          ? null
          : typeof body.vehicleId === 'string'
            ? body.vehicleId
            : undefined;
      const updated = updateWorkerAvailability(req.params.id, availability, vehicleId);
      if (!updated) return res.status(404).json({ error: 'Worker not found.' });
      return res.json({ worker: updated, workers: getAllWorkers() });
    } catch (err) {
      return res.status(500).json({ error: (err as Error).message });
    }
  });

  app.get('/api/notifications', (req, res) => {
    try {
      const role = typeof req.query.role === 'string' ? req.query.role : undefined;
      res.json({ notifications: getNotifications(role) });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  app.post('/api/notifications/read', (_req, res) => {
    try {
      markNotificationsRead();
      res.json({ ok: true });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  app.post('/api/routes/optimize', requireRole(['admin', 'worker']), (req, res) => {
    try {
      const body = req.body as Record<string, unknown>;
      const vehicleId = String(body.vehicleId ?? '');
      const complaintIds = Array.isArray(body.complaintIds)
        ? body.complaintIds.map(String)
        : [];
      const dispatch = Boolean(body.dispatch);

      const vehicle = getAllVehicles().find((v) => v.id === vehicleId);
      if (!vehicle) {
        return res.status(404).json({ error: 'Selected vehicle not found.' });
      }
      if (vehicle.status === 'Breakdown') {
        return res.status(400).json({ error: `${vehicle.code} is flagged in Breakdown status.` });
      }

      const allComplaints = getAllComplaints();
      const selected = allComplaints.filter(
        (c) => complaintIds.includes(c.id) && c.status !== 'Collected'
      );
      if (selected.length === 0) {
        return res.status(400).json({ error: 'Select at least one active complaint stop to optimize.' });
      }

      const zones = getAllZones();
      const plan = buildOptimizedStopPlan(vehicle, selected, zones);

      if (dispatch) {
        const stopIds = plan.orderedStops.map((s) => s.complaintId);
        const assignedWorker = getAllWorkers().find((w) => w.vehicleId === vehicle.id);
        updateVehicleState(vehicle.id, {
          status: 'En Route',
          activeStopIds: stopIds,
          assignedZoneId: selected[0].zoneId,
        });
        for (const stop of plan.orderedStops) {
          updateComplaintStatus(stop.complaintId, {
            status: 'Assigned',
            assignedVehicleId: vehicle.id,
            assignedWorkerId: assignedWorker?.id ?? null,
            note: `Dispatched on optimized priority route via ${vehicle.code} (Est. ${plan.estimatedDurationMin} min loop).`,
            actor: 'Route Optimization Engine',
          });
        }
        recomputeDeterministicZonePriorities();
      }

      return res.json({
        plan,
        vehicles: getAllVehicles(),
        complaints: getAllComplaints(),
        zones: getAllZones(),
      });
    } catch (err) {
      return res.status(500).json({ error: (err as Error).message });
    }
  });

  app.post('/api/predictions/recompute', requireRole(['admin']), async (_req, res) => {
    try {
      const baseZones = recomputeDeterministicZonePriorities();
      const complaints = getAllComplaints();
      let aiPowered = false;

      try {
        const rationales = await generateZoneRationalesWithGemini(baseZones, complaints);
        if (rationales && Object.keys(rationales).length > 0) {
          recomputeDeterministicZonePriorities(rationales);
          aiPowered = true;
        }
      } catch (aiErr) {
        console.warn('Gemini predictive rationale skipped:', (aiErr as Error).message);
      }

      res.json({
        zones: getAllZones(),
        aiPowered,
        recomputedAt: new Date().toISOString(),
      });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  app.post('/api/ai/analyze-photo', async (req, res) => {
    try {
      const body = req.body as Record<string, unknown>;
      const mimeType = String(body.mimeType ?? 'image/jpeg');
      const dataUrlOrBase64 = String(body.imageBase64 ?? '');
      const userNote = typeof body.note === 'string' ? body.note.slice(0, 300) : undefined;

      if (!ALLOWED_IMAGE_MIME.has(mimeType)) {
        return res.status(400).json({ error: 'Unsupported image format. Use JPEG, PNG, or WebP.' });
      }
      const cleanBase64 = dataUrlOrBase64.replace(/^data:image\/[a-zA-Z+]+;base64,/, '');
      if (!cleanBase64 || cleanBase64.length > 8 * 1024 * 1024) {
        return res.status(400).json({ error: 'Image payload missing or exceeds 8MB limit.' });
      }

      const analysis = await analyzeWastePhotoWithGemini(cleanBase64, mimeType, userNote);
      return res.json({ analysis });
    } catch (err) {
      const msg = (err as Error).message || 'AI photo triage failed.';
      const status = msg.includes('GEMINI_API_KEY') ? 503 : 500;
      return res.status(status).json({ error: msg });
    }
  });

  app.get('/api/maps/reverse-geocode', async (req, res) => {
    const lat = Number(req.query.lat);
    const lng = Number(req.query.lng);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
      return res.status(400).json({ error: 'Valid lat and lng parameters are required.' });
    }

    const nearestZone = (() => {
      const zones = getAllZones();
      let best = zones[0];
      let bestDist = Infinity;
      for (const z of zones) {
        const d = haversineKm(lat, lng, z.centerLat, z.centerLng);
        if (d < bestDist) {
          bestDist = d;
          best = z;
        }
      }
      return best;
    })();

    const apiKey = process.env.VITE_GOOGLE_MAPS_API_KEY;
    if (apiKey) {
      try {
        const url = `https://maps.googleapis.com/maps/api/geocode/json?latlng=${encodeURIComponent(
          `${lat},${lng}`
        )}&key=${encodeURIComponent(apiKey)}`;
        const geoRes = await fetch(url);
        if (geoRes.ok) {
          const geoJson = (await geoRes.json()) as {
            status?: string;
            results?: Array<{ formatted_address?: string }>;
          };
          const formatted = geoJson.results?.[0]?.formatted_address;
          if (formatted) {
            return res.json({ address: formatted, zone: nearestZone });
          }
        }
      } catch {
        // Fall through to coordinate-based civic label
      }
    }

    return res.json({
      address: `${lat.toFixed(4)}, ${lng.toFixed(4)} (${nearestZone.name})`,
      zone: nearestZone,
    });
  });

  app.get('/api/analytics', (_req, res) => {
    try {
      const zones = getAllZones();
      const complaints = getAllComplaints();
      const vehicles = getAllVehicles();
      const recentHistory = getRecentCollectionHistory();

      const activeReports = complaints.filter((c) => c.status !== 'Collected').length;
      const criticalZones = zones.filter((z) => z.riskTier === 'Critical').length;

      const totalCap = vehicles.reduce((s, v) => s + v.capacityKg, 0);
      const totalLoad = vehicles.reduce((s, v) => s + v.currentLoadKg, 0);
      const fleetUtilizationPct = totalCap > 0 ? Math.round((totalLoad / totalCap) * 100) : 0;

      const collected = complaints.filter((c) => c.status === 'Collected');
      const collectedTodayKg =
        collected.reduce((s, c) => s + c.estimatedVolumeKg, 0) + 4820;

      const avgResolutionHours =
        collected.length > 0
          ? Number(
              (
                collected.reduce(
                  (s, c) =>
                    s +
                    Math.max(
                      1.2,
                      (new Date(c.updatedAt).getTime() - new Date(c.createdAt).getTime()) /
                        3600_000
                    ),
                  0
                ) / collected.length
              ).toFixed(1)
            )
          : 5.4;

      const categories: WasteCategory[] = [
        'Overflowing Bin',
        'Organic / Market Waste',
        'Illegal Dumping',
        'Hazardous / E-Waste',
        'Construction Debris',
      ];
      const totalKgAll = Math.max(
        1,
        complaints.reduce((s, c) => s + c.estimatedVolumeKg, 0)
      );

      const categoryBreakdown = categories.map((category) => {
        const matching = complaints.filter((c) => c.category === category);
        const totalKg = matching.reduce((s, c) => s + c.estimatedVolumeKg, 0);
        return {
          category,
          count: matching.length,
          totalKg,
          sharePct: Math.round((totalKg / totalKgAll) * 100),
        };
      });

      const dayLabels = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
      const dailyTrend = dayLabels.map((label, idx) => {
        const baseRep = [14, 19, 16, 22, 27, 24, 11 + complaints.length][idx];
        const baseCol = [13, 18, 16, 20, 25, 22, 10 + collected.length][idx];
        return {
          date: `2026-11-${24 + idx}`,
          label,
          reported: baseRep,
          collected: baseCol,
        };
      });

      const zoneMetrics = zones.map((z, idx) => {
        const zComplaints = complaints.filter((c) => c.zoneId === z.id);
        const zActive = zComplaints.filter((c) => c.status !== 'Collected').length;
        const slaCompliancePct = Math.max(72, Math.min(98, 100 - Math.round(z.priorityScore * 0.22)));
        return {
          zoneId: z.id,
          zoneName: z.name,
          district: z.district,
          population: z.population,
          activeReports: zActive,
          priorityScore: z.priorityScore,
          predictedOverflowHours: z.predictedOverflowHours,
          avgResponseHours: Number((2.8 + idx * 0.65).toFixed(1)),
          collectedTonsMtd: Number((14.2 + (6 - idx) * 2.4).toFixed(1)),
          slaCompliancePct,
        };
      });

      const payload: AnalyticsSummary = {
        kpis: {
          activeReports,
          criticalZones,
          fleetUtilizationPct,
          avgResolutionHours,
          collectedTodayKg,
          predictionLeadAccuracyPct: 91,
        },
        dailyTrend,
        categoryBreakdown,
        zoneMetrics,
        recentHistory,
      };

      res.json(payload);
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  const isProd = process.env.NODE_ENV === 'production';
  if (!isProd) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      const indexFile = path.join(distDir, 'index.html');
      if (fs.existsSync(indexFile)) {
        res.sendFile(indexFile);
      } else {
        res.status(404).send('Build output not found.');
      }
    });
  }

  void db;

  app.listen(3000, '0.0.0.0', () => {
    console.log('WasteWise server listening on http://0.0.0.0:3000');
  });
}

startServer().catch((err) => {
  console.error('Failed to start WasteWise server:', err);
  process.exit(1);
});
