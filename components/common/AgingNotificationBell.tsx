'use client';

import { useState, useEffect, useRef, useMemo, useCallback } from 'react';
import { useRouter } from 'next/navigation';
import { createClient } from '@/lib/supabase/client';
import type { AppUserProfile } from '@/lib/users/types';
import {
  Bell,
  Clock,
  ExternalLink,
  CheckCircle,
  RefreshCw,
  Factory,
  ChevronRight,
} from 'lucide-react';
import { toast } from 'sonner';
import { isHollowBankOrder } from '@/lib/productionUtils';
import {
  type AgingRow,
  type RawWipRow,
  type RawProductionLog,
  type RawQcInspection,
  type RawRollingPlan,
  type RawWorkOrder,
  type RawRouteStage,
  type RawAcknowledgement,
  computeAgingReportRows,
  normalizeAgingRow,
  transformQueueDataToAgingRows,
} from '@/lib/reports/agingReportHelper';

export type AgingAlert = AgingRow;

export default function AgingNotificationBell({
  currentUser,
}: {
  currentUser: AppUserProfile | null;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [alerts, setAlerts] = useState<AgingAlert[]>([]);
  const [loading, setLoading] = useState(false);
  const [acknowledgingId, setAcknowledgingId] = useState<string | null>(null);
  const popoverRef = useRef<HTMLDivElement>(null);

  // Close on outside click
  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (popoverRef.current && !popoverRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  const loadAlerts = useCallback(async () => {
    try {
      setLoading(true);
      const supabase = createClient();

      // Read local acknowledgements from localStorage
      const localAcks: RawAcknowledgement[] = [];
      try {
        if (typeof window !== 'undefined') {
          for (let i = 0; i < localStorage.length; i++) {
            const key = localStorage.key(i);
            if (key?.startsWith('aging_ack_')) {
              const val = localStorage.getItem(key);
              if (val) {
                const parsed = JSON.parse(val);
                localAcks.push(parsed);
              }
            }
          }
        }
      } catch {}

      // Query database acknowledgements to combine with local client acks
      let dbAcks: RawAcknowledgement[] = [];
      try {
        const { data: dbAckData } = await supabase
          .from('aging_alert_acknowledgements')
          .select('work_order_id, stage_code, acknowledged_by, notes, snooze_until');
        if (Array.isArray(dbAckData)) {
          dbAcks = dbAckData;
        }
      } catch {}
      const combinedAcks = [...dbAcks, ...localAcks];

      // 1. Live Production Queue Engine (100% unified with WIP Matrix, Stations & Aging Report)
      let queueLoaded = false;
      try {
        const queueRes = await fetch(`/api/production/queue?all_stages=true&_t=${Date.now()}`);
        if (queueRes.ok) {
          const queueJson = await queueRes.json();
          if (queueJson?.success && Array.isArray(queueJson.data) && queueJson.data.length > 0) {
            const validRows: AgingAlert[] = transformQueueDataToAgingRows(queueJson.data, combinedAcks);
            setAlerts(validRows);
            setLoading(false);
            queueLoaded = true;
          }
        }
      } catch (queueErr) {
        console.warn('Queue API fetch failed in Aging Notification Bell, falling back to database view:', queueErr);
      }

      if (queueLoaded) {
        return;
      }

      // 2. Secondary fallback: Database view vw_wip_aging
      const { data: viewData, error: viewError } = await supabase
        .from('vw_wip_aging')
        .select('*')
        .gt('current_wip', 0)
        .order('days_stuck', { ascending: false });

      if (!viewError && Array.isArray(viewData) && viewData.length > 0) {
        const [{ data: rejDecls }, { data: divPlans }, { data: hbLots }] = await Promise.all([
          supabase.from('rejection_declarations').select('*').not('status', 'in', '("REJECTED_BY_QC","REJECTED_BY_PPC")'),
          supabase.from('diversion_plans').select('*').neq('status', 'CANCELLED'),
          supabase.from('hollow_bank_inventory').select('*'),
        ]);

        const rowsWithLocalAck: AgingAlert[] = viewData
          .filter((r: any) => !isHollowBankOrder(r))
          .map((r: any) =>
            normalizeAgingRow(r, combinedAcks, undefined, (rejDecls || []) as any, (divPlans || []) as any, (hbLots || []) as any)
          )
          .filter((a) => !isHollowBankOrder(a) && a.current_wip > 0 && a.current_wip_pcs > 0);

        setAlerts(rowsWithLocalAck);
        setLoading(false);
        return;
      }

      // 3. Comprehensive fallback using robust in-memory aging helper
      const [wipRes, prodRes, qcRes, plansRes, woRes, routeStagesRes, ackRes, divRes, hbRes] = await Promise.all([
        supabase.from('vw_route_stage_wip').select('*').gt('current_wip', 0).order('sequence_no', { ascending: true }),
        supabase.from('production_logs').select('work_order_id, stage_id, process_date, output_qty, htc_ok').order('process_date', { ascending: false }),
        supabase.from('qc_inspections').select('work_order_id, inspection_date, vdi_ok_mtr, vdi_salvage_pcs, vdi_salvage_mtr').order('inspection_date', { ascending: false }),
        supabase.from('rolling_plans').select('work_order_id, status, mh_od, mh_wt, planned_rolling_date, created_at').not('status', 'is', null),
        supabase.from('work_orders').select('id, work_order_no, customer_name, grade, size_od, size_wt, l1, l2, created_at'),
        supabase.from('route_stages').select('route_id, stage_id, sequence_no, process_stages(stage_code)').order('sequence_no', { ascending: true }),
        supabase.from('aging_alert_acknowledgements').select('work_order_id, stage_code, acknowledged_by, notes, snooze_until'),
        supabase.from('diversion_plans').select('id, target_wo_id, source_wo_id, diverted_qty, reason, work_center, status, ppc_approved_at').neq('status', 'CANCELLED'),
        supabase.from('hollow_bank_inventory').select('id, source_wo_id, source_stage_code, pcs, total_meters'),
      ]);

      const computed = computeAgingReportRows({
        wipRows: (wipRes.data || []) as RawWipRow[],
        workOrders: (woRes.data || []) as RawWorkOrder[],
        productionLogs: (prodRes.data || []) as RawProductionLog[],
        qcInspections: (qcRes.data || []) as RawQcInspection[],
        rollingPlans: (plansRes.data || []) as RawRollingPlan[],
        routeStages: (routeStagesRes.data || []) as RawRouteStage[],
        acknowledgements: combinedAcks,
        diversions: (divRes?.data || []) as any,
        hollowBankInventory: (hbRes?.data || []) as any,
        asOfDate: new Date(),
      });

      setAlerts(computed.filter(a => !isHollowBankOrder(a) && a.current_wip > 0 && a.current_wip_pcs > 0));
    } catch (err) {
      console.warn('Error loading WIP aging alerts:', err);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadAlerts();
    // Refresh alerts periodically every 15 minutes when tab is visible
    const interval = setInterval(() => {
      if (typeof document === 'undefined' || !document.hidden) {
        loadAlerts();
      }
    }, 15 * 60 * 1000);
    return () => clearInterval(interval);
  }, [loadAlerts]);

  // Determine user's target department scope
  const isPlantWide = useMemo(() => {
    if (!currentUser) return true;
    const group = currentUser.group || (currentUser.role === 'admin' ? 'admin' : currentUser.role === 'manager' ? 'super_user' : 'user');
    return group === 'admin' || group === 'super_user' || currentUser.work_center === 'ALL';
  }, [currentUser]);

  // Filter alerts by department
  const filteredAlerts = useMemo(() => {
    let result = alerts;
    if (!isPlantWide && currentUser) {
      const allowed = new Set(currentUser.allowed_stages || []);
      if (currentUser.work_center && currentUser.work_center !== 'ALL') {
        allowed.add(currentUser.work_center);
      }
      result = alerts.filter(a => allowed.has(a.stage_code));
    }
    // Only show warning or critical alerts in the bell popover (unacknowledged, not hollow bank, active WIP > 0)
    return result.filter(
      a => a.days_stuck >= 3 && !a.is_acknowledged && !isHollowBankOrder(a) && (a.current_wip_pcs || 0) > 0 && (a.current_wip || 0) > 0
    );
  }, [alerts, isPlantWide, currentUser]);

  const criticalCount = useMemo(
    () => filteredAlerts.filter(a => a.severity === 'CRITICAL').length,
    [filteredAlerts]
  );
  const warningCount = useMemo(
    () => filteredAlerts.filter(a => a.severity === 'WARNING').length,
    [filteredAlerts]
  );
  const totalCount = filteredAlerts.length;

  const acknowledgeAlert = async (alert: AgingAlert) => {
    const key = `${alert.work_order_id}_${alert.stage_code}`;
    setAcknowledgingId(key);
    try {
      const userName = currentUser?.name || currentUser?.email || 'Operator';
      const snoozeDate = new Date();
      snoozeDate.setDate(snoozeDate.getDate() + 2); // Snooze for 2 days
      const snoozeDateStr = snoozeDate.toISOString().slice(0, 10);

      const ackData: RawAcknowledgement = {
        work_order_id: alert.work_order_id,
        stage_code: alert.stage_code,
        acknowledged_by: userName,
        notes: 'Acknowledged via Notification Bell',
        snooze_until: snoozeDateStr,
      };

      // 1. Save to localStorage immediately
      try {
        localStorage.setItem(`aging_ack_${key}`, JSON.stringify(ackData));
      } catch {}

      // 2. Try upserting to remote DB
      const supabase = createClient();
      await supabase
        .from('aging_alert_acknowledgements')
        .upsert(
          {
            work_order_id: alert.work_order_id,
            stage_code: alert.stage_code,
            acknowledged_by: userName,
            notes: ackData.notes,
            snooze_until: snoozeDateStr,
            updated_at: new Date().toISOString(),
          },
          { onConflict: 'work_order_id,stage_code' }
        );

      setAlerts(prev =>
        prev.map(a =>
          a.work_order_id === alert.work_order_id && a.stage_code === alert.stage_code
            ? { ...a, is_acknowledged: true, ack_snooze_until: snoozeDateStr, acknowledged_by: userName }
            : a
        )
      );
      toast.success(`Alert for ${alert.work_order_no} at ${alert.stage_name} acknowledged & snoozed for 2 days.`);
    } catch {
      toast.success('Alert acknowledged locally.');
    } finally {
      setAcknowledgingId(null);
    }
  };

  const navigateToTracking = (woNo: string) => {
    setOpen(false);
    router.push(`/reports/tracking?wo=${encodeURIComponent(woNo)}`);
  };

  const navigateToAgingReport = () => {
    setOpen(false);
    router.push('/reports/aging');
  };

  return (
    <div className="relative" ref={popoverRef}>
      {/* Bell Trigger Button */}
      <button
        type="button"
        onClick={() => setOpen(!open)}
        title={totalCount > 0 ? `${totalCount} material stagnation alert(s)` : 'No stagnant WIP alerts'}
        aria-label={totalCount > 0 ? `${totalCount} material stagnation alerts` : 'No stagnant WIP alerts'}
        aria-expanded={open}
        aria-haspopup="dialog"
        className={`relative flex h-9 w-9 items-center justify-center rounded-full border transition cursor-pointer focus-visible:ring-2 focus-visible:ring-sky-500 focus-visible:ring-offset-2 ${
          totalCount > 0
            ? criticalCount > 0
              ? 'border-red-300 dark:border-red-800 bg-red-50/80 dark:bg-red-950/40 text-red-600 dark:text-red-400 hover:bg-red-100 dark:hover:bg-red-900/50 hover:border-red-400'
              : 'border-amber-300 dark:border-amber-800 bg-amber-50/80 dark:bg-amber-950/40 text-amber-600 dark:text-amber-400 hover:bg-amber-100 dark:hover:bg-amber-900/50 hover:border-amber-400'
            : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-500 dark:text-slate-400 hover:bg-slate-50 dark:hover:bg-slate-800 hover:text-slate-700 dark:hover:text-slate-200 shadow-2xs'
        }`}
      >
        <Bell className="h-4 w-4" />

        {/* Pulsing indicator if critical */}
        {criticalCount > 0 && (
          <span className="absolute -top-0.5 -right-0.5 flex h-4 w-4">
            <span className="motion-safe:animate-ping absolute inline-flex h-full w-full rounded-full bg-red-400 opacity-75" />
            <span className="relative inline-flex rounded-full h-4 w-4 bg-red-600 text-[10px] font-bold text-white items-center justify-center font-mono leading-none">
              {totalCount > 9 ? '9+' : totalCount}
            </span>
          </span>
        )}

        {/* Static badge if warnings only */}
        {criticalCount === 0 && warningCount > 0 && (
          <span className="absolute -top-0.5 -right-0.5 flex h-4 w-4 rounded-full bg-amber-500 text-[10px] font-bold text-white items-center justify-center font-mono leading-none">
            {totalCount > 9 ? '9+' : totalCount}
          </span>
        )}
      </button>

      {/* Popover Dropdown Drawer */}
      {open && (
        <div className="absolute right-0 mt-2 w-80 sm:w-96 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-2xl z-50 animate-in fade-in zoom-in-95 text-xs overflow-hidden">
          {/* Header */}
          <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-800/60 px-4 py-3">
            <div>
              <div className="flex items-center gap-2">
                <span className="font-bold text-slate-900 dark:text-slate-100 text-sm">WIP Stagnation Alerts</span>
                {totalCount > 0 && (
                  <span className={`rounded-full px-2 py-0.5 text-[11px] font-bold font-mono ${
                    criticalCount > 0
                      ? 'bg-red-100 dark:bg-red-950/60 text-red-700 dark:text-red-300'
                      : 'bg-amber-100 dark:bg-amber-950/60 text-amber-700 dark:text-amber-300'
                  }`}>
                    {totalCount} Active
                  </span>
                )}
              </div>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                {isPlantWide
                  ? 'All Plant Work Centers'
                  : `Assigned Department: ${currentUser?.work_center || 'Shop Floor'}`}
              </p>
            </div>

            <button
              type="button"
              onClick={loadAlerts}
              disabled={loading}
              title="Refresh alerts"
              className="rounded p-1 text-slate-400 dark:text-slate-500 hover:text-slate-600 dark:hover:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin text-blue-600' : ''}`} />
            </button>
          </div>

          {/* Alert List */}
          <div className="max-h-[380px] overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800">
            {loading && alerts.length === 0 ? (
              <div className="flex items-center justify-center py-8 text-slate-400 dark:text-slate-500 gap-2">
                <RefreshCw className="h-4 w-4 animate-spin" />
                <span>Checking work centers...</span>
              </div>
            ) : filteredAlerts.length === 0 ? (
              <div className="py-8 text-center px-4">
                <div className="mx-auto flex h-10 w-10 items-center justify-center rounded-full bg-emerald-50 dark:bg-emerald-950/40 text-emerald-600 dark:text-emerald-400 mb-2">
                  <CheckCircle className="h-5 w-5" />
                </div>
                <div className="font-semibold text-slate-800 dark:text-slate-200">All Material Moving Smoothly</div>
                <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1 max-w-[240px] mx-auto">
                  No lots have exceeded dwell time thresholds at {isPlantWide ? 'any station' : 'your work center'}.
                </p>
              </div>
            ) : (
              filteredAlerts.map(alert => {
                const isCrit = alert.severity === 'CRITICAL';
                const key = `${alert.work_order_id}_${alert.stage_code}`;
                const isAcking = acknowledgingId === key;

                return (
                  <div
                    key={key}
                    className={`p-3 transition hover:bg-slate-50/80 dark:hover:bg-slate-800/50 ${
                      isCrit ? 'bg-red-50/25 dark:bg-red-950/20' : 'bg-amber-50/15 dark:bg-amber-950/15'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <button
                            type="button"
                            onClick={() => navigateToTracking(alert.work_order_no)}
                            className="font-bold text-slate-900 dark:text-slate-100 hover:text-[#0078d4] dark:hover:text-blue-400 font-mono flex items-center gap-1 group"
                          >
                            <span>{alert.work_order_no}</span>
                            <ExternalLink className="h-3 w-3 text-slate-400 group-hover:text-[#0078d4] dark:group-hover:text-blue-400" />
                          </button>
                          <span
                            className={`rounded px-1.5 py-0.5 text-[10px] font-black uppercase font-mono ${
                              isCrit
                                ? 'bg-red-100 dark:bg-red-950/60 text-red-700 dark:text-red-300 border border-red-200 dark:border-red-800'
                                : 'bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300 border border-amber-200 dark:border-amber-800'
                            }`}
                          >
                            {alert.days_stuck} Days Stuck
                          </span>
                        </div>

                        <div className="text-[11px] text-slate-600 dark:text-slate-300 truncate mt-0.5">
                          {alert.customer_name || 'Generic Customer'} · {alert.od}×{alert.wt} mm ({alert.grade})
                        </div>

                        <div className="mt-1.5 flex items-center gap-2 text-[11px] text-slate-500 dark:text-slate-400">
                          <span className="flex items-center gap-1 font-semibold text-slate-700 dark:text-slate-300">
                            <Factory className="h-3 w-3 text-slate-400 dark:text-slate-500" />
                            {alert.stage_name}
                          </span>
                          <span>•</span>
                          <span className="font-mono font-bold text-slate-800 dark:text-slate-200">
                            {Number(alert.current_wip).toLocaleString()} Mtrs
                          </span>
                          <span>({Number(alert.current_wip_pcs).toFixed(0)} pcs)</span>
                        </div>
                      </div>
                    </div>

                    {/* Action Buttons */}
                    <div className="mt-2.5 flex items-center justify-between gap-2 border-t border-slate-100/80 dark:border-slate-800 pt-2">
                      <span className="text-[10px] text-slate-400 dark:text-slate-500 flex items-center gap-1">
                        <Clock className="h-3 w-3" />
                        Since {alert.last_activity_date}
                      </span>

                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => acknowledgeAlert(alert)}
                          disabled={isAcking}
                          className="rounded bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-300 px-2 py-1 text-[11px] font-medium transition flex items-center gap-1 cursor-pointer border border-slate-200 dark:border-slate-700"
                        >
                          <CheckCircle className="h-3 w-3 text-slate-500 dark:text-slate-400" />
                          <span>{isAcking ? 'Snoozing...' : 'Acknowledge'}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => navigateToTracking(alert.work_order_no)}
                          className="rounded bg-[#0078d4] hover:bg-[#106ebe] text-white px-2 py-1 text-[11px] font-semibold transition flex items-center gap-1 cursor-pointer"
                        >
                          <span>Track</span>
                          <ChevronRight className="h-3 w-3" />
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })
            )}
          </div>

          {/* Footer Navigation to Full Report */}
          <div className="border-t border-slate-100 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/90 p-2 text-center">
            <button
              type="button"
              onClick={navigateToAgingReport}
              className="w-full rounded-md py-1.5 text-xs font-semibold text-[#0078d4] dark:text-blue-400 hover:bg-blue-50/80 dark:hover:bg-blue-950/40 hover:text-[#106ebe] dark:hover:text-blue-300 transition flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <span>View Full WIP Aging & Bottlenecks Report</span>
              <ChevronRight className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
