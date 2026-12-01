import React, { useRef, useState } from 'react';
import { useMapsLibrary } from '@vis.gl/react-google-maps';
import {
  Camera,
  CheckCircle2,
  Clock,
  Crosshair,
  Loader2,
  MapPin,
  Search,
  Upload,
} from 'lucide-react';
import { useAutocompleteSuggestions } from '../hooks/useAutocompleteSuggestions.ts';
import { CATEGORY_LABELS_TE, COPY, type Lang } from '../i18n.ts';
import type {
  AuthUser,
  Complaint,
  PhotoAnalysisResult,
  SeverityLevel,
  WasteCategory,
  Zone,
} from '../types.ts';
import { MapsCanvas } from './MapsCanvas.tsx';

interface ComplaintReportViewProps {
  currentUser: AuthUser;
  zones: Zone[];
  onCreated: (complaint: Complaint) => void;
  onTrackTicket: (trackingCode: string) => void;
}

const SAMPLE_PHOTOS: Array<{ label: string; url: string; note: string }> = [
  {
    label: 'Overflowing Bin',
    url: '/src/assets/images/waste_overflow_bin_1796100297499.jpg',
    note: 'Corner public bin overflowing onto sidewalk',
  },
  {
    label: 'Illegal Dumping',
    url: '/src/assets/images/waste_illegal_dump_1796100297493.jpg',
    note: 'Bags and broken wooden crates dumped in alley',
  },
  {
    label: 'E-Waste Pile',
    url: '/src/assets/images/waste_ewaste_pile_1796100298970.jpg',
    note: 'Discarded monitors and cables near curb',
  },
  {
    label: 'Market Organic',
    url: '/src/assets/images/waste_organic_market_1796100299415.jpg',
    note: 'Produce waste and cardboard crates by loading zone',
  },
];

const CATEGORIES: WasteCategory[] = [
  'Overflowing Bin',
  'Illegal Dumping',
  'Hazardous / E-Waste',
  'Organic / Market Waste',
  'Construction Debris',
];

const SEVERITIES: SeverityLevel[] = ['Critical', 'High', 'Medium', 'Low'];

export function ComplaintReportView({
  currentUser,
  zones,
  onCreated,
  onTrackTicket,
}: ComplaintReportViewProps) {
  const [lang, setLang] = useState<Lang>('en');
  const t = COPY[lang];

  const placesLib = useMapsLibrary('places');
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [reporterName, setReporterName] = useState(
    currentUser.role === 'citizen' ? currentUser.name : ''
  );
  const [reporterContact, setReporterContact] = useState(
    currentUser.role === 'citizen' ? currentUser.email : ''
  );
  const [addressQuery, setAddressQuery] = useState('');
  const [address, setAddress] = useState('1155 Market St, San Francisco, CA');
  const [coords, setCoords] = useState<{ lat: number; lng: number }>({
    lat: 37.7793,
    lng: -122.4165,
  });
  const [category, setCategory] = useState<WasteCategory>('Overflowing Bin');
  const [severity, setSeverity] = useState<SeverityLevel>('High');
  const [description, setDescription] = useState('');

  const [photoPreview, setPhotoPreview] = useState<string | null>(null);
  const [analyzing, setAnalyzing] = useState(false);
  const [aiError, setAiError] = useState<string | null>(null);
  const [aiResult, setAiResult] = useState<PhotoAnalysisResult | null>(null);

  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [createdTicket, setCreatedTicket] = useState<{
    complaint: Complaint;
    duplicateCandidate: Complaint | null;
  } | null>(null);

  const [gpsLoading, setGpsLoading] = useState(false);

  const { suggestions, resetSession } = useAutocompleteSuggestions(addressQuery);

  async function runPhotoAnalysis(base64DataUrl: string, mimeType: string, hintNote?: string) {
    setAnalyzing(true);
    setAiError(null);
    try {
      const res = await fetch('/api/ai/analyze-photo', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          imageBase64: base64DataUrl,
          mimeType,
          note: hintNote || description || undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'AI photo inspection failed.');
      }
      const analysis = data.analysis as PhotoAnalysisResult;
      setAiResult(analysis);
      if (CATEGORIES.includes(analysis.wasteCategory)) {
        setCategory(analysis.wasteCategory);
      }
      if (SEVERITIES.includes(analysis.severity)) {
        setSeverity(analysis.severity);
      }
      if (!description.trim() && analysis.aiSummary) {
        setDescription(analysis.aiSummary);
      }
    } catch (err) {
      setAiError((err as Error).message);
    } finally {
      setAnalyzing(false);
    }
  }

  function handleFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
      setAiError('Please select a JPEG, PNG, or WebP image.');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = String(reader.result);
      setPhotoPreview(dataUrl);
      void runPhotoAnalysis(dataUrl, file.type);
    };
    reader.readAsDataURL(file);
  }

  async function handleSelectSample(sample: (typeof SAMPLE_PHOTOS)[number]) {
    setPhotoPreview(sample.url);
    setAiError(null);
    try {
      const imgRes = await fetch(sample.url);
      const blob = await imgRes.blob();
      const reader = new FileReader();
      reader.onload = () => {
        const dataUrl = String(reader.result);
        void runPhotoAnalysis(dataUrl, blob.type || 'image/jpeg', sample.note);
      };
      reader.readAsDataURL(blob);
    } catch {
      setAiError('Unable to load sample image for inspection.');
    }
  }

  async function reverseGeocodeAndSet(nextCoords: { lat: number; lng: number }) {
    setCoords(nextCoords);
    try {
      const res = await fetch(
        `/api/maps/reverse-geocode?lat=${nextCoords.lat}&lng=${nextCoords.lng}`
      );
      if (res.ok) {
        const data = await res.json();
        if (data.address) {
          setAddress(data.address);
          setAddressQuery('');
        }
      }
    } catch {
      setAddress(`${nextCoords.lat.toFixed(4)}, ${nextCoords.lng.toFixed(4)}`);
    }
  }

  async function handleSuggestionSelect(suggestion: google.maps.places.AutocompleteSuggestion) {
    if (!placesLib || !suggestion.placePrediction) return;
    try {
      const place = suggestion.placePrediction.toPlace();
      await place.fetchFields({
        fields: ['displayName', 'formattedAddress', 'location'],
      });
      if (place.location) {
        setCoords({ lat: place.location.lat(), lng: place.location.lng() });
      }
      setAddress(place.formattedAddress || place.displayName || addressQuery);
      setAddressQuery('');
      resetSession();
    } catch (err) {
      const msg = String((err as Error)?.message ?? err);
      if (msg.includes('RESOURCE_EXHAUSTED') || msg.includes('OVER_QUERY_LIMIT') || msg.includes('429')) {
        window.dispatchEvent(new CustomEvent('gmp-quota-exceeded'));
      }
    }
  }

  function handleUseGps() {
    if (!navigator.geolocation) {
      setSubmitError('Geolocation is not supported in this browser.');
      return;
    }
    setGpsLoading(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setGpsLoading(false);
        void reverseGeocodeAndSet({
          lat: Number(pos.coords.latitude.toFixed(6)),
          lng: Number(pos.coords.longitude.toFixed(6)),
        });
      },
      () => {
        setGpsLoading(false);
        setSubmitError('GPS permission unavailable — click directly on the map to pin your location.');
      },
      { timeout: 6000 }
    );
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setSubmitError(null);
    setSubmitting(true);
    try {
      const res = await fetch('/api/complaints', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          reporterName,
          reporterContact,
          language: lang,
          address,
          lat: coords.lat,
          lng: coords.lng,
          category,
          severity,
          description,
          photoUrl: photoPreview,
          aiConfidence: aiResult?.confidence ?? 0.89,
          aiSummary: aiResult?.aiSummary ?? '',
          estimatedVolumeKg: aiResult?.estimatedVolumeKg ?? 115,
          overflowRiskScore: aiResult?.overflowRiskScore ?? (severity === 'Critical' ? 91 : 74),
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Failed to register complaint.');
      }
      setCreatedTicket({
        complaint: data.complaint,
        duplicateCandidate: data.duplicateCandidate ?? null,
      });
      onCreated(data.complaint);
    } catch (err) {
      setSubmitError((err as Error).message);
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 pb-4 border-b border-slate-200">
        <div>
          <h2 className="text-xl font-semibold text-slate-900">{t.portalTitle}</h2>
          <p className="text-sm text-slate-600 mt-0.5 max-w-2xl">{t.portalSubtitle}</p>
        </div>

        <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg border border-slate-200 self-start shrink-0">
          <button
            type="button"
            onClick={() => setLang('en')}
            className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
              lang === 'en' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            English
          </button>
          <button
            type="button"
            onClick={() => setLang('te')}
            className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
              lang === 'te' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            తెలుగు
          </button>
        </div>
      </div>

      {createdTicket && (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="space-y-1">
            <div className="flex items-center gap-2 text-emerald-900 font-semibold text-sm">
              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
              <span>{t.ticketIssued}:</span>
              <span className="font-mono">{createdTicket.complaint.trackingCode}</span>
            </div>
            <p className="text-xs text-emerald-800">
              Assigned to zone <span className="font-medium">{createdTicket.complaint.zoneName}</span> ·{' '}
              Priority risk {createdTicket.complaint.overflowRiskScore}/100
              {createdTicket.duplicateCandidate &&
                ` · Linked near existing ticket ${createdTicket.duplicateCandidate.trackingCode} for consolidated pickup`}
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => onTrackTicket(createdTicket.complaint.trackingCode)}
              className="px-4 py-2 text-xs font-medium text-white bg-emerald-700 hover:bg-emerald-800 rounded-lg transition-colors whitespace-nowrap"
            >
              {t.trackNow}
            </button>
            <button
              type="button"
              onClick={() => {
                setCreatedTicket(null);
                setDescription('');
                setPhotoPreview(null);
                setAiResult(null);
              }}
              className="px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg transition-colors whitespace-nowrap"
            >
              New Report
            </button>
          </div>
        </div>
      )}

      <form onSubmit={handleSubmit} className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left column: Photo AI + Complaint details */}
        <div className="lg:col-span-6 space-y-6 bg-white border border-slate-200 rounded-xl p-6">
          {/* Step 1: Photo Upload + Gemini Vision */}
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold text-slate-900">{t.photoLabel}</h3>
              {analyzing && (
                <span className="inline-flex items-center gap-1.5 text-xs text-emerald-700 font-medium">
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  {t.analyzingPhoto}
                </span>
              )}
            </div>

            <div
              onClick={() => fileInputRef.current?.click()}
              className="relative border border-dashed border-slate-300 rounded-xl bg-slate-50/70 hover:bg-slate-50 transition-colors cursor-pointer overflow-hidden"
            >
              <input
                ref={fileInputRef}
                type="file"
                accept="image/jpeg,image/png,image/webp"
                className="hidden"
                onChange={handleFileChange}
              />
              {photoPreview ? (
                <div className="relative aspect-4/3 max-h-60 w-full bg-slate-100">
                  <img
                    src={photoPreview}
                    alt="Uploaded waste inspection evidence"
                    referrerPolicy="no-referrer"
                    className="w-full h-full object-cover"
                  />
                  <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/75 via-black/35 to-transparent p-3 flex items-center justify-between">
                    <span className="text-xs font-medium text-white">Click to replace photograph</span>
                    <Upload className="w-4 h-4 text-white" />
                  </div>
                </div>
              ) : (
                <div className="py-8 px-4 flex flex-col items-center text-center gap-2">
                  <div className="w-10 h-10 rounded-lg bg-white border border-slate-200 flex items-center justify-center text-slate-600">
                    <Camera className="w-5 h-5" />
                  </div>
                  <div className="text-sm font-medium text-slate-800">{t.uploadPrompt}</div>
                  <div className="text-xs text-slate-500">{t.uploadHint}</div>
                </div>
              )}
            </div>

            <div className="space-y-1.5">
              <div className="text-xs text-slate-500">{t.samplePresets}</div>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                {SAMPLE_PHOTOS.map((sp) => (
                  <button
                    key={sp.label}
                    type="button"
                    onClick={() => void handleSelectSample(sp)}
                    className="px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-slate-50 hover:bg-slate-100 border border-slate-200 rounded-lg transition-colors truncate"
                  >
                    {sp.label}
                  </button>
                ))}
              </div>
            </div>

            {aiError && (
              <div className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2">
                {aiError}
              </div>
            )}

            {aiResult && (
              <div className="rounded-lg border border-slate-200 bg-slate-50 p-3.5 space-y-1.5">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-semibold text-slate-900">{t.aiDetected}</span>
                  <span className="font-mono text-slate-500 tabular-nums">
                    Confidence {Math.round(aiResult.confidence * 100)}%
                  </span>
                </div>
                <div className="text-xs text-slate-700 tabular-nums">
                  {aiResult.wasteCategory} · {aiResult.severity} · Est. {aiResult.estimatedVolumeKg} kg ·
                  Risk {aiResult.overflowRiskScore}/100 · Dispatch: {aiResult.recommendedTruckType}
                </div>
                <p className="text-xs text-slate-600 leading-relaxed">{aiResult.aiSummary}</p>
              </div>
            )}
          </div>

          {/* Step 3: Details */}
          <div className="pt-4 border-t border-slate-200 space-y-4">
            <h3 className="text-sm font-semibold text-slate-900">{t.detailsLabel}</h3>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  {t.reporterName}
                </label>
                <input
                  type="text"
                  required
                  value={reporterName}
                  onChange={(e) => setReporterName(e.target.value)}
                  placeholder="e.g. Priya Reddy"
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:outline-none focus:border-emerald-600"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  {t.reporterContact}
                </label>
                <input
                  type="text"
                  value={reporterContact}
                  onChange={(e) => setReporterContact(e.target.value)}
                  placeholder="email or +1 (415)..."
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:outline-none focus:border-emerald-600"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  {t.category}
                </label>
                <select
                  value={category}
                  onChange={(e) => setCategory(e.target.value as WasteCategory)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 bg-white focus:outline-none focus:border-emerald-600"
                >
                  {CATEGORIES.map((cat) => (
                    <option key={cat} value={cat}>
                      {lang === 'te' ? CATEGORY_LABELS_TE[cat] : cat}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  {t.severity}
                </label>
                <select
                  value={severity}
                  onChange={(e) => setSeverity(e.target.value as SeverityLevel)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 bg-white focus:outline-none focus:border-emerald-600"
                >
                  {SEVERITIES.map((sev) => (
                    <option key={sev} value={sev}>
                      {sev}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                {t.description}
              </label>
              <textarea
                rows={3}
                required
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder={t.descriptionPlaceholder}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:outline-none focus:border-emerald-600"
              />
            </div>

            {submitError && (
              <div className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2">
                {submitError}
              </div>
            )}

            <button
              type="submit"
              disabled={submitting}
              className="w-full px-4 py-2.5 text-sm font-semibold text-white bg-emerald-700 hover:bg-emerald-800 disabled:opacity-60 rounded-lg transition-colors"
            >
              {submitting ? t.submittingBtn : t.submitBtn}
            </button>
          </div>
        </div>

        {/* Right column: Location tagging map + Schedules */}
        <div className="lg:col-span-6 space-y-6">
          <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <h3 className="text-sm font-semibold text-slate-900">{t.locationLabel}</h3>
              <button
                type="button"
                onClick={handleUseGps}
                disabled={gpsLoading}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors whitespace-nowrap self-start"
              >
                {gpsLoading ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Crosshair className="w-3.5 h-3.5" />
                )}
                <span>{t.useGps}</span>
              </button>
            </div>

            {/* Places API (New) Autocomplete */}
            <div className="relative">
              <div className="relative">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
                <input
                  type="text"
                  value={addressQuery}
                  onChange={(e) => setAddressQuery(e.target.value)}
                  placeholder={t.searchPlaceholder}
                  className="w-full rounded-lg border border-slate-300 pl-9 pr-3 py-2 text-sm text-slate-900 focus:outline-none focus:border-emerald-600"
                />
              </div>
              {suggestions.length > 0 && (
                <ul className="absolute z-20 mt-1 w-full bg-white border border-slate-200 rounded-lg shadow-md divide-y divide-slate-100 max-h-52 overflow-auto">
                  {suggestions.map((s, i) => (
                    <li key={i}>
                      <button
                        type="button"
                        onClick={() => void handleSuggestionSelect(s)}
                        className="w-full text-left px-3 py-2 text-xs text-slate-700 hover:bg-slate-50"
                      >
                        {s.placePrediction?.text.text}
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>

            <div className="flex items-start gap-2 rounded-lg bg-slate-50 border border-slate-200 px-3 py-2 text-xs">
              <MapPin className="w-4 h-4 text-emerald-700 shrink-0 mt-0.5" />
              <div className="min-w-0 flex-1">
                <div className="font-medium text-slate-900 truncate">{address}</div>
                <div className="font-mono text-slate-500 tabular-nums">
                  {coords.lat.toFixed(5)}, {coords.lng.toFixed(5)}
                </div>
              </div>
            </div>

            <MapsCanvas
              center={coords}
              zoom={14}
              selectedPin={coords}
              focusCoords={coords}
              onPickLocation={(c) => void reverseGeocodeAndSet(c)}
              heightClass="h-[340px]"
            />
            <p className="text-xs text-slate-500">{t.pinHint}</p>
          </div>

          {/* Nearby Collection Schedules for Citizens */}
          <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold text-slate-900">{t.nearbySchedules}</h3>
              <Clock className="w-4 h-4 text-slate-400" />
            </div>
            <div className="divide-y divide-slate-100">
              {zones.slice(0, 4).map((z) => (
                <div key={z.id} className="py-2.5 flex items-center justify-between gap-3 text-xs">
                  <div className="min-w-0">
                    <div className="font-medium text-slate-900 truncate">{z.name}</div>
                    <div className="text-slate-500">
                      {z.district} · SLA {z.slaTargetHours}h
                    </div>
                  </div>
                  <div className="text-right shrink-0">
                    <div className="font-medium text-emerald-700">{z.nextScheduledWindow}</div>
                    <div className="font-mono text-slate-500 tabular-nums">
                      Priority {z.priorityScore}/100
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      </form>
    </div>
  );
}
