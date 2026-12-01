import React from 'react';
import { Download } from 'lucide-react';
import type { AnalyticsSummary } from '../types.ts';

interface AnalyticsViewProps {
  analytics: AnalyticsSummary | null;
}

export function AnalyticsView({ analytics }: AnalyticsViewProps) {
  if (!analytics) {
    return (
      <div className="py-16 text-center text-sm text-slate-500">
        Loading municipal analytics...
      </div>
    );
  }

  const maxTrend = Math.max(
    10,
    ...analytics.dailyTrend.map((d) => Math.max(d.reported, d.collected))
  );

  function handleExportMonthlyCsv() {
    if (!analytics) return;
    const headers = [
      'Zone ID',
      'Zone Name',
      'District',
      'Population',
      'Active Reports',
      'Priority Score',
      'Predicted Overflow (hrs)',
      'Avg Response (hrs)',
      'Collected MTD (tons)',
      'SLA Compliance (%)',
    ];
    const rows = analytics.zoneMetrics.map((z) => [
      z.zoneId,
      `"${z.zoneName}"`,
      `"${z.district}"`,
      z.population,
      z.activeReports,
      z.priorityScore,
      z.predictedOverflowHours,
      z.avgResponseHours,
      z.collectedTonsMtd,
      z.slaCompliancePct,
    ]);
    const csv = [headers.join(','), ...rows.map((r) => r.join(','))].join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `wastewise-municipal-report-${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b border-slate-200">
        <div>
          <h2 className="text-xl font-semibold text-slate-900">
            Municipal Performance & Predictive Calibration
          </h2>
          <p className="text-sm text-slate-600 mt-0.5">
            District-level SLA compliance, waste stream composition, and ML forecast validation against actual pickups.
          </p>
        </div>
        <button
          type="button"
          onClick={handleExportMonthlyCsv}
          className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg transition-colors whitespace-nowrap self-start"
        >
          <Download className="w-3.5 h-3.5" />
          <span>Export Monthly Report (CSV)</span>
        </button>
      </div>

      {/* KPI Row */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs text-slate-500">Collected Today</div>
          <div className="text-2xl font-bold font-mono text-slate-900 mt-1 tabular-nums">
            {(analytics.kpis.collectedTodayKg / 1000).toFixed(2)} t
          </div>
          <div className="text-xs text-emerald-700 mt-0.5 tabular-nums">
            {analytics.kpis.collectedTodayKg.toLocaleString()} kg verified
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs text-slate-500">Avg Resolution Time</div>
          <div className="text-2xl font-bold font-mono text-slate-900 mt-1 tabular-nums">
            {analytics.kpis.avgResolutionHours} hrs
          </div>
          <div className="text-xs text-slate-500 mt-0.5">Target SLA &le; 6.0 hrs</div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs text-slate-500">Fleet Load Utilization</div>
          <div className="text-2xl font-bold font-mono text-slate-900 mt-1 tabular-nums">
            {analytics.kpis.fleetUtilizationPct}%
          </div>
          <div className="text-xs text-slate-500 mt-0.5">Across 4 active units</div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs text-slate-500">ML Priority Lead Accuracy</div>
          <div className="text-2xl font-bold font-mono text-emerald-700 mt-1 tabular-nums">
            {analytics.kpis.predictionLeadAccuracyPct}%
          </div>
          <div className="text-xs text-slate-500 mt-0.5">Validated vs actual fill tonnage</div>
        </div>
      </div>

      {/* Charts Row */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* 7-Day Intake vs Collection SVG Chart */}
        <div className="lg:col-span-7 bg-white border border-slate-200 rounded-xl p-6 space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <h3 className="text-sm font-semibold text-slate-900">
                7-Day Complaint Intake vs. Resolved Pickups
              </h3>
              <p className="text-xs text-slate-500">Daily municipal ticket throughput</p>
            </div>
            <div className="flex items-center gap-4 text-xs">
              <span className="inline-flex items-center gap-1.5 text-slate-600">
                <span className="w-2.5 h-2.5 rounded-xs bg-slate-300 inline-block" />
                Reported
              </span>
              <span className="inline-flex items-center gap-1.5 text-slate-700 font-medium">
                <span className="w-2.5 h-2.5 rounded-xs bg-emerald-600 inline-block" />
                Collected
              </span>
            </div>
          </div>

          <div className="w-full h-56">
            <svg viewBox="0 0 560 190" className="w-full h-full overflow-visible">
              {[0, 0.5, 1].map((step) => {
                const y = 150 - step * 125;
                const val = Math.round(maxTrend * step);
                return (
                  <g key={step}>
                    <line
                      x1="34"
                      y1={y}
                      x2="550"
                      y2={y}
                      stroke="#E2E8F0"
                      strokeDasharray={step > 0 ? '3 3' : undefined}
                    />
                    <text
                      x="26"
                      y={y + 4}
                      textAnchor="end"
                      className="fill-slate-400 text-[10px] font-mono"
                    >
                      {val}
                    </text>
                  </g>
                );
              })}

              {analytics.dailyTrend.map((d, idx) => {
                const groupX = 54 + idx * 72;
                const repH = (d.reported / maxTrend) * 125;
                const colH = (d.collected / maxTrend) * 125;
                return (
                  <g key={d.date}>
                    <rect
                      x={groupX}
                      y={150 - repH}
                      width="18"
                      height={repH}
                      rx="3"
                      fill="#CBD5E1"
                    />
                    <rect
                      x={groupX + 22}
                      y={150 - colH}
                      width="18"
                      height={colH}
                      rx="3"
                      fill="#059669"
                    />
                    <text
                      x={groupX + 20}
                      y="170"
                      textAnchor="middle"
                      className="fill-slate-500 text-[11px]"
                    >
                      {d.label}
                    </text>
                  </g>
                );
              })}
            </svg>
          </div>
        </div>

        {/* Waste Stream Breakdown */}
        <div className="lg:col-span-5 bg-white border border-slate-200 rounded-xl p-6 space-y-4">
          <div>
            <h3 className="text-sm font-semibold text-slate-900">Waste Stream Composition</h3>
            <p className="text-xs text-slate-500">Share of estimated tonnage across active & resolved reports</p>
          </div>
          <div className="space-y-3.5 pt-1">
            {analytics.categoryBreakdown.map((item) => (
              <div key={item.category} className="space-y-1.5">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-medium text-slate-800">{item.category}</span>
                  <span className="font-mono text-slate-600 tabular-nums">
                    {item.totalKg} kg · {item.sharePct}%
                  </span>
                </div>
                <div className="h-2 w-full rounded-full bg-slate-100 overflow-hidden">
                  <div
                    className="h-full bg-emerald-600 rounded-full"
                    style={{ width: `${Math.max(4, item.sharePct)}%` }}
                  />
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Zone-by-Zone Performance Table */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200">
          <h3 className="text-sm font-semibold text-slate-900">Zone SLA & Predictive Priority Matrix</h3>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-slate-500">
                <th className="py-2.5 px-4">Zone</th>
                <th className="py-2.5 px-3 text-right">Population</th>
                <th className="py-2.5 px-3 text-right">Open Reports</th>
                <th className="py-2.5 px-3 text-right">ML Priority</th>
                <th className="py-2.5 px-3 text-right">Overflow ETA</th>
                <th className="py-2.5 px-3 text-right">Avg Response</th>
                <th className="py-2.5 px-3 text-right">Collected MTD</th>
                <th className="py-2.5 px-4 text-right">SLA Compliance</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {analytics.zoneMetrics.map((z) => (
                <tr key={z.zoneId} className="hover:bg-slate-50">
                  <td className="py-2.5 px-4">
                    <div className="font-semibold text-slate-900">{z.zoneName}</div>
                    <div className="text-slate-500">{z.zoneId} · {z.district}</div>
                  </td>
                  <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-600">
                    {z.population.toLocaleString()}
                  </td>
                  <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-800">
                    {z.activeReports}
                  </td>
                  <td className="py-2.5 px-3 text-right font-mono tabular-nums font-semibold text-slate-900">
                    {z.priorityScore}/100
                  </td>
                  <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-700">
                    {z.predictedOverflowHours}h
                  </td>
                  <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-700">
                    {z.avgResponseHours}h
                  </td>
                  <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-700">
                    {z.collectedTonsMtd} t
                  </td>
                  <td className="py-2.5 px-4 text-right font-mono tabular-nums font-semibold">
                    <span
                      className={
                        z.slaCompliancePct >= 88
                          ? 'text-emerald-700'
                          : z.slaCompliancePct >= 78
                            ? 'text-amber-700'
                            : 'text-red-700'
                      }
                    >
                      {z.slaCompliancePct}%
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Historical Collection Validation Log */}
      {analytics.recentHistory.length > 0 && (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-200">
            <h3 className="text-sm font-semibold text-slate-900">
              Historical Collection & Prediction Validation Log
            </h3>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-slate-500">
                  <th className="py-2 px-4">Zone</th>
                  <th className="py-2 px-3">Vehicle</th>
                  <th className="py-2 px-3 text-right">Predicted Score at Pickup</th>
                  <th className="py-2 px-3 text-right">Actual Tonnage</th>
                  <th className="py-2 px-4 text-right">Collected At</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {analytics.recentHistory.map((h) => (
                  <tr key={h.id}>
                    <td className="py-2 px-4 font-medium text-slate-900">{h.zoneName}</td>
                    <td className="py-2 px-3 font-mono text-slate-600">{h.vehicleCode}</td>
                    <td className="py-2 px-3 text-right font-mono tabular-nums text-slate-800">
                      {h.predictedScoreAtCollection}/100
                    </td>
                    <td className="py-2 px-3 text-right font-mono tabular-nums text-emerald-700 font-semibold">
                      {h.wasteQuantityKg} kg
                    </td>
                    <td className="py-2 px-4 text-right font-mono tabular-nums text-slate-500">
                      {new Date(h.collectedAt).toLocaleString([], {
                        month: 'short',
                        day: 'numeric',
                        hour: '2-digit',
                        minute: '2-digit',
                      })}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
