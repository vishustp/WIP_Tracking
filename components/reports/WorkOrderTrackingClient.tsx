'use client';

import React, { useEffect, useMemo, useState, useCallback, useDeferredValue } from 'react';
import { createClient } from '@/lib/supabase/client';
import { Input } from '@/components/ui/input';
import { Select } from '@/components/ui/select';
import { Button } from '@/components/ui/button';
import { Card, CardHeader, CardContent } from '@/components/ui/card';
import { mtFromMtr, fmt, parseDiversionStages, extractPcsFromRemarks, extractBandSawCutsFromRemarks } from '@/lib/productionUtils';
import { exportJsonToExcel } from '@/lib/excelUtils';
import {
  Search,
  Filter,
  Download,
  RotateCcw,
  ChevronDown,
  ChevronRight,
  Layers,
  Crown,
  Calendar,
  CheckCircle2,
  Clock,
  AlertTriangle,
  Flame,
  ArrowRight,
  ShieldCheck,
  TrendingUp,
  SlidersHorizontal,
  FileSpreadsheet,
  X,
  ClipboardCheck,
  XCircle,
  PackageCheck,
  AlertCircle,
  ExternalLink,
} from 'lucide-react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';

interface WorkOrder {
  id: string;
  work_order_no: string;
  customer_name: string | null;
  size_od: number | null;
  size_wt: number | null;
  l1: number | null;
  l2: number | null;
  grade: string | null;
  specification: string | null;
  ordered_qty: number;
  ordered_qty_pcs?: number | null;
  ordered_qty_mtr?: number | null;
  ordered_qty_mt?: number | null;
  balance_qty_pcs?: number | null;
  balance_qty_mtr?: number | null;
  balance_qty_mt?: number | null;
  uom: string;
  target_date: string | null;
  status: string;
  created_at: string;
}

interface RollingPlan {
  id: string;
  plan_no: string;
  work_order_id: string;
  status: any;
  process_route_id?: string | null;
  planned_qty: number;
  mh_od: number | null;
  mh_wt: number | null;
  mh_l1: number | null;
  mh_l2: number | null;
  created_at: string;
  rolling_date?: string | null;
  multiple?: number | null;
}

interface StageWipRow {
  work_order_id: string;
  work_order_no: string;
  route_id?: string;
  route_code?: string;
  route_name?: string;
  stage_code: string;
  stage_name: string;
  sequence_no: number;
  incoming_qty: number;
  production_qty: number;
  rejection_qty: number;
  current_wip: number;
  current_wip_pcs?: number;
  current_wip_mt?: number;
}

interface ProductionLog {
  id: string;
  work_order_id: string;
  stage_code: string;
  stage_name: string;
  shift_date: string;
  shift: string | null;
  heat_no: string | null;
  lot_no: string | null;
  output_qty: number;
  output_pcs: number;
  rejection_qty: number;
  rejection_pcs: number;
  htc_ok?: number;
  htc_ok_qty?: number;
  htc_ok_pcs?: number;
  operator_name: string | null;
  remarks: string | null;
  created_at: string;
}

interface StageTrackingMetric {
  code: string;
  label: string;
  short: string;
  bg: string;
  isBundled: boolean;
  planMtr: number;
  planPcs: number;
  outMtr: number;
  outPcs: number;
  rejMtr: number;
  rejPcs: number;
  htcOkMtr: number;
  htcOkPcs: number;
  wipMtr: number;
  wipPcs: number;
  wipMt: number;
  logsCount: number;
  targetMtr?: number;
  targetPcs?: number;
  isNotInRoute?: boolean;
  dwellDays?: number;
  agingSeverity?: 'NORMAL' | 'WARNING' | 'CRITICAL';
  divertedInMtr?: number;
  divertedOutMtr?: number;
  salvagePcs?: number;
  salvageMtr?: number;
  uninspectedPcs?: number;
  uninspectedMtr?: number;
}

const STAGES_ORDER = [
  { code: 'ROLLING', label: 'Rolling Mill', short: 'ROLL', bg: 'bg-blue-50 text-blue-900 border-blue-200' },
  { code: 'HTC', label: 'HTC (QC)', short: 'HTC', bg: 'bg-teal-50 text-teal-900 border-teal-200' },
  { code: 'HOLLOW_HEAT_TREATMENT', label: 'Hollow Heat Treatment', short: 'HHT', bg: 'bg-amber-50 text-amber-900 border-amber-200' },
  { code: 'DRAW', label: 'Draw Bench', short: 'DRAW', bg: 'bg-indigo-50 text-indigo-900 border-indigo-200' },
  { code: 'PILGER', label: 'Cold Pilger Mill', short: 'PILGER', bg: 'bg-cyan-50 text-cyan-900 border-cyan-200' },
  { code: 'HEAT_TREATMENT', label: 'Heat Treatment', short: 'HT', bg: 'bg-orange-50 text-orange-900 border-orange-200' },
  { code: 'BAND_SAW', label: 'Band Saw', short: 'SAW', bg: 'bg-yellow-50 text-yellow-900 border-yellow-200' },
  { code: 'VDI', label: 'VDI / QC', short: 'VDI', bg: 'bg-purple-50 text-purple-900 border-purple-200' },
  { code: 'FINISHING', label: 'Finishing Line', short: 'FINISH', bg: 'bg-emerald-50 text-emerald-900 border-emerald-200' },
];

export default function WorkOrderTrackingClient() {
  const supabase = createClient();

  // Raw Database Data
  const [workOrders, setWorkOrders] = useState<WorkOrder[]>([]);
  const [rollingPlans, setRollingPlans] = useState<RollingPlan[]>([]);
  const [stageWip, setStageWip] = useState<StageWipRow[]>([]);
  const [productionLogs, setProductionLogs] = useState<ProductionLog[]>([]);
  const [processRoutes, setProcessRoutes] = useState<{ id: string; route_code: string; route_name: string }[]>([]);
  const [qcInspections, setQcInspections] = useState<any[]>([]);
  const [diversionPlans, setDiversionPlans] = useState<any[]>([]);
  const [rejectionDeclarations, setRejectionDeclarations] = useState<any[]>([]);
  const [canonicalQueueRows, setCanonicalQueueRows] = useState<any[]>([]);
  const [loading, setLoading] = useState<boolean>(true);

  // Filters
  const [filterWo, setFilterWo] = useState<string>('');
  const [filterCustomer, setFilterCustomer] = useState<string>('');
  const [fromOd, setFromOd] = useState<string>('');
  const [toOd, setToOd] = useState<string>('');
  const [fromDate, setFromDate] = useState<string>('');
  const [toDate, setToDate] = useState<string>('');
  const [filterStatus, setFilterStatus] = useState<string>('');
  const [showClosed, setShowClosed] = useState<boolean>(false);

  const deferredFilterWo = useDeferredValue(filterWo);
  const deferredFilterCustomer = useDeferredValue(filterCustomer);
  const deferredFromOd = useDeferredValue(fromOd);
  const deferredToOd = useDeferredValue(toOd);

  // UI state
  const [expandedWos, setExpandedWos] = useState<Record<string, boolean>>({});
  const [expandedMasterChildren, setExpandedMasterChildren] = useState<Record<string, boolean>>({});
  const [selectedFinishingWo, setSelectedFinishingWo] = useState<{
    wo: WorkOrder;
    stagesData: StageTrackingMetric[];
    isMaster: boolean;
    childInfo?: any;
    qcItems: any[];
    finishingLogs: ProductionLog[];
  } | null>(null);

  // Fetch initial data
  const fetchData = useCallback(async () => {
    setLoading(true);
    try {
      const fetchAllProductionLogs = async () => {
        const PAGE_SIZE = 1000;
        const all: any[] = [];
        let from = 0;
        while (true) {
          const { data, error } = await supabase
            .from('production_logs')
            .select('id, work_order_id, stage_id, process_date, output_qty, output_pcs, rejection_qty, rejection_pcs, htc_ok, htc_ok_pcs, heat_lot_no, remarks, created_at')
            .order('created_at', { ascending: false })
            .range(from, from + PAGE_SIZE - 1);
          if (error || !data || data.length === 0) break;
          all.push(...data);
          if (data.length < PAGE_SIZE) break;
          from += PAGE_SIZE;
        }
        return { data: all };
      };

      const { data: closedLogData } = await supabase
        .from('audit_log')
        .select('record_id')
        .eq('entity', 'work_orders_archive')
        .eq('action', 'CLOSED');
      const archivedIds = new Set<string>((closedLogData || []).map((c: any) => c.record_id).filter(Boolean));

      let woQuery = supabase.from('work_orders').select('*').order('created_at', { ascending: false });
      if (!showClosed && archivedIds.size > 0 && archivedIds.size <= 150) {
        woQuery = woQuery.not('id', 'in', `(${Array.from(archivedIds).join(',')})`);
      }

      const [woRes, plansRes, queueRes, logsRes, routesRes, stagesRes, qcRes, divsRes, rejDeclRes] = await Promise.all([
        woQuery,
        supabase
          .from('rolling_plans')
          .select('id, plan_no, work_order_id, process_route_id, planned_qty, multiple, mh_od, mh_wt, mh_l1, mh_l2, planned_rolling_date, status, created_at')
          .not('status', 'is', null)
          .order('created_at', { ascending: false }),
        fetch(`/api/production/queue?all_stages=true${showClosed ? '&include_closed=true' : ''}`).then((r) => (r.ok ? r.json() : null)).catch(() => null),
        fetchAllProductionLogs(),
        supabase.from('process_routes').select('id, route_code, route_name'),
        supabase.from('process_stages').select('id, stage_code, stage_name'),
        supabase
          .from('qc_inspections')
          .select('id, work_order_id, inspection_date, inspected_pcs, inspected_mtr, vdi_ok_pcs, vdi_ok_mtr, vdi_salvage_pcs, vdi_salvage_mtr, vdi_rejection_pcs, vdi_rejection_mtr, remarks, created_at')
          .order('inspection_date', { ascending: false }),
        supabase.from('diversion_plans').select('id, source_wo_id, target_wo_id, diverted_qty, work_center, multiple, reason, status'),
        supabase.from('rejection_declarations').select('id, work_order_id, work_center, rejected_pcs, rejected_mtr, qc_verified_pcs, qc_verified_mtr, ppc_approved_pcs, ppc_approved_mtr, status').eq('status', 'APPROVED'),
      ]);

      if (woRes.data) {
        setWorkOrders(!showClosed && archivedIds.size > 0 ? woRes.data.filter((w: any) => !archivedIds.has(w.id)) : woRes.data);
      }
      if (plansRes.data) setRollingPlans(plansRes.data);
      if (routesRes?.data) setProcessRoutes(routesRes.data);
      if (qcRes?.data) setQcInspections(qcRes.data);
      if (divsRes?.data) setDiversionPlans(divsRes.data);
      if (rejDeclRes?.data) setRejectionDeclarations(rejDeclRes.data);

      const stageById = new Map<string, { stage_code: string; stage_name: string }>();
      (stagesRes?.data || []).forEach((st: any) => {
        if (st.id) stageById.set(st.id, { stage_code: st.stage_code || '', stage_name: st.stage_name || '' });
      });

      if (queueRes?.success && Array.isArray(queueRes.data)) {
        setCanonicalQueueRows(queueRes.data);
        setStageWip(
          queueRes.data.map((r: any) => ({
            work_order_id: r.work_order_id || r.id,
            work_order_no: r.work_order_no,
            stage_code: r.stage_code,
            stage_name: r.stage_name,
            route_code: r.route_code,
            route_name: r.route_name,
            current_wip: Number(r.ready_mtr ?? r.current_wip ?? 0),
            current_wip_pcs: Math.round(Number(r.ready_pcs ?? r.current_wip_pcs ?? 0)),
          }))
        );
      } else {
        const wipFallback = await supabase
          .from('vw_route_stage_wip')
          .select('work_order_id, work_order_no, stage_code, stage_name, route_code, route_name, current_wip, current_wip_pcs')
          .gt('current_wip', 0);
        if (wipFallback.data) setStageWip(wipFallback.data);
      }

      if (logsRes.data) {
        const mappedLogs: ProductionLog[] = logsRes.data.map((l: any) => {
          const stInfo = stageById.get(l.stage_id);
          const pcsMatch = l.remarks ? l.remarks.match(/\[PCS:\s*(\d+)\]/i) || l.remarks.match(/PCS:\s*(\d+)/i) : null;
          const parsedPcs = pcsMatch ? parseInt(pcsMatch[1], 10) : 0;
          const rejPcsMatch = l.remarks ? l.remarks.match(/\[REJ_PCS:\s*(\d+)\]/i) || l.remarks.match(/REJ_PCS:\s*(\d+)/i) : null;
          const parsedRejPcs = rejPcsMatch ? parseInt(rejPcsMatch[1], 10) : 0;
          return {
            id: l.id,
            work_order_id: l.work_order_id,
            stage_code: stInfo?.stage_code || '',
            stage_name: stInfo?.stage_name || '',
            shift_date: l.process_date || l.created_at?.slice(0, 10),
            shift: null,
            heat_no: l.heat_lot_no || null,
            lot_no: l.heat_lot_no || null,
            output_qty: Number(l.output_qty || 0),
            output_pcs: Number(l.output_pcs || parsedPcs || 0),
            rejection_qty: Number(l.rejection_qty || 0),
            rejection_pcs: Number(l.rejection_pcs || parsedRejPcs || 0),
            htc_ok: Number(l.htc_ok ?? l.htc_ok_qty ?? 0),
            htc_ok_qty: Number(l.htc_ok ?? l.htc_ok_qty ?? 0),
            htc_ok_pcs: Number(l.htc_ok_pcs || (Number(l.htc_ok ?? l.htc_ok_qty ?? 0) > 0 ? parsedPcs : 0)),
            operator_name: l.operator_name || null,
            remarks: l.remarks || null,
            created_at: l.created_at,
          };
        });
        setProductionLogs(mappedLogs);
      }
    } catch (err) {
      console.error('Failed to load tracking data:', err);
    }
    setLoading(false);
  }, [supabase, showClosed]);

  useEffect(() => {
    void fetchData();
  }, [fetchData]);

  const searchParams = useSearchParams();

  // Read URL search query param whenever searchParams changes or on mount
  useEffect(() => {
    const q = searchParams?.get('wo') || searchParams?.get('search');
    if (q) {
      setFilterWo(q);
    }
  }, [searchParams]);

  // Campaign Mapping
  const campaignMeta = useMemo(() => {
    const masterMap = new Map<string, any>(); // key: master_wo_id -> plan
    const childMap = new Map<string, { master_wo_id: string; master_wo_no: string; master_plan_no: string; planned_mtr?: number; planned_pcs?: number }>();

    for (const p of rollingPlans) {
      try {
        const parsed = typeof p.status === 'string' ? JSON.parse(p.status) : p.status;
        if (parsed?.is_master && Array.isArray(parsed?.child_work_orders)) {
          masterMap.set(p.work_order_id, {
            ...p,
            parsed,
            child_work_orders: parsed.child_work_orders,
          });
          for (const c of parsed.child_work_orders) {
            const childId = c.work_order_id || c.id;
            if (childId) {
              childMap.set(childId, {
                master_wo_id: p.work_order_id,
                master_wo_no: parsed.master_wo_no,
                master_plan_no: p.plan_no,
                planned_mtr: Number(c.planned_mtr || 0),
                planned_pcs: Number(c.planned_pcs || 0),
              });
            }
          }
        } else if (parsed?.is_child) {
          childMap.set(p.work_order_id, {
            master_wo_id: parsed.master_wo_id,
            master_wo_no: parsed.master_wo_no,
            master_plan_no: parsed.master_plan_no,
            planned_mtr: Number(parsed.planned_mtr || p.planned_qty || 0),
            planned_pcs: Number(parsed.planned_pcs || 0),
          });
        }
      } catch { }
    }

    // CRITICAL: Any work order that is a Master in its own campaign must not be treated as a child!
    for (const masterWoId of masterMap.keys()) {
      childMap.delete(masterWoId);
    }
    // Also remove any order that is a master from child_work_orders of earlier campaigns
    for (const [mWoId, masterObj] of masterMap.entries()) {
      if (Array.isArray(masterObj.child_work_orders)) {
        masterObj.child_work_orders = masterObj.child_work_orders.filter(
          (c: any) => !masterMap.has(c.work_order_id || c.id)
        );
      }
    }

    return { masterMap, childMap };
  }, [rollingPlans]);

  // Set of work order IDs for which rolling has been done
  // RULE: Work Order Tracking Sheet strictly displays ONLY work orders for which rolling has been performed.
  const rolledWoIdSet = useMemo(() => {
    const rolledSet = new Set<string>();
    const masterWithRolling = new Set<string>();

    // 1. Production logs: any ROLLING log with output/HTC OK/rejection/pcs, or any downstream stage output
    for (const log of productionLogs) {
      const isRolling = log.stage_code === 'ROLLING' || log.stage_code === 'HOT_ROLLING' || log.stage_code === 'HTC';
      const hasRollingOutput =
        Number(log.output_qty || 0) > 0 ||
        Number(log.htc_ok_qty || 0) > 0 ||
        Number(log.output_pcs || 0) > 0 ||
        Number(log.rejection_qty || 0) > 0;

      const isDownstream = ['HOLLOW_HEAT_TREATMENT', 'DRAW', 'HEAT_TREATMENT', 'FINISHING'].includes(log.stage_code);
      const hasDownstreamOutput = Number(log.output_qty || 0) > 0 || Number(log.output_pcs || 0) > 0;

      if ((isRolling && hasRollingOutput) || (isDownstream && hasDownstreamOutput)) {
        rolledSet.add(log.work_order_id);
        if (isRolling && hasRollingOutput) {
          masterWithRolling.add(log.work_order_id);
        }
      }
    }

    // 1.5. Work orders with active material diversions (incoming or outgoing)
    for (const div of diversionPlans) {
      if (div.target_wo_id) rolledSet.add(div.target_wo_id);
      if (div.source_wo_id) rolledSet.add(div.source_wo_id);
    }

    // 2. Multi-WO campaigns: In a campaign, rolling is performed under the master work order.
    // If the master campaign has had rolling done, all linked child work orders are also considered rolled.
    campaignMeta.childMap.forEach((childMeta, childWoId) => {
      if (masterWithRolling.has(childMeta.master_wo_id) || rolledSet.has(childMeta.master_wo_id)) {
        rolledSet.add(childWoId);
      }
    });

    campaignMeta.masterMap.forEach((masterPlan, masterWoId) => {
      if (rolledSet.has(masterWoId) && Array.isArray(masterPlan.child_work_orders)) {
        for (const child of masterPlan.child_work_orders) {
          const cId = child.work_order_id || child.id;
          if (cId) rolledSet.add(cId);
        }
      }
    });

    return rolledSet;
  }, [productionLogs, campaignMeta, diversionPlans]);

  // Total rolled orders count in database
  const totalRolledCount = useMemo(() => {
    return workOrders.filter((wo) => rolledWoIdSet.has(wo.id)).length;
  }, [workOrders, rolledWoIdSet]);

  // Filtered Work Orders: ONLY work for which rolling has been done will be shown (unless explicitly searched)
  const filteredWorkOrders = useMemo(() => {
    const isExplicitSearch = Boolean(deferredFilterWo.trim());

    return workOrders.filter((wo) => {
      // If user is explicitly searching, allow finding matching orders across the whole catalog
      if (!isExplicitSearch && !rolledWoIdSet.has(wo.id)) {
        return false;
      }

      // 1. Work Order / Customer / Grade Search Filter
      if (deferredFilterWo.trim()) {
        const query = deferredFilterWo.trim().toLowerCase();
        const matchWo = wo.work_order_no.toLowerCase().includes(query);
        const matchCust = (wo.customer_name || '').toLowerCase().includes(query);
        const matchGrade = (wo.grade || '').toLowerCase().includes(query);
        if (!matchWo && !matchCust && !matchGrade) return false;
      }

      // 2. Customer Filter
      if (deferredFilterCustomer.trim()) {
        const match = (wo.customer_name || '').toLowerCase().includes(deferredFilterCustomer.trim().toLowerCase());
        if (!match) return false;
      }

      // 3. OD Range Filter (From OD to To OD)
      const od = Number(wo.size_od || 0);
      if (deferredFromOd !== '' && !isNaN(Number(deferredFromOd))) {
        if (od < Number(deferredFromOd)) return false;
      }
      if (deferredToOd !== '' && !isNaN(Number(deferredToOd))) {
        if (od > Number(deferredToOd)) return false;
      }

      // 4. Date Range Filter (From Date to To Date)
      const d = (wo.target_date || wo.created_at || '').slice(0, 10);
      if (fromDate && d < fromDate) return false;
      if (toDate && d > toDate) return false;

      // 5. Status Filter
      if (filterStatus && wo.status !== filterStatus) return false;

      return true;
    });
  }, [workOrders, rolledWoIdSet, deferredFilterWo, deferredFilterCustomer, deferredFromOd, deferredToOd, fromDate, toDate, filterStatus]);

  // Helper to get aggregated stage metrics for a work order
  // RULE 1: WIP is strictly calculated AFTER rolling production is done, and ONLY from HTC OK quantity.
  // RULE 2: In multi-WO campaigns, child work orders are bundled under the master campaign for pre-finishing stages.
  const getWoTrackingData = useCallback(
    (wo: WorkOrder) => {
      const avgLen = wo.l1 && wo.l2 ? (wo.l1 + wo.l2) / 2 : wo.l1 || wo.l2 || 6.0;
      const isMaster = campaignMeta.masterMap.has(wo.id);
      const masterInfo = campaignMeta.masterMap.get(wo.id);
      const childInfo = isMaster ? null : campaignMeta.childMap.get(wo.id);

      // Associated rolling plan: prioritize master campaign plan if this order is a master
      const plan = masterInfo || rollingPlans.find((p) => p.work_order_id === wo.id);

      // Determine master work order ID if this is a child order
      const effectiveMasterWoId = childInfo ? childInfo.master_wo_id : wo.id;
      const masterLogs = productionLogs.filter((l) => l.work_order_id === effectiveMasterWoId);
      const woLogs = productionLogs.filter((l) => l.work_order_id === wo.id);

      const campaignChildWoIds: string[] = isMaster && masterInfo?.child_work_orders
        ? masterInfo.child_work_orders
          .map((c: any) => c.work_order_id || c.id)
          .filter((cId: string) => Boolean(cId) && !campaignMeta.masterMap.has(cId))
        : [];
      const campaignWoIdSet = new Set<string>([wo.id, ...campaignChildWoIds]);

      // Diversions helper for this work order / master
      const isSalvageDiversion = (d: any) =>
        (d.work_center || '').toUpperCase() === 'VDI_SALVAGE' ||
        parseDiversionStages(d).sourceStage === 'VDI_SALVAGE' ||
        (d.reason || '').toLowerCase().includes('salvage') ||
        (d.reason || '').toLowerCase().includes('offcut') ||
        (d.reason || '').toLowerCase().includes('remnant') ||
        ((d.reason || '').toLowerCase().includes('[from_stage: vdi]') && (d.reason || '').toLowerCase().includes('middle'));

      const isDivApproved = (d: any) => d.status == null || d.status === 'APPROVED';

      const getStageDivIn = (wId: string, stageCode: string) =>
        diversionPlans
          .filter((d: any) => isDivApproved(d) && d.target_wo_id === wId && parseDiversionStages(d).targetStage === stageCode)
          .reduce((sum: number, d: any) => sum + Number(d.diverted_qty || 0), 0);

      const getStageDivOut = (wId: string, stageCode: string) =>
        diversionPlans
          .filter((d: any) => isDivApproved(d) && d.source_wo_id === wId && parseDiversionStages(d).sourceStage === stageCode && (stageCode !== 'VDI' || !isSalvageDiversion(d)))
          .reduce((sum: number, d: any) => sum + Number(d.diverted_qty || 0), 0);

      const getStageDivInPcs = (wId: string, stageCode: string, fallbackTargetAvgLen: number = avgLen) => {
        const matching = diversionPlans.filter((d: any) => isDivApproved(d) && d.target_wo_id === wId && parseDiversionStages(d).targetStage === stageCode);
        return matching.reduce((sum: number, d: any) => {
          const dQty = Number(d.diverted_qty || 0);
          if (dQty <= 0) return sum;
          const mult = parseDiversionStages(d).multiple;
          const srcWo = workOrders.find((w) => w.id === d.source_wo_id);
          const srcL1 = Number(srcWo?.l1 || 0);
          const srcL2 = Number(srcWo?.l2 || 0);
          const srcAvgLen = srcL1 > 0 && srcL2 > 0 ? (srcL1 + srcL2) / 2 : srcL1 || fallbackTargetAvgLen;
          const srcMotherPcs = srcAvgLen > 0 ? Math.round(dQty / srcAvgLen) : 0;
          const cutPcs = srcMotherPcs > 0 ? Math.round(srcMotherPcs * mult) : (fallbackTargetAvgLen > 0 ? Math.round(dQty / fallbackTargetAvgLen) : 0);
          return sum + cutPcs;
        }, 0);
      };

      const getStageDivOutPcs = (wId: string, stageCode: string, sourceAvgLen: number = avgLen) => {
        const matching = diversionPlans.filter((d: any) => isDivApproved(d) && d.source_wo_id === wId && parseDiversionStages(d).sourceStage === stageCode && (stageCode !== 'VDI' || !isSalvageDiversion(d)));
        return matching.reduce((sum: number, d: any) => {
          const dQty = Number(d.diverted_qty || 0);
          if (dQty <= 0) return sum;
          const pcsMatch = typeof d.reason === 'string' ? d.reason.match(/\[PCS:\s*([0-9]+)\]/i) : null;
          return sum + (pcsMatch ? Number(pcsMatch[1]) : (sourceAvgLen > 0 ? Math.round(dQty / sourceAvgLen) : 0));
        }, 0);
      };

      // Route determination: check stageWip (from vw_route_stage_wip) or rolling plan route
      const planRoute = processRoutes.find((r) => r.id === plan?.process_route_id);
      const woWipRows = stageWip.filter((s) => s.work_order_id === wo.id || s.work_order_id === effectiveMasterWoId);
      const routeCode = (planRoute?.route_code || woWipRows[0]?.route_code || '').toUpperCase();
      const isSsSteelRoute = routeCode === 'SS_STEEL' || woWipRows.some((s) => s.stage_code === 'PILGER');
      const hasHtcInRoute = true; // Universal for all seamless pipe routes after hot rolling
      const hasHhtInRoute = routeCode === 'ALLOY_CDS' || routeCode === 'ALLOY_HFS' || routeCode.includes('ALLOY') || woWipRows.some((s) => s.stage_code === 'HOLLOW_HEAT_TREATMENT');
      const hasPilgerInRoute = isSsSteelRoute;
      const hasDrawInRoute = routeCode === 'CDS' || routeCode === 'ALLOY_CDS' || routeCode.includes('CDS') || woWipRows.some((s) => s.stage_code === 'DRAW');
      const hasHtInRoute = routeCode === 'CDS' || routeCode === 'ALLOY_CDS' || routeCode.includes('CDS') || isSsSteelRoute || woWipRows.some((s) => s.stage_code === 'HEAT_TREATMENT');
      const hasBandSawInRoute = true;

      // Rolling production stats (tracked under master campaign or single order)
      const getLogPcs = (l: any) => {
        if (Number(l.output_pcs || 0) > 0) return Number(l.output_pcs);
        const { pcs } = extractPcsFromRemarks(l.remarks);
        return pcs || 0;
      };
      const getLogRejPcs = (l: any) => {
        if (Number(l.rejection_pcs || 0) > 0) return Number(l.rejection_pcs);
        const { rejPcs } = extractPcsFromRemarks(l.remarks);
        return rejPcs || 0;
      };
      const getLogHtcOkPcs = (l: any) => {
        if (Number(l.htc_ok_pcs || 0) > 0) return Number(l.htc_ok_pcs);
        const htcVal = Number(l.htc_ok ?? l.htc_ok_qty ?? 0);
        if (htcVal > 0) {
          const { pcs, rejPcs } = extractPcsFromRemarks(l.remarks);
          const totalPcs = pcs || (Number(l.output_pcs || 0) > 0 ? Number(l.output_pcs) : 0);
          const rejectedPcs = rejPcs || (Number(l.rejection_pcs || 0) > 0 ? Number(l.rejection_pcs) : 0);
          if (totalPcs > 0) {
            return Math.max(0, totalPcs - rejectedPcs);
          }
          return mhAvgLen > 0 ? Math.round(htcVal / mhAvgLen) : 0;
        }
        return 0;
      };

      // Rolling production stats (HOT_ROLLING and ROLLING only - NOT HTC!)
      const mhAvgLen = (plan?.mh_l1 && plan?.mh_l2 ? (plan.mh_l1 + plan.mh_l2) / 2 : plan?.mh_l1 || plan?.mh_l2) || avgLen;
      const masterRollLogs = masterLogs.filter((l) => l.stage_code === 'ROLLING' || l.stage_code === 'HOT_ROLLING');
      const rollingOutMtr = masterRollLogs.reduce((sum, l) => sum + Number(l.output_qty || 0), 0);
      const rollingOutPcsLogged = masterRollLogs.reduce((sum, l) => sum + getLogPcs(l), 0);
      const rollingOutPcs = rollingOutPcsLogged > 0 ? rollingOutPcsLogged : (mhAvgLen > 0 ? Math.round(rollingOutMtr / mhAvgLen) : 0);

      const rollingRejMtr = masterRollLogs.reduce((sum, l) => sum + Number(l.rejection_qty || 0), 0);
      const rollingRejPcsLogged = masterRollLogs.reduce((sum, l) => sum + getLogRejPcs(l), 0);
      const rollingRejPcs = rollingRejPcsLogged > 0 ? rollingRejPcsLogged : (mhAvgLen > 0 ? Math.round(rollingRejMtr / mhAvgLen) : 0);

      // HTC (Hot Test Check) stats (from stage_code === 'HTC')
      const masterHtcLogs = masterLogs.filter((l) => l.stage_code === 'HTC');
      const hasDedicatedHtcLogs = masterHtcLogs.length > 0;

      // Legacy rolling logs might have had htc_ok recorded directly on the rolling log
      const legacyRollingHtcOkMtr = masterRollLogs.reduce((sum, l) => sum + Number(l.htc_ok_qty ?? l.htc_ok ?? 0), 0);
      const legacyRollingHtcOkPcsLogged = masterRollLogs.reduce((sum, l) => sum + getLogHtcOkPcs(l), 0);
      const legacyRollingHtcOkPcs = legacyRollingHtcOkPcsLogged > 0
        ? legacyRollingHtcOkPcsLogged
        : (!hasDedicatedHtcLogs && rollingRejPcs === 0 && rollingOutPcs > 0 ? rollingOutPcs : (mhAvgLen > 0 ? Math.round(legacyRollingHtcOkMtr / mhAvgLen) : 0));

      const htcLogOutMtr = masterHtcLogs.reduce((sum, l) => sum + Number(l.output_qty || 0), 0);
      const htcLogOutPcsLogged = masterHtcLogs.reduce((sum, l) => sum + getLogPcs(l), 0);
      const htcLogOutPcs = htcLogOutPcsLogged > 0 ? htcLogOutPcsLogged : (mhAvgLen > 0 ? Math.round(htcLogOutMtr / mhAvgLen) : 0);

      const htcLogRejMtr = masterHtcLogs.reduce((sum, l) => sum + Number(l.rejection_qty || 0), 0);
      const htcLogRejPcsLogged = masterHtcLogs.reduce((sum, l) => sum + getLogRejPcs(l), 0);
      const htcLogRejPcs = htcLogRejPcsLogged > 0 ? htcLogRejPcsLogged : (mhAvgLen > 0 ? Math.round(htcLogRejMtr / mhAvgLen) : 0);

      const htcLogOkMtr = masterHtcLogs.reduce((sum, l) => sum + Number(l.htc_ok_qty ?? l.htc_ok ?? (Number(l.output_qty || 0) - Number(l.rejection_qty || 0))), 0);
      const htcLogOkPcsLogged = masterHtcLogs.reduce((sum, l) => sum + getLogHtcOkPcs(l), 0);
      const htcLogOkPcs = htcLogOkPcsLogged > 0
        ? htcLogOkPcsLogged
        : (htcLogRejPcs === 0 && htcLogOutPcs > 0 ? htcLogOutPcs : (mhAvgLen > 0 ? Math.round(htcLogOkMtr / mhAvgLen) : 0));

      const htcOutMtr = hasDedicatedHtcLogs ? htcLogOutMtr : (legacyRollingHtcOkMtr > 0 ? legacyRollingHtcOkMtr : rollingOutMtr);
      const htcOutPcs = hasDedicatedHtcLogs ? htcLogOutPcs : (legacyRollingHtcOkPcs > 0 ? legacyRollingHtcOkPcs : rollingOutPcs);
      const htcRejMtr = htcLogRejMtr;
      const htcRejPcs = htcLogRejPcs;
      const htcOkMtr = hasDedicatedHtcLogs ? (htcLogOkMtr > 0 ? htcLogOkMtr : htcLogOutMtr) : (legacyRollingHtcOkMtr > 0 ? legacyRollingHtcOkMtr : rollingOutMtr);
      const htcOkPcs = hasDedicatedHtcLogs ? (htcLogOkPcs > 0 ? htcLogOkPcs : htcLogOutPcs) : (legacyRollingHtcOkPcs > 0 ? legacyRollingHtcOkPcs : rollingOutPcs);

      // Hollow Heat Treatment (HHT) stats (from stage_code === 'HOLLOW_HEAT_TREATMENT')
      const masterHhtLogs = masterLogs.filter((l) => l.stage_code === 'HOLLOW_HEAT_TREATMENT');
      const hhtOutMtr = masterHhtLogs.reduce((sum, l) => sum + Number(l.output_qty || 0), 0);
      const hhtOutPcsLogged = masterHhtLogs.reduce((sum, l) => sum + getLogPcs(l), 0);
      const hhtOutPcs = hhtOutPcsLogged > 0 ? hhtOutPcsLogged : (mhAvgLen > 0 ? Math.round(hhtOutMtr / mhAvgLen) : 0);

      const hhtRejMtr = masterHhtLogs.reduce((sum, l) => sum + Number(l.rejection_qty || 0), 0);
      const hhtRejPcsLogged = masterHhtLogs.reduce((sum, l) => sum + getLogRejPcs(l), 0);
      const hhtRejPcs = hhtRejPcsLogged > 0 ? hhtRejPcsLogged : (mhAvgLen > 0 ? Math.round(hhtRejMtr / mhAvgLen) : 0);

      const hhtOkMtr = masterHhtLogs.reduce((sum, l) => sum + Number(l.htc_ok_qty ?? l.htc_ok ?? (Number(l.output_qty || 0) - Number(l.rejection_qty || 0))), 0);
      const hhtOkPcsLogged = masterHhtLogs.reduce((sum, l) => sum + getLogHtcOkPcs(l), 0);
      const hhtOkPcs = hhtOkPcsLogged > 0
        ? hhtOkPcsLogged
        : (hhtRejPcs === 0 && hhtOutPcs > 0 ? hhtOutPcs : (mhAvgLen > 0 ? Math.round(hhtOkMtr / mhAvgLen) : 0));

      // Draw Bench stats
      const masterDrawLogs = masterLogs.filter((l) => l.stage_code === 'DRAW');
      const drawOutMtr = masterDrawLogs.reduce((sum, l) => sum + Number(l.output_qty || 0), 0);
      const drawOutPcsLogged = masterDrawLogs.reduce((sum, l) => sum + getLogPcs(l), 0);
      const drawOutPcs = drawOutPcsLogged > 0 ? drawOutPcsLogged : (avgLen > 0 ? Math.round(drawOutMtr / avgLen) : 0);

      const drawRejMtr = masterDrawLogs.reduce((sum, l) => sum + Number(l.rejection_qty || 0), 0);
      const drawRejPcsLogged = masterDrawLogs.reduce((sum, l) => sum + getLogRejPcs(l), 0);
      const drawRejPcs = drawRejPcsLogged > 0 ? drawRejPcsLogged : (avgLen > 0 ? Math.round(drawRejMtr / avgLen) : 0);

      // Cold Pilger Mill stats
      const masterPilgerLogs = masterLogs.filter((l) => l.stage_code === 'PILGER');
      const pilgerOutMtr = masterPilgerLogs.reduce((sum, l) => sum + Number(l.output_qty || 0), 0);
      const pilgerOutPcsLogged = masterPilgerLogs.reduce((sum, l) => sum + getLogPcs(l), 0);
      const pilgerOutPcs = pilgerOutPcsLogged > 0 ? pilgerOutPcsLogged : (avgLen > 0 ? Math.round(pilgerOutMtr / avgLen) : 0);

      const pilgerRejMtr = masterPilgerLogs.reduce((sum, l) => sum + Number(l.rejection_qty || 0), 0);
      const pilgerRejPcsLogged = masterPilgerLogs.reduce((sum, l) => sum + getLogRejPcs(l), 0);
      const pilgerRejPcs = pilgerRejPcsLogged > 0 ? pilgerRejPcsLogged : (avgLen > 0 ? Math.round(pilgerRejMtr / avgLen) : 0);

      // Heat Treatment stats
      const masterHtLogs = masterLogs.filter((l) => l.stage_code === 'HEAT_TREATMENT');
      const htOutMtr = masterHtLogs.reduce((sum, l) => sum + Number(l.output_qty || 0), 0);
      const htOutPcsLogged = masterHtLogs.reduce((sum, l) => sum + getLogPcs(l), 0);
      const htOutPcs = htOutPcsLogged > 0 ? htOutPcsLogged : (avgLen > 0 ? Math.round(htOutMtr / avgLen) : 0);

      const htRejMtr = masterHtLogs.reduce((sum, l) => sum + Number(l.rejection_qty || 0), 0);
      const htRejPcsLogged = masterHtLogs.reduce((sum, l) => sum + getLogRejPcs(l), 0);
      const htRejPcs = htRejPcsLogged > 0 ? htRejPcsLogged : (avgLen > 0 ? Math.round(htRejMtr / avgLen) : 0);

      // Band Saw stats
      const masterBandSawLogs = masterLogs.filter((l) => l.stage_code === 'BAND_SAW');
      const bandSawOutMtr = masterBandSawLogs.reduce((sum, l) => sum + Number(l.output_qty || 0), 0);
      const bandSawOutPcsLogged = masterBandSawLogs.reduce((sum, l) => sum + getLogPcs(l), 0);
      const bandSawOutPcs = bandSawOutPcsLogged > 0 ? bandSawOutPcsLogged : (avgLen > 0 ? Math.round(bandSawOutMtr / avgLen) : 0);

      const bandSawRejMtr = masterBandSawLogs.reduce((sum, l) => sum + Number(l.rejection_qty || 0), 0);
      const bandSawRejPcsLogged = masterBandSawLogs.reduce((sum, l) => sum + getLogRejPcs(l), 0);
      const bandSawRejPcs = bandSawRejPcsLogged > 0 ? bandSawRejPcsLogged : (avgLen > 0 ? Math.round(bandSawRejMtr / avgLen) : 0);

      // VDI stats from production_logs AND qc_inspections
      const relevantVdiQcList = qcInspections.filter((q: any) =>
        isMaster ? campaignWoIdSet.has(q.work_order_id) : q.work_order_id === wo.id
      );
      const qcVdiOkMtr = relevantVdiQcList.reduce((sum: number, q: any) => sum + Number(q.vdi_ok_mtr || 0), 0);
      const qcVdiOkPcs = relevantVdiQcList.reduce((sum: number, q: any) => sum + Number(q.vdi_ok_pcs || 0), 0);
      const qcVdiRejMtr = relevantVdiQcList.reduce((sum: number, q: any) => sum + Number(q.vdi_rejection_mtr || 0), 0);
      const qcVdiRejPcs = relevantVdiQcList.reduce((sum: number, q: any) => sum + Number(q.vdi_rejection_pcs || 0), 0);
      const qcVdiInspectedPcs = relevantVdiQcList.reduce(
        (sum: number, q: any) => sum + Number(q.inspected_pcs || (Number(q.vdi_ok_pcs || 0) + Number(q.vdi_salvage_pcs || 0) + Number(q.vdi_rejection_pcs || 0))),
        0
      );

      const masterVdiLogs = isMaster
        ? productionLogs.filter((l) => campaignWoIdSet.has(l.work_order_id) && l.stage_code === 'VDI')
        : woLogs.filter((l) => l.stage_code === 'VDI');

      const logVdiOutMtr = masterVdiLogs.reduce((sum, l) => sum + Number(l.output_qty || 0), 0);
      const logVdiOutPcsLogged = masterVdiLogs.reduce((sum, l) => sum + getLogPcs(l), 0);
      const logVdiOutPcs = logVdiOutPcsLogged > 0 ? logVdiOutPcsLogged : (avgLen > 0 ? Math.round(logVdiOutMtr / avgLen) : 0);

      const logVdiRejMtr = masterVdiLogs.reduce((sum, l) => sum + Number(l.rejection_qty || 0), 0);
      const logVdiRejPcsLogged = masterVdiLogs.reduce((sum, l) => sum + getLogRejPcs(l), 0);
      const logVdiRejPcs = logVdiRejPcsLogged > 0 ? logVdiRejPcsLogged : (avgLen > 0 ? Math.round(logVdiRejMtr / avgLen) : 0);

      const vdiOutMtr = Math.max(logVdiOutMtr, qcVdiOkMtr);
      const vdiOutPcs = Math.max(logVdiOutPcs, qcVdiOkPcs);
      const vdiRejMtr = Math.max(logVdiRejMtr, qcVdiRejMtr);
      const vdiRejPcs = Math.max(logVdiRejPcs, qcVdiRejPcs);

      // Finishing stats (tracked PER WORK ORDER)
      const finLogs = woLogs.filter((l) => l.stage_code === 'FINISHING');
      const finOutMtr = finLogs.reduce((sum, l) => sum + Number(l.output_qty || 0), 0);
      const finOutPcsLogged = finLogs.reduce((sum, l) => sum + getLogPcs(l), 0);
      const finOutPcs = finOutPcsLogged > 0 ? finOutPcsLogged : (avgLen > 0 ? Math.round(finOutMtr / avgLen) : 0);

      const finRejMtr = finLogs.reduce((sum, l) => sum + Number(l.rejection_qty || 0), 0);
      const finRejPcsLogged = finLogs.reduce((sum, l) => sum + getLogRejPcs(l), 0);
      const finRejPcs = finRejPcsLogged > 0 ? finRejPcsLogged : (avgLen > 0 ? Math.round(finRejMtr / avgLen) : 0);

      // Planned rolling target
      let rollPlanMtr = Number(plan?.planned_qty || 0);
      let rollPlanPcs = rollPlanMtr > 0 && mhAvgLen > 0 ? Math.round(rollPlanMtr / mhAvgLen) : 0;
      if (isMaster && masterInfo) {
        rollPlanMtr = Number(masterInfo.parsed?.total_campaign_mtr || rollPlanMtr);
        rollPlanPcs = Number(masterInfo.parsed?.total_campaign_pcs || rollPlanPcs);
      }

      // Stage-by-stage stats
      const todayTime = new Date().getTime();
      const getStageAging = (wip: number, logs: ProductionLog[], upstreamLogs: ProductionLog[]) => {
        if (wip <= 0) return { dwellDays: 0, agingSeverity: 'NORMAL' as const };
        const logDate = logs[0]?.shift_date || logs[0]?.created_at?.slice(0, 10);
        const upDate = upstreamLogs[0]?.shift_date || upstreamLogs[0]?.created_at?.slice(0, 10);
        const planDate = plan?.rolling_date || plan?.created_at?.slice(0, 10) || wo.created_at?.slice(0, 10);
        const actDateStr = logDate || upDate || planDate;
        if (!actDateStr) return { dwellDays: 0, agingSeverity: 'NORMAL' as const };
        const days = Math.max(0, Math.floor((todayTime - new Date(actDateStr).getTime()) / (1000 * 60 * 60 * 24)));
        const sev: 'NORMAL' | 'WARNING' | 'CRITICAL' = days > 5 ? 'CRITICAL' : days >= 3 ? 'WARNING' : 'NORMAL';
        return { dwellDays: days, agingSeverity: sev };
      };

      let planMultiple = 1;
      try {
        const parsed = typeof plan?.status === 'string' ? JSON.parse(plan.status) : plan?.status;
        planMultiple = Number(plan?.multiple || parsed?.multiple || 1);
      } catch { }

      let motherPcsCutTotal = 0;
      for (const log of masterBandSawLogs) {
        const { motherPcs: mPcs } = extractBandSawCutsFromRemarks(log.remarks);
        if (mPcs != null && mPcs > 0) {
          motherPcsCutTotal += mPcs;
        } else {
          const p = getLogPcs(log);
          motherPcsCutTotal += planMultiple > 1 ? Math.round(p / planMultiple) : p;
        }
      }

      const downstreamMotherPcsFromBandSaw = motherPcsCutTotal > 0
        ? motherPcsCutTotal
        : (mhAvgLen > 0 && (bandSawOutMtr + bandSawRejMtr) > 0
          ? Math.round((bandSawOutMtr + bandSawRejMtr) / mhAvgLen)
          : ((bandSawOutPcs + bandSawRejPcs) > 0
            ? (planMultiple > 1 ? Math.ceil((bandSawOutPcs + bandSawRejPcs) / planMultiple) : (bandSawOutPcs + bandSawRejPcs))
            : (qcVdiInspectedPcs > 0
              ? (planMultiple > 1 ? Math.ceil(qcVdiInspectedPcs / planMultiple) : qcVdiInspectedPcs)
              : (finOutPcs > 0 ? (planMultiple > 1 ? Math.ceil(finOutPcs / planMultiple) : finOutPcs) : 0))));

      const isOrderCompletedRaw = String(wo.status || '').toLowerCase() === 'completed' || String(wo.status || '').toLowerCase() === 'closed';
      const hasActiveChildOrders = isMaster && campaignChildWoIds.some((cId: string) => {
        const childWo = workOrders.find((w) => w.id === cId);
        if (!childWo) return false;
        const st = String(childWo.status || '').toLowerCase();
        return st === 'in progress' || st === 'in_progress';
      });
      const isOrderCompleted = isOrderCompletedRaw && !hasActiveChildOrders;

      // Canonical Queue lookup for 100% parity across Dashboard, WIP Matrix, Production Entry, and Tracking
      const woQueueRows = canonicalQueueRows.filter((qr: any) => qr.work_order_id === wo.id);
      const masterQueueRows = effectiveMasterWoId ? canonicalQueueRows.filter((qr: any) => qr.work_order_id === effectiveMasterWoId) : [];
      const relevantQueueRows = woQueueRows.length > 0 ? woQueueRows : masterQueueRows;
      const targetQueueRow = childInfo
        ? (woQueueRows.find((qr: any) => qr.stage_code === 'FINISHING') || woQueueRows[0] || relevantQueueRows[0])
        : relevantQueueRows[0];
      const salvageQueueRow = childInfo
        ? (woQueueRows.find((qr: any) => qr.stage_code === 'VDI_SALVAGE') || masterQueueRows.find((qr: any) => qr.stage_code === 'VDI_SALVAGE'))
        : relevantQueueRows.find((qr: any) => qr.stage_code === 'VDI_SALVAGE');

      const stagesData: StageTrackingMetric[] = STAGES_ORDER.map((stageDef): StageTrackingMetric => {
        const stageCode = stageDef.code;

        const queueWipInfo = targetQueueRow?.work_centers_wip?.find((w: any) => {
          if (stageCode === 'ROLLING') return w.stage_code === 'HOT_ROLLING' || w.stage_code === 'ROLLING';
          return w.stage_code === stageCode;
        });

        // RULE 2: Child work orders in campaigns are bundled under master for pre-finishing stages
        if (childInfo && stageCode !== 'FINISHING') {
          if (
            (stageCode === 'HOLLOW_HEAT_TREATMENT' && !hasHhtInRoute) ||
            (stageCode === 'PILGER' && !hasPilgerInRoute) ||
            (stageCode === 'DRAW' && !hasDrawInRoute) ||
            (stageCode === 'HEAT_TREATMENT' && !hasHtInRoute)
          ) {
            return {
              ...stageDef,
              isBundled: false,
              isNotInRoute: true,
              planMtr: 0,
              planPcs: 0,
              outMtr: 0,
              outPcs: 0,
              rejMtr: 0,
              rejPcs: 0,
              htcOkMtr: 0,
              htcOkPcs: 0,
              wipMtr: 0,
              wipPcs: 0,
              wipMt: 0,
              logsCount: 0,
              dwellDays: 0,
              agingSeverity: 'NORMAL',
            };
          }
          // If VDI stage, show child's own QC inspection output, while uninspected queue WIP stays pooled under master
          if (stageCode === 'VDI') {
            const childQcList = qcInspections.filter((q: any) => q.work_order_id === wo.id);
            const childQcOkMtr = childQcList.reduce((sum: number, q: any) => sum + Number(q.vdi_ok_mtr || 0), 0);
            const childQcOkPcs = childQcList.reduce((sum: number, q: any) => sum + Number(q.vdi_ok_pcs || 0), 0);
            const childQcRejMtr = childQcList.reduce((sum: number, q: any) => sum + Number(q.vdi_rejection_mtr || 0), 0);
            const childQcRejPcs = childQcList.reduce((sum: number, q: any) => sum + Number(q.vdi_rejection_pcs || 0), 0);
            return {
              ...stageDef,
              isBundled: true,
              planMtr: Number(childInfo.planned_mtr || wo.ordered_qty),
              planPcs: 0,
              outMtr: childQcOkMtr,
              outPcs: childQcOkPcs,
              rejMtr: childQcRejMtr,
              rejPcs: childQcRejPcs,
              htcOkMtr: 0,
              htcOkPcs: 0,
              wipMtr: 0,
              wipPcs: 0,
              wipMt: 0,
              logsCount: childQcList.length,
              dwellDays: 0,
              agingSeverity: 'NORMAL',
            };
          }
          return {
            ...stageDef,
            isBundled: true,
            planMtr: Number(childInfo.planned_mtr || wo.ordered_qty),
            planPcs: 0,
            outMtr: 0,
            outPcs: 0,
            rejMtr: 0,
            rejPcs: 0,
            htcOkMtr: 0,
            htcOkPcs: 0,
            wipMtr: 0,
            wipPcs: 0,
            wipMt: 0,
            logsCount: 0,
            dwellDays: 0,
            agingSeverity: 'NORMAL',
          };
        }

        if (stageCode === 'ROLLING') {
          const divIn = getStageDivIn(effectiveMasterWoId, 'ROLLING');
          const divOut = getStageDivOut(effectiveMasterWoId, 'ROLLING');
          const divInPcs = mhAvgLen > 0 ? Math.round(divIn / mhAvgLen) : 0;
          const divOutPcs = mhAvgLen > 0 ? Math.round(divOut / mhAvgLen) : 0;
          const downstreamConsumedPcs = Math.max(
            hasHhtInRoute ? (hhtOutPcs + hhtRejPcs) : 0,
            hasPilgerInRoute ? (pilgerOutPcs + pilgerRejPcs) : 0,
            hasDrawInRoute ? (drawOutPcs + drawRejPcs) : 0,
            hasHtInRoute ? (htOutPcs + htRejPcs) : 0,
            downstreamMotherPcsFromBandSaw
          );

          // Rolling WIP is hot rolled production that has NOT yet been tested at HTC or consumed downstream
          const htcTestedPcs = Math.max(htcOutPcs + htcRejPcs, downstreamConsumedPcs);

          let wipPcs = 0;
          if (!isOrderCompleted && (rollingOutPcs > 0 || divInPcs > 0)) {
            wipPcs = Math.max(0, rollingOutPcs - rollingRejPcs + divInPcs - htcTestedPcs - divOutPcs);
          }
          const wipMtr = (!isOrderCompleted && mhAvgLen > 0) ? Number((wipPcs * mhAvgLen).toFixed(3)) : 0;
          const mhOd = plan?.mh_od || wo.size_od || 0;
          const mhWt = plan?.mh_wt || wo.size_wt || 0;
          const wipMt = !isOrderCompleted ? mtFromMtr(wipMtr, mhOd, mhWt) : 0;
          const { dwellDays, agingSeverity } = isOrderCompleted
            ? { dwellDays: 0, agingSeverity: 'NORMAL' as const }
            : getStageAging(wipMtr, masterRollLogs, []);

          const stageOutMtr = mhAvgLen > 0 ? Number((rollingOutPcs * mhAvgLen).toFixed(3)) : rollingOutMtr;
          const stageRejMtr = mhAvgLen > 0 ? Number((rollingRejPcs * mhAvgLen).toFixed(3)) : rollingRejMtr;
          const stageHtcOkMtr = mhAvgLen > 0 ? Number((htcOkPcs * mhAvgLen).toFixed(3)) : htcOkMtr;

          return {
            ...stageDef,
            isBundled: false,
            targetMtr: rollPlanMtr,
            targetPcs: rollPlanPcs,
            planMtr: rollPlanMtr,
            planPcs: rollPlanPcs,
            outMtr: queueWipInfo ? Number(queueWipInfo.gross_output_mtr || 0) : stageOutMtr,
            outPcs: queueWipInfo ? Math.round(Number(queueWipInfo.gross_output_pcs || 0)) : rollingOutPcs,
            rejMtr: queueWipInfo ? Number(queueWipInfo.rejection_mtr || 0) : stageRejMtr,
            rejPcs: queueWipInfo ? Math.round(Number(queueWipInfo.rejection_pcs || 0)) : rollingRejPcs,
            htcOkMtr: queueWipInfo ? Number(queueWipInfo.htc_ok_mtr || 0) : stageHtcOkMtr,
            htcOkPcs: queueWipInfo ? Math.round(Number(queueWipInfo.htc_ok_pcs || 0)) : htcOkPcs,
            wipMtr: queueWipInfo ? Number(queueWipInfo.available_mtr || 0) : wipMtr,
            wipPcs: queueWipInfo ? Math.round(Number(queueWipInfo.available_pcs || 0)) : wipPcs,
            wipMt: queueWipInfo ? Number(queueWipInfo.available_mt || 0) : wipMt,
            logsCount: masterRollLogs.length,
            dwellDays,
            agingSeverity,
            divertedInMtr: divIn,
            divertedOutMtr: divOut,
          };
        }

        if (stageCode === 'HTC') {
          const divIn = getStageDivIn(effectiveMasterWoId, 'HTC');
          const divOut = getStageDivOut(effectiveMasterWoId, 'HTC');
          const divInPcs = mhAvgLen > 0 ? Math.round(divIn / mhAvgLen) : 0;
          const divOutPcs = mhAvgLen > 0 ? Math.round(divOut / mhAvgLen) : 0;

          const downstreamConsumedPcs = Math.max(
            hasHhtInRoute ? (hhtOutPcs + hhtRejPcs) : 0,
            hasPilgerInRoute ? (pilgerOutPcs + pilgerRejPcs) : 0,
            hasDrawInRoute ? (drawOutPcs + drawRejPcs) : 0,
            hasHtInRoute ? (htOutPcs + htRejPcs) : 0,
            downstreamMotherPcsFromBandSaw
          );

          // HTC WIP is hot rolled pipes on cooling bed awaiting HTC test check
          const htcTestedPcs = Math.max(htcOutPcs + htcRejPcs, downstreamConsumedPcs);

          let wipPcs = 0;
          if (!isOrderCompleted && (rollingOutPcs > 0 || divInPcs > 0)) {
            wipPcs = Math.max(0, rollingOutPcs - rollingRejPcs + divInPcs - htcTestedPcs - divOutPcs);
          }
          const wipMtr = (!isOrderCompleted && mhAvgLen > 0) ? Number((wipPcs * mhAvgLen).toFixed(3)) : 0;
          const mhOd = plan?.mh_od || wo.size_od || 0;
          const mhWt = plan?.mh_wt || wo.size_wt || 0;
          const wipMt = !isOrderCompleted ? mtFromMtr(wipMtr, mhOd, mhWt) : 0;
          const { dwellDays, agingSeverity } = isOrderCompleted
            ? { dwellDays: 0, agingSeverity: 'NORMAL' as const }
            : getStageAging(
              wipMtr,
              masterHtcLogs.length > 0 ? masterHtcLogs : masterRollLogs,
              masterRollLogs
            );

          const stageOutMtr = mhAvgLen > 0 ? Number((htcOutPcs * mhAvgLen).toFixed(3)) : htcOutMtr;
          const stageRejMtr = mhAvgLen > 0 ? Number((htcRejPcs * mhAvgLen).toFixed(3)) : htcRejMtr;
          const stageHtcOkMtr = mhAvgLen > 0 ? Number((htcOkPcs * mhAvgLen).toFixed(3)) : htcOkMtr;

          return {
            ...stageDef,
            isBundled: false,
            isNotInRoute: false,
            planMtr: 0,
            planPcs: 0,
            outMtr: queueWipInfo ? Number(queueWipInfo.gross_output_mtr || queueWipInfo.htc_ok_mtr || 0) : stageOutMtr,
            outPcs: queueWipInfo ? Math.round(Number(queueWipInfo.gross_output_pcs || queueWipInfo.htc_ok_pcs || 0)) : htcOutPcs,
            rejMtr: queueWipInfo ? Number(queueWipInfo.rejection_mtr || 0) : stageRejMtr,
            rejPcs: queueWipInfo ? Math.round(Number(queueWipInfo.rejection_pcs || 0)) : htcRejPcs,
            htcOkMtr: queueWipInfo ? Number(queueWipInfo.htc_ok_mtr || 0) : stageHtcOkMtr,
            htcOkPcs: queueWipInfo ? Math.round(Number(queueWipInfo.htc_ok_pcs || 0)) : htcOkPcs,
            wipMtr: queueWipInfo ? Number(queueWipInfo.available_mtr || 0) : wipMtr,
            wipPcs: queueWipInfo ? Math.round(Number(queueWipInfo.available_pcs || 0)) : wipPcs,
            wipMt: queueWipInfo ? Number(queueWipInfo.available_mt || 0) : wipMt,
            logsCount: masterHtcLogs.length,
            dwellDays,
            agingSeverity,
            divertedInMtr: divIn,
            divertedOutMtr: divOut,
          };
        }

        if (stageCode === 'HOLLOW_HEAT_TREATMENT') {
          const divIn = getStageDivIn(effectiveMasterWoId, 'HOLLOW_HEAT_TREATMENT');
          const divOut = getStageDivOut(effectiveMasterWoId, 'HOLLOW_HEAT_TREATMENT');
          if (!hasHhtInRoute) {
            return {
              ...stageDef,
              isBundled: false,
              isNotInRoute: true,
              planMtr: 0,
              planPcs: 0,
              outMtr: 0,
              outPcs: 0,
              rejMtr: 0,
              rejPcs: 0,
              htcOkMtr: 0,
              htcOkPcs: 0,
              wipMtr: 0,
              wipPcs: 0,
              wipMt: 0,
              logsCount: 0,
              dwellDays: 0,
              agingSeverity: 'NORMAL',
              divertedInMtr: divIn,
              divertedOutMtr: divOut,
            };
          }

          const divInPcs = mhAvgLen > 0 ? Math.round(divIn / mhAvgLen) : 0;
          const divOutPcs = mhAvgLen > 0 ? Math.round(divOut / mhAvgLen) : 0;
          const consumedPcs = Math.max(
            hasPilgerInRoute ? (pilgerOutPcs + pilgerRejPcs) : 0,
            hasDrawInRoute ? (drawOutPcs + drawRejPcs) : 0,
            hasHtInRoute ? (htOutPcs + htRejPcs) : 0,
            downstreamMotherPcsFromBandSaw
          );

          let wipPcs = 0;
          if (!isOrderCompleted && (htcOkPcs > 0 || divInPcs > 0)) {
            // Rule 1: Hollow Heat Treatment Active WIP = Preceding Stage (Rolling HTC) OK - Hollow HT Output
            wipPcs = Math.max(0, htcOkPcs + divInPcs - (hhtOutPcs + hhtRejPcs) - divOutPcs);
          }
          const wipMtr = (!isOrderCompleted && mhAvgLen > 0) ? Number((wipPcs * mhAvgLen).toFixed(3)) : 0;
          let parsedPlanStatus: any = {};
          try {
            parsedPlanStatus = typeof plan?.status === 'string' ? JSON.parse(plan.status) : plan?.status || {};
          } catch { }
          const mhOd = Number(plan?.mh_od || parsedPlanStatus?.mh_od || parsedPlanStatus?.cust_od || parsedPlanStatus?.sm?.cust_od || parsedPlanStatus?.sizing_mill?.cust_od || wo.size_od || 0);
          const mhWt = Number(plan?.mh_wt || parsedPlanStatus?.mh_wt || parsedPlanStatus?.cust_wt || parsedPlanStatus?.sm?.rolling_wt || parsedPlanStatus?.sm?.cust_wt || parsedPlanStatus?.sizing_mill?.rolling_wt || wo.size_wt || 0);
          const wipMt = !isOrderCompleted ? mtFromMtr(wipMtr, mhOd, mhWt) : 0;
          const { dwellDays, agingSeverity } = isOrderCompleted
            ? { dwellDays: 0, agingSeverity: 'NORMAL' as const }
            : getStageAging(
              wipMtr,
              masterHhtLogs,
              masterHtcLogs.length > 0 ? masterHtcLogs : masterRollLogs
            );

          const stageOutMtr = mhAvgLen > 0 ? Number((hhtOutPcs * mhAvgLen).toFixed(3)) : hhtOutMtr;
          const stageRejMtr = mhAvgLen > 0 ? Number((hhtRejPcs * mhAvgLen).toFixed(3)) : hhtRejMtr;
          const stageHhtOkMtr = mhAvgLen > 0 ? Number((hhtOkPcs * mhAvgLen).toFixed(3)) : hhtOkMtr;

          return {
            ...stageDef,
            isBundled: false,
            isNotInRoute: false,
            planMtr: 0,
            planPcs: 0,
            outMtr: queueWipInfo ? Number(queueWipInfo.gross_output_mtr || 0) : stageOutMtr,
            outPcs: queueWipInfo ? Math.round(Number(queueWipInfo.gross_output_pcs || 0)) : hhtOutPcs,
            rejMtr: queueWipInfo ? Number(queueWipInfo.rejection_mtr || 0) : stageRejMtr,
            rejPcs: queueWipInfo ? Math.round(Number(queueWipInfo.rejection_pcs || 0)) : hhtRejPcs,
            htcOkMtr: queueWipInfo ? Number(queueWipInfo.htc_ok_mtr || 0) : stageHhtOkMtr,
            htcOkPcs: queueWipInfo ? Math.round(Number(queueWipInfo.htc_ok_pcs || 0)) : hhtOkPcs,
            wipMtr: queueWipInfo ? Number(queueWipInfo.available_mtr || 0) : wipMtr,
            wipPcs: queueWipInfo ? Math.round(Number(queueWipInfo.available_pcs || 0)) : wipPcs,
            wipMt: queueWipInfo ? Number(queueWipInfo.available_mt || 0) : wipMt,
            logsCount: masterHhtLogs.length,
            dwellDays,
            agingSeverity,
            divertedInMtr: divIn,
            divertedOutMtr: divOut,
          };
        }

        if (stageCode === 'DRAW') {
          const divIn = getStageDivIn(effectiveMasterWoId, 'DRAW');
          const divOut = getStageDivOut(effectiveMasterWoId, 'DRAW');
          if (!hasDrawInRoute) {
            return {
              ...stageDef,
              isBundled: false,
              isNotInRoute: true,
              planMtr: 0,
              planPcs: 0,
              outMtr: 0,
              outPcs: 0,
              rejMtr: 0,
              rejPcs: 0,
              htcOkMtr: 0,
              htcOkPcs: 0,
              wipMtr: 0,
              wipPcs: 0,
              wipMt: 0,
              logsCount: 0,
              dwellDays: 0,
              agingSeverity: 'NORMAL',
              divertedInMtr: divIn,
              divertedOutMtr: divOut,
            };
          }

          let parsedPlanStatus: any = {};
          try {
            parsedPlanStatus = typeof plan?.status === 'string' ? JSON.parse(plan.status) : plan?.status || {};
          } catch { }
          const isIpCutting = Boolean(plan?.is_ip_cutting || parsedPlanStatus?.is_ip_cutting);
          const ipLogs = masterLogs.filter((l) => l.stage_code === 'IP_CUTTING');
          const ipCutOutPcs = ipLogs.reduce((sum, l) => sum + getLogPcs(l), 0);

          const incomingPcs = isIpCutting && ipCutOutPcs > 0
            ? ipCutOutPcs
            : (hasHhtInRoute ? Math.max(0, hhtOutPcs - hhtRejPcs) : htcOkPcs);
          const effDrawLen = mhAvgLen > 0 ? mhAvgLen : avgLen;
          const divInPcs = getStageDivInPcs(effectiveMasterWoId, 'DRAW', effDrawLen);
          const divOutPcs = getStageDivOutPcs(effectiveMasterWoId, 'DRAW', effDrawLen);
          const consumedPcs = drawOutPcs + drawRejPcs;

          let wipPcs = 0;
          if (!isOrderCompleted && (incomingPcs > 0 || divInPcs > 0)) {
            // Rule 1: Draw Bench Active WIP = Preceding Stage (Hollow HT or HTC) OK - Draw Bench Output
            wipPcs = Math.max(0, incomingPcs + divInPcs - consumedPcs - divOutPcs);
          }
          const wipMtr = (!isOrderCompleted && effDrawLen > 0) ? Number((wipPcs * effDrawLen).toFixed(3)) : 0;
          const drawMhOd = Number(plan?.mh_od || parsedPlanStatus?.mh_od || parsedPlanStatus?.cust_od || parsedPlanStatus?.sm?.cust_od || parsedPlanStatus?.sizing_mill?.cust_od || wo.size_od || 0);
          const drawMhWt = Number(plan?.mh_wt || parsedPlanStatus?.mh_wt || parsedPlanStatus?.cust_wt || parsedPlanStatus?.sm?.rolling_wt || parsedPlanStatus?.sm?.cust_wt || parsedPlanStatus?.sizing_mill?.rolling_wt || wo.size_wt || 0);
          const wipMt = !isOrderCompleted ? mtFromMtr(wipMtr, drawMhOd, drawMhWt) : 0;
          const { dwellDays, agingSeverity } = isOrderCompleted
            ? { dwellDays: 0, agingSeverity: 'NORMAL' as const }
            : getStageAging(
              wipMtr,
              masterDrawLogs,
              hasHhtInRoute ? (masterHhtLogs.length > 0 ? masterHhtLogs : masterHtcLogs) : (masterHtcLogs.length > 0 ? masterHtcLogs : masterRollLogs)
            );

          const stageOutMtr = avgLen > 0 ? Number((drawOutPcs * avgLen).toFixed(3)) : drawOutMtr;
          const stageRejMtr = avgLen > 0 ? Number((drawRejPcs * avgLen).toFixed(3)) : drawRejMtr;

          return {
            ...stageDef,
            isBundled: false,
            isNotInRoute: false,
            planMtr: 0,
            planPcs: 0,
            outMtr: queueWipInfo ? Number(queueWipInfo.gross_output_mtr || 0) : stageOutMtr,
            outPcs: queueWipInfo ? Math.round(Number(queueWipInfo.gross_output_pcs || 0)) : drawOutPcs,
            rejMtr: queueWipInfo ? Number(queueWipInfo.rejection_mtr || 0) : stageRejMtr,
            rejPcs: queueWipInfo ? Math.round(Number(queueWipInfo.rejection_pcs || 0)) : drawRejPcs,
            htcOkMtr: 0,
            htcOkPcs: 0,
            wipMtr: queueWipInfo ? Number(queueWipInfo.available_mtr || 0) : wipMtr,
            wipPcs: queueWipInfo ? Math.round(Number(queueWipInfo.available_pcs || 0)) : wipPcs,
            wipMt: queueWipInfo ? Number(queueWipInfo.available_mt || 0) : wipMt,
            logsCount: masterDrawLogs.length,
            dwellDays,
            agingSeverity,
            divertedInMtr: divIn,
            divertedOutMtr: divOut,
          };
        }

        if (stageCode === 'PILGER') {
          const divIn = getStageDivIn(effectiveMasterWoId, 'PILGER');
          const divOut = getStageDivOut(effectiveMasterWoId, 'PILGER');
          if (!hasPilgerInRoute) {
            return {
              ...stageDef,
              isBundled: false,
              isNotInRoute: true,
              planMtr: 0,
              planPcs: 0,
              outMtr: 0,
              outPcs: 0,
              rejMtr: 0,
              rejPcs: 0,
              htcOkMtr: 0,
              htcOkPcs: 0,
              wipMtr: 0,
              wipPcs: 0,
              wipMt: 0,
              logsCount: 0,
              dwellDays: 0,
              agingSeverity: 'NORMAL',
              divertedInMtr: divIn,
              divertedOutMtr: divOut,
            };
          }

          const incomingPcs = htcOkPcs;
          const effPilgerLen = mhAvgLen > 0 ? mhAvgLen : avgLen;
          const divInPcs = getStageDivInPcs(effectiveMasterWoId, 'PILGER', effPilgerLen);
          const divOutPcs = getStageDivOutPcs(effectiveMasterWoId, 'PILGER', effPilgerLen);
          const consumedPcs = pilgerOutPcs + pilgerRejPcs;

          let wipPcs = 0;
          if (!isOrderCompleted && (incomingPcs > 0 || divInPcs > 0)) {
            // Rule 1: Pilger Mill Active WIP = Preceding Stage (Rolling HTC) OK - Pilger Output
            wipPcs = Math.max(0, incomingPcs + divInPcs - consumedPcs - divOutPcs);
          }
          const wipMtr = (!isOrderCompleted && effPilgerLen > 0) ? Number((wipPcs * effPilgerLen).toFixed(3)) : 0;
          let parsedPlanStatus: any = {};
          try {
            parsedPlanStatus = typeof plan?.status === 'string' ? JSON.parse(plan.status) : plan?.status || {};
          } catch { }
          const pilgerMhOd = Number(plan?.mh_od || parsedPlanStatus?.mh_od || parsedPlanStatus?.cust_od || parsedPlanStatus?.sm?.cust_od || parsedPlanStatus?.sizing_mill?.cust_od || wo.size_od || 0);
          const pilgerMhWt = Number(plan?.mh_wt || parsedPlanStatus?.mh_wt || parsedPlanStatus?.cust_wt || parsedPlanStatus?.sm?.rolling_wt || parsedPlanStatus?.sm?.cust_wt || parsedPlanStatus?.sizing_mill?.rolling_wt || wo.size_wt || 0);
          const wipMt = !isOrderCompleted ? mtFromMtr(wipMtr, pilgerMhOd, pilgerMhWt) : 0;
          const { dwellDays, agingSeverity } = isOrderCompleted
            ? { dwellDays: 0, agingSeverity: 'NORMAL' as const }
            : getStageAging(wipMtr, masterPilgerLogs, masterRollLogs);

          const stageOutMtr = avgLen > 0 ? Number((pilgerOutPcs * avgLen).toFixed(3)) : pilgerOutMtr;
          const stageRejMtr = avgLen > 0 ? Number((pilgerRejPcs * avgLen).toFixed(3)) : pilgerRejMtr;

          return {
            ...stageDef,
            isBundled: false,
            isNotInRoute: false,
            planMtr: 0,
            planPcs: 0,
            outMtr: queueWipInfo ? Number(queueWipInfo.gross_output_mtr || 0) : stageOutMtr,
            outPcs: queueWipInfo ? Math.round(Number(queueWipInfo.gross_output_pcs || 0)) : pilgerOutPcs,
            rejMtr: queueWipInfo ? Number(queueWipInfo.rejection_mtr || 0) : stageRejMtr,
            rejPcs: queueWipInfo ? Math.round(Number(queueWipInfo.rejection_pcs || 0)) : pilgerRejPcs,
            htcOkMtr: 0,
            htcOkPcs: 0,
            wipMtr: queueWipInfo ? Number(queueWipInfo.available_mtr || 0) : wipMtr,
            wipPcs: queueWipInfo ? Math.round(Number(queueWipInfo.available_pcs || 0)) : wipPcs,
            wipMt: queueWipInfo ? Number(queueWipInfo.available_mt || 0) : wipMt,
            logsCount: masterPilgerLogs.length,
            dwellDays,
            agingSeverity,
            divertedInMtr: divIn,
            divertedOutMtr: divOut,
          };
        }

        if (stageCode === 'HEAT_TREATMENT') {
          const divIn = getStageDivIn(effectiveMasterWoId, 'HEAT_TREATMENT');
          const divOut = getStageDivOut(effectiveMasterWoId, 'HEAT_TREATMENT');
          if (!hasHtInRoute) {
            return {
              ...stageDef,
              isBundled: false,
              isNotInRoute: true,
              planMtr: 0,
              planPcs: 0,
              outMtr: 0,
              outPcs: 0,
              rejMtr: 0,
              rejPcs: 0,
              htcOkMtr: 0,
              htcOkPcs: 0,
              wipMtr: 0,
              wipPcs: 0,
              wipMt: 0,
              logsCount: 0,
              dwellDays: 0,
              agingSeverity: 'NORMAL',
              divertedInMtr: divIn,
              divertedOutMtr: divOut,
            };
          }

          const incomingNetPcs = hasPilgerInRoute
            ? Math.max(0, pilgerOutPcs - pilgerRejPcs)
            : Math.max(0, drawOutPcs - drawRejPcs);
          const divInPcs = getStageDivInPcs(effectiveMasterWoId, 'HEAT_TREATMENT', avgLen);
          const divOutPcs = getStageDivOutPcs(effectiveMasterWoId, 'HEAT_TREATMENT', avgLen);
          const consumedPcs = htOutPcs + htRejPcs;

          let wipPcs = 0;
          if (!isOrderCompleted && (incomingNetPcs > 0 || divInPcs > 0)) {
            // Rule 1: Heat Treatment Active WIP = Preceding Stage (Draw or Pilger) OK - HT Output
            wipPcs = Math.max(0, incomingNetPcs + divInPcs - consumedPcs - divOutPcs);
          }
          const wipMtr = (!isOrderCompleted && avgLen > 0) ? Number((wipPcs * avgLen).toFixed(3)) : 0;
          const wipMt = !isOrderCompleted ? mtFromMtr(wipMtr, Number(wo.size_od || 0), Number(wo.size_wt || 0)) : 0;
          const { dwellDays, agingSeverity } = isOrderCompleted
            ? { dwellDays: 0, agingSeverity: 'NORMAL' as const }
            : getStageAging(
              wipMtr,
              masterHtLogs,
              hasPilgerInRoute ? masterPilgerLogs : masterDrawLogs
            );

          const stageOutMtr = avgLen > 0 ? Number((htOutPcs * avgLen).toFixed(3)) : htOutMtr;
          const stageRejMtr = avgLen > 0 ? Number((htRejPcs * avgLen).toFixed(3)) : htRejMtr;

          return {
            ...stageDef,
            isBundled: false,
            isNotInRoute: false,
            planMtr: 0,
            planPcs: 0,
            outMtr: queueWipInfo ? Number(queueWipInfo.gross_output_mtr || 0) : stageOutMtr,
            outPcs: queueWipInfo ? Math.round(Number(queueWipInfo.gross_output_pcs || 0)) : htOutPcs,
            rejMtr: queueWipInfo ? Number(queueWipInfo.rejection_mtr || 0) : stageRejMtr,
            rejPcs: queueWipInfo ? Math.round(Number(queueWipInfo.rejection_pcs || 0)) : htRejPcs,
            htcOkMtr: 0,
            htcOkPcs: 0,
            wipMtr: queueWipInfo ? Number(queueWipInfo.available_mtr || 0) : wipMtr,
            wipPcs: queueWipInfo ? Math.round(Number(queueWipInfo.available_pcs || 0)) : wipPcs,
            wipMt: queueWipInfo ? Number(queueWipInfo.available_mt || 0) : wipMt,
            logsCount: masterHtLogs.length,
            dwellDays,
            agingSeverity,
            divertedInMtr: divIn,
            divertedOutMtr: divOut,
          };
        }

        if (stageCode === 'BAND_SAW') {
          const divIn = getStageDivIn(effectiveMasterWoId, 'BAND_SAW');
          const divOut = getStageDivOut(effectiveMasterWoId, 'BAND_SAW');
          const divInPcs = getStageDivInPcs(effectiveMasterWoId, 'BAND_SAW', avgLen);
          const divOutPcs = getStageDivOutPcs(effectiveMasterWoId, 'BAND_SAW', avgLen);

          // Band Saw incoming mother pipes from preceding stage:
          // - HFS: HTC OK
          // - ALLOY_HFS: Hollow HT OK
          // - CDS / ALLOY_CDS: Heat Treatment OK (or Draw OK if no HT)
          // - SS_STEEL: Heat Treatment OK (or Pilger OK if no HT)
          const incomingMotherPcs = hasHtInRoute
            ? Math.max(0, htOutPcs - htRejPcs)
            : (hasDrawInRoute
              ? Math.max(0, drawOutPcs - drawRejPcs)
              : (hasHhtInRoute
                ? Math.max(0, hhtOutPcs - hhtRejPcs)
                : htcOkPcs));

          // Consumed mother pipes: mother pipes cut at Band Saw
          const consumedMotherPcs = downstreamMotherPcsFromBandSaw;

          let wipPcs = 0;
          if (!isOrderCompleted && (incomingMotherPcs > 0 || divInPcs > 0)) {
            wipPcs = Math.max(0, incomingMotherPcs + divInPcs - consumedMotherPcs - divOutPcs);
          }
          const wipMtr = (!isOrderCompleted && mhAvgLen > 0)
            ? Number((wipPcs * mhAvgLen).toFixed(3))
            : ((!isOrderCompleted && avgLen > 0) ? Number((wipPcs * avgLen).toFixed(3)) : 0);
          const mhOd = plan?.mh_od || wo.size_od || 0;
          const mhWt = plan?.mh_wt || wo.size_wt || 0;
          const wipMt = !isOrderCompleted ? mtFromMtr(wipMtr, mhOd, mhWt) : 0;

          const { dwellDays, agingSeverity } = isOrderCompleted
            ? { dwellDays: 0, agingSeverity: 'NORMAL' as const }
            : getStageAging(
              wipMtr,
              masterBandSawLogs,
              masterHtLogs.length > 0 ? masterHtLogs : (masterDrawLogs.length > 0 ? masterDrawLogs : (masterHhtLogs.length > 0 ? masterHhtLogs : (masterHtcLogs.length > 0 ? masterHtcLogs : masterRollLogs)))
            );

          const stageOutMtr = avgLen > 0 ? Number((bandSawOutPcs * avgLen).toFixed(3)) : bandSawOutMtr;
          const stageRejMtr = avgLen > 0 ? Number((bandSawRejPcs * avgLen).toFixed(3)) : bandSawRejMtr;

          return {
            ...stageDef,
            isBundled: false,
            planMtr: 0,
            planPcs: 0,
            outMtr: queueWipInfo ? Number(queueWipInfo.gross_output_mtr || 0) : stageOutMtr,
            outPcs: queueWipInfo ? Math.round(Number(queueWipInfo.gross_output_pcs || 0)) : bandSawOutPcs,
            rejMtr: queueWipInfo ? Number(queueWipInfo.rejection_mtr || 0) : stageRejMtr,
            rejPcs: queueWipInfo ? Math.round(Number(queueWipInfo.rejection_pcs || 0)) : bandSawRejPcs,
            htcOkMtr: 0,
            htcOkPcs: 0,
            wipMtr: queueWipInfo ? Number(queueWipInfo.available_mtr || 0) : wipMtr,
            wipPcs: queueWipInfo ? Math.round(Number(queueWipInfo.available_pcs || 0)) : wipPcs,
            wipMt: queueWipInfo ? Number(queueWipInfo.available_mt || 0) : wipMt,
            logsCount: masterBandSawLogs.length,
            dwellDays,
            agingSeverity,
            divertedInMtr: divIn,
            divertedOutMtr: divOut,
          };
        }

        if (stageCode === 'VDI') {
          const divIn = getStageDivIn(effectiveMasterWoId, 'VDI');
          const divOut = getStageDivOut(effectiveMasterWoId, 'VDI');
          const incomingPcs = bandSawOutPcs > 0 ? Math.max(0, bandSawOutPcs - bandSawRejPcs) : 0;
          let divInPcs = getStageDivInPcs(effectiveMasterWoId, 'VDI', avgLen);
          const divOutPcs = getStageDivOutPcs(effectiveMasterWoId, 'VDI', avgLen);

          const qcInspectedPcs = relevantVdiQcList.reduce(
            (sum: number, q: any) => sum + Number(q.inspected_pcs || (Number(q.vdi_ok_pcs || 0) + Number(q.vdi_salvage_pcs || 0) + Number(q.vdi_rejection_pcs || 0))),
            0
          );
          const consumedPcs = Math.max(qcInspectedPcs, vdiOutPcs + vdiRejPcs);

          // If no upstream Band Saw cuts and material arrived via VDI diversion, bound divInPcs by inspected lot if downstream finishing has commenced
          if (bandSawOutPcs === 0 && divIn > 0 && qcInspectedPcs > 0 && (finOutPcs > 0 || qcInspectedPcs >= divInPcs * 0.9)) {
            divInPcs = Math.min(divInPcs, qcInspectedPcs);
          }

          let uninspectedPcs = 0;
          if (!isOrderCompleted && (incomingPcs > 0 || divInPcs > 0)) {
            uninspectedPcs = Math.max(0, incomingPcs + divInPcs - consumedPcs - divOutPcs);
          }
          const uninspectedMtr = avgLen > 0 ? Number((uninspectedPcs * avgLen).toFixed(3)) : 0;

          // Active VDI Salvage (pipes awaiting disposition: hollow bank, diversion, or commercial declaration)
          const totalSalvagePcs = relevantVdiQcList.reduce((sum: number, q: any) => sum + Number(q.vdi_salvage_pcs || 0), 0);
          const totalSalvageMtr = relevantVdiQcList.reduce((sum: number, q: any) => sum + Number(q.vdi_salvage_mtr || 0), 0);

          // Only approved (or legacy untracked) salvage diversions reduce active salvage
          const salvageDivOutMatching = diversionPlans.filter(
            (d: any) => isDivApproved(d) &&
              (d.source_wo_id === wo.id || d.source_wo_id === effectiveMasterWoId) &&
              isSalvageDiversion(d)
          );
          const salvageDivOutPcs = salvageDivOutMatching.reduce((sum: number, d: any) => {
            const pcsMatch = typeof d.reason === 'string' ? d.reason.match(/\[PCS:\s*([0-9]+)\]/i) : null;
            return sum + (pcsMatch ? Number(pcsMatch[1]) : (avgLen > 0 ? Math.round(Number(d.diverted_qty || 0) / avgLen) : 0));
          }, 0);
          const salvageDivOutMtr = salvageDivOutMatching.reduce((sum: number, d: any) => sum + Number(d.diverted_qty || 0), 0);

          // Approved rejection / second declarations from VDI
          const vdiRejDeclMatching = rejectionDeclarations.filter(
            (rd: any) => (rd.work_order_id === wo.id || rd.work_order_id === effectiveMasterWoId) &&
              (rd.work_center === 'VDI' || rd.work_center === 'VDI_SALVAGE')
          );
          const vdiRejDeclPcs = vdiRejDeclMatching.reduce(
            (sum: number, rd: any) => sum + Number(rd.ppc_approved_pcs ?? rd.qc_verified_pcs ?? rd.rejected_pcs ?? 0),
            0
          );
          const vdiRejDeclMtr = vdiRejDeclMatching.reduce(
            (sum: number, rd: any) => sum + Number(rd.ppc_approved_mtr ?? rd.qc_verified_mtr ?? rd.rejected_mtr ?? 0),
            0
          );

          const activeSalvagePcs = Math.max(0, totalSalvagePcs - salvageDivOutPcs - vdiRejDeclPcs);
          const activeSalvageMtr = Math.max(0, Number((totalSalvageMtr - salvageDivOutMtr - vdiRejDeclMtr).toFixed(3)));

          const wipPcs = uninspectedPcs + activeSalvagePcs;
          const wipMtr = (!isOrderCompleted && avgLen > 0) ? Number(((uninspectedPcs * avgLen) + activeSalvageMtr).toFixed(3)) : activeSalvageMtr;
          const wipMt = mtFromMtr(wipMtr, Number(wo.size_od || 0), Number(wo.size_wt || 0));

          const { dwellDays, agingSeverity } = (isOrderCompleted && wipPcs <= 0)
            ? { dwellDays: 0, agingSeverity: 'NORMAL' as const }
            : getStageAging(
              wipMtr,
              masterVdiLogs,
              masterBandSawLogs.length > 0 ? masterBandSawLogs : masterHtLogs
            );

          const stageOutMtr = avgLen > 0 ? Number((vdiOutPcs * avgLen).toFixed(3)) : vdiOutMtr;
          const stageRejMtr = avgLen > 0 ? Number((vdiRejPcs * avgLen).toFixed(3)) : vdiRejMtr;

          const canonUninspectedPcs = queueWipInfo ? Math.round(Number(queueWipInfo.available_pcs || 0)) : uninspectedPcs;
          const canonUninspectedMtr = queueWipInfo ? Number(queueWipInfo.available_mtr || 0) : uninspectedMtr;
          const canonSalvagePcs = salvageQueueRow ? Math.round(Number(salvageQueueRow.ready_pcs || 0)) : activeSalvagePcs;
          const canonSalvageMtr = salvageQueueRow ? Number(salvageQueueRow.ready_mtr || 0) : activeSalvageMtr;

          const canonWipPcs = canonUninspectedPcs + canonSalvagePcs;
          const canonWipMtr = Number((canonUninspectedMtr + canonSalvageMtr).toFixed(3));
          const canonWipMt = queueWipInfo
            ? Number((Number(queueWipInfo.available_mt || 0) + Number(salvageQueueRow?.ready_mt || 0)).toFixed(3))
            : wipMt;

          const canonOutMtr = queueWipInfo && Number(queueWipInfo.net_output_mtr || 0) > 0 ? Number(queueWipInfo.net_output_mtr) : stageOutMtr;
          const canonOutPcs = queueWipInfo && Number(queueWipInfo.net_output_pcs || 0) > 0 ? Math.round(Number(queueWipInfo.net_output_pcs)) : vdiOutPcs;

          return {
            ...stageDef,
            isBundled: false,
            planMtr: 0,
            planPcs: 0,
            outMtr: canonOutMtr,
            outPcs: canonOutPcs,
            rejMtr: queueWipInfo ? Number(queueWipInfo.rejection_mtr || 0) : stageRejMtr,
            rejPcs: queueWipInfo ? Math.round(Number(queueWipInfo.rejection_pcs || 0)) : vdiRejPcs,
            salvagePcs: canonSalvagePcs,
            salvageMtr: canonSalvageMtr,
            uninspectedPcs: canonUninspectedPcs,
            uninspectedMtr: canonUninspectedMtr,
            htcOkMtr: 0,
            htcOkPcs: 0,
            wipMtr: canonWipMtr,
            wipPcs: canonWipPcs,
            wipMt: canonWipMt,
            logsCount: masterVdiLogs.length + relevantVdiQcList.length,
            dwellDays,
            agingSeverity,
            divertedInMtr: divIn,
            divertedOutMtr: divOut,
          };
        }

        // FINISHING stage:
        // Target is the actual Customer Total Ordered Quantity for this work order!
        const isUomPcs = String(wo.uom || '').toUpperCase() === 'PCS';
        const totalOrderPcs = isUomPcs
          ? Number(wo.ordered_qty || wo.ordered_qty_pcs || 0)
          : Number(wo.ordered_qty_pcs || 0) > 0
            ? Number(wo.ordered_qty_pcs)
            : avgLen > 0
              ? Math.round(Number(wo.ordered_qty || wo.ordered_qty_mtr || 0) / avgLen)
              : Math.round(Number(wo.ordered_qty || 0));

        const totalOrderMtr = !isUomPcs
          ? Number(wo.ordered_qty || wo.ordered_qty_mtr || 0)
          : Number(wo.ordered_qty_mtr || 0) > 0
            ? Number(wo.ordered_qty_mtr)
            : avgLen > 0
              ? Number((totalOrderPcs * avgLen).toFixed(2))
              : totalOrderPcs;

        // Target in Finishing is strictly Total Order Qty in the work order's UOM
        const targetPcs = totalOrderPcs;
        const targetMtr = totalOrderMtr;

        const precedingOutPcs = vdiOutPcs > 0
          ? Math.max(0, vdiOutPcs - vdiRejPcs)
          : (bandSawOutPcs > 0
            ? Math.max(0, bandSawOutPcs - bandSawRejPcs)
            : (htOutPcs > 0 ? Math.max(0, htOutPcs - htRejPcs) : Math.max(0, drawOutPcs - drawRejPcs)));

        const thisWoQcList = qcInspections.filter((q: any) => q.work_order_id === wo.id);
        const qcOkPcs = thisWoQcList.reduce((sum: number, q: any) => sum + Number(q.vdi_ok_pcs || 0), 0);
        const qcPassedPcs = qcOkPcs;

        const divIn = getStageDivIn(wo.id, 'FINISHING');
        const divOut = getStageDivOut(wo.id, 'FINISHING');
        const vdiDivOut = getStageDivOut(wo.id, 'VDI');
        const totalDivOut = divOut + vdiDivOut;
        const divInPcs = getStageDivInPcs(wo.id, 'FINISHING', avgLen);
        const divOutPcs = getStageDivOutPcs(wo.id, 'FINISHING', avgLen) + getStageDivOutPcs(wo.id, 'VDI', avgLen);

        let wipPcs = 0;
        const consumedPcs = finOutPcs + finRejPcs;
        if (!isOrderCompleted) {
          if (thisWoQcList.length > 0) {
            wipPcs = Math.max(0, Math.min(targetPcs, qcPassedPcs) + divInPcs - consumedPcs - divOutPcs);
          } else if (divInPcs > 0) {
            wipPcs = Math.max(0, divInPcs - consumedPcs - divOutPcs);
          }
        }
        const wipMtr = (!isOrderCompleted && avgLen > 0) ? Number((wipPcs * avgLen).toFixed(3)) : 0;
        const wipMt = !isOrderCompleted ? mtFromMtr(wipMtr, Number(wo.size_od || 0), Number(wo.size_wt || 0)) : 0;
        const { dwellDays, agingSeverity } = isOrderCompleted
          ? { dwellDays: 0, agingSeverity: 'NORMAL' as const }
          : getStageAging(wipMtr, finLogs, masterHtLogs.length > 0 ? masterHtLogs : masterDrawLogs);

        const stageFinOutMtr = finOutMtr > 0 ? finOutMtr : (avgLen > 0 ? Number((finOutPcs * avgLen).toFixed(3)) : 0);
        const stageFinRejMtr = finRejMtr > 0 ? finRejMtr : (avgLen > 0 ? Number((finRejPcs * avgLen).toFixed(3)) : 0);

        const finQueueRow = childInfo
          ? woQueueRows.find((qr: any) => qr.stage_code === 'FINISHING')
          : relevantQueueRows.find((qr: any) => qr.stage_code === 'FINISHING');
        const canonFinWipPcs = finQueueRow
          ? Math.round(Number(finQueueRow.ready_pcs || 0))
          : (queueWipInfo ? Math.round(Number(queueWipInfo.available_pcs || 0)) : wipPcs);
        const canonFinWipMtr = finQueueRow
          ? Number(finQueueRow.ready_mtr || 0)
          : (queueWipInfo ? Number(queueWipInfo.available_mtr || 0) : wipMtr);
        const canonFinWipMt = finQueueRow
          ? Number(finQueueRow.ready_mt || 0)
          : (queueWipInfo ? Number(queueWipInfo.available_mt || 0) : wipMt);

        const canonFinOutPcs = queueWipInfo && Number(queueWipInfo.gross_output_pcs || 0) > 0 ? Math.round(Number(queueWipInfo.gross_output_pcs)) : finOutPcs;
        const canonFinOutMtr = queueWipInfo && Number(queueWipInfo.gross_output_mtr || 0) > 0 ? Number(queueWipInfo.gross_output_mtr) : stageFinOutMtr;

        return {
          ...stageDef,
          isBundled: false,
          targetMtr,
          targetPcs,
          planMtr: targetMtr,
          planPcs: targetPcs,
          outMtr: canonFinOutMtr,
          outPcs: canonFinOutPcs,
          rejMtr: queueWipInfo ? Number(queueWipInfo.rejection_mtr || 0) : stageFinRejMtr,
          rejPcs: queueWipInfo ? Math.round(Number(queueWipInfo.rejection_pcs || 0)) : finRejPcs,
          htcOkMtr: 0,
          htcOkPcs: 0,
          wipMtr: canonFinWipMtr,
          wipPcs: canonFinWipPcs,
          wipMt: canonFinWipMt,
          logsCount: finLogs.length,
          dwellDays,
          agingSeverity,
          divertedInMtr: divIn,
          divertedOutMtr: divOut,
        };
      });

      // Overall Progress & Yield
      const totalOutMtr = stagesData.reduce((sum, s) => sum + s.outMtr, 0);
      const totalOutPcs = stagesData.reduce((sum, s) => sum + s.outPcs, 0);
      const totalRejMtr = stagesData.reduce((sum, s) => sum + s.rejMtr, 0);
      const totalRejPcs = stagesData.reduce((sum, s) => sum + s.rejPcs, 0);
      const finishingOutMtr = stagesData.find((s) => s.code === 'FINISHING')?.outMtr || 0;
      const finishingOutPcs = stagesData.find((s) => s.code === 'FINISHING')?.outPcs || 0;
      const targetVolumeMtr = stagesData.find((s) => s.code === 'FINISHING')?.targetMtr || wo.ordered_qty;
      const targetVolumePcs = stagesData.find((s) => s.code === 'FINISHING')?.targetPcs || (avgLen > 0 ? Math.round(wo.ordered_qty / avgLen) : 0);

      const isOrderUomPcs = String(wo.uom || '').toUpperCase() === 'PCS';
      const completionPct = isOrderUomPcs
        ? (targetVolumePcs > 0 ? Math.min(100, Math.round((finishingOutPcs / targetVolumePcs) * 100)) : 0)
        : (targetVolumeMtr > 0 ? Math.min(100, Math.round((finishingOutMtr / targetVolumeMtr) * 100)) : 0);
      const processYieldPct =
        finishingOutMtr + totalRejMtr > 0
          ? Math.round((finishingOutMtr / (finishingOutMtr + totalRejMtr)) * 100)
          : 100;

      const woQcList = qcInspections.filter(
        (q: any) => q.work_order_id === wo.id || (isMaster && campaignWoIdSet.has(q.work_order_id))
      );

      return {
        wo,
        avgLen,
        isMaster,
        masterInfo,
        childInfo,
        plan,
        stagesData,
        finishingOutMtr,
        finishingOutPcs,
        totalRejMtr,
        totalRejPcs,
        targetVolumeMtr,
        targetVolumePcs,
        completionPct,
        processYieldPct,
        logs: woLogs,
        qcList: woQcList,
      };
    },
    [campaignMeta, rollingPlans, productionLogs, processRoutes, stageWip, qcInspections, diversionPlans, rejectionDeclarations, workOrders, canonicalQueueRows]
  );

  // Toggle single work order details
  const toggleWo = (id: string) => {
    setExpandedWos((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  // Toggle child work orders breakdown for a master work order
  const toggleMasterChildren = (id: string) => {
    setExpandedMasterChildren((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  // Toggle all
  const toggleAll = () => {
    const anyExpanded = filteredWorkOrders.some((w) => expandedWos[w.id]);
    const nextState: Record<string, boolean> = {};
    filteredWorkOrders.forEach((w) => {
      nextState[w.id] = !anyExpanded;
    });
    setExpandedWos(nextState);
  };

  // Reset Filters
  const resetFilters = () => {
    setFilterWo('');
    setFilterCustomer('');
    setFromOd('');
    setToOd('');
    setFromDate('');
    setToDate('');
    setFilterStatus('');
  };

  // KPI calculations across filtered rolled work orders
  const kpis = useMemo(() => {
    let totalOrderedMtr = 0;
    let totalTargetPcs = 0;
    let totalRollingOutMtr = 0;
    let totalRollingOutPcs = 0;
    let totalPendingRollingMtr = 0;
    let totalPendingRollingPcs = 0;
    let totalRolledStockWipMtr = 0;
    let totalRolledStockWipPcs = 0;
    let totalRolledStockWipMt = 0;
    let totalActiveMillWipMtr = 0;
    let totalActiveMillWipPcs = 0;
    let totalActiveMillWipMt = 0;
    let totalFinishingOutMtr = 0;
    let totalFinishingOutPcs = 0;
    let totalRejMtr = 0;
    let totalRejPcs = 0;

    filteredWorkOrders.forEach((wo) => {
      const avgLen = wo.l1 && wo.l2 ? (wo.l1 + wo.l2) / 2 : wo.l1 || wo.l2 || 6.0;
      const isUomPcs = String(wo.uom || '').toUpperCase() === 'PCS';
      const ordPcs = Number(wo.ordered_qty_pcs || (isUomPcs ? wo.ordered_qty : (avgLen > 0 ? Math.round(Number(wo.ordered_qty) / avgLen) : 0)));
      const ordMtr = Number(wo.ordered_qty_mtr || (!isUomPcs ? wo.ordered_qty : ordPcs * avgLen));
      totalOrderedMtr += ordMtr;
      totalTargetPcs += ordPcs;
      const row = getWoTrackingData(wo);
      const rollStage = row.stagesData.find((s) => s.code === 'ROLLING' || s.code === 'HOT_ROLLING');
      const htcStage = row.stagesData.find((s) => s.code === 'HTC');
      const finStage = row.stagesData.find((s) => s.code === 'FINISHING');

      // Do NOT double-count child plans in rolling totals
      if (!row.childInfo) {
        totalRollingOutMtr += Number(rollStage?.outMtr || 0);
        totalRollingOutPcs += Number(rollStage?.outPcs || 0);
        const pendingMtr = Math.max(0, Number(rollStage?.planMtr || 0) - Number(rollStage?.outMtr || 0));
        const pendingPcs = Math.max(0, Number(rollStage?.planPcs || 0) - Number(rollStage?.outPcs || 0));
        totalPendingRollingMtr += pendingMtr;
        totalPendingRollingPcs += pendingPcs;
      }
      totalRolledStockWipMtr += (rollStage?.wipMtr || 0) + (htcStage?.wipMtr || 0);
      totalRolledStockWipPcs += (rollStage?.wipPcs || 0) + (htcStage?.wipPcs || 0);
      totalRolledStockWipMt += (rollStage?.wipMt || 0) + (htcStage?.wipMt || 0);

      // Accumulate Active Mill WIP across all stations matching plant inventory
      row.stagesData.forEach((s) => {
        if (row.childInfo && s.code !== 'FINISHING') return;
        totalActiveMillWipPcs += Number(s.wipPcs || 0);
        totalActiveMillWipMtr += Number(s.wipMtr || 0);
        totalActiveMillWipMt += Number(s.wipMt || 0);
      });

      totalFinishingOutMtr += finStage?.outMtr || 0;
      totalFinishingOutPcs += finStage?.outPcs || 0;
      totalRejMtr += row.totalRejMtr;
      totalRejPcs += row.totalRejPcs;
    });

    const factoryYield =
      totalFinishingOutMtr + totalRejMtr > 0
        ? ((totalFinishingOutMtr / (totalFinishingOutMtr + totalRejMtr)) * 100).toFixed(1)
        : '100';

    return {
      totalOrders: filteredWorkOrders.length,
      totalOrderedMtr,
      totalTargetPcs,
      totalRollingOutMtr,
      totalRollingOutPcs,
      totalPendingRollingMtr,
      totalPendingRollingPcs,
      totalRolledStockWipMtr,
      totalRolledStockWipPcs,
      totalRolledStockWipMt,
      totalActiveMillWipMtr,
      totalActiveMillWipPcs,
      totalActiveMillWipMt,
      totalFinishingOutMtr,
      totalFinishingOutPcs,
      factoryYield,
    };
  }, [filteredWorkOrders, getWoTrackingData]);

  // Export to Excel
  const exportToExcel = async () => {
    const rows = filteredWorkOrders.map((wo) => {
      const row = getWoTrackingData(wo);
      const rRoll = row.stagesData.find((s) => s.code === 'ROLLING' || s.code === 'HOT_ROLLING');
      const rHtc = row.stagesData.find((s) => s.code === 'HTC');
      const rHht = row.stagesData.find((s) => s.code === 'HOLLOW_HEAT_TREATMENT');
      const rDraw = row.stagesData.find((s) => s.code === 'DRAW');
      const rHt = row.stagesData.find((s) => s.code === 'HEAT_TREATMENT');
      const rBandSaw = row.stagesData.find((s) => s.code === 'BAND_SAW');
      const rVdi = row.stagesData.find((s) => s.code === 'VDI');
      const rFin = row.stagesData.find((s) => s.code === 'FINISHING');

      return {
        'WO No.': wo.work_order_no,
        'Customer': wo.customer_name || '—',
        'Grade': wo.grade || wo.specification || '—',
        'Finished OD (mm)': wo.size_od,
        'Finished WT (mm)': wo.size_wt,
        'Length L1-L2 (m)': `${wo.l1 || '—'} - ${wo.l2 || '—'}`,
        'Ordered Qty (Mtr)': wo.ordered_qty,
        'Status': wo.status,
        'Campaign Type': row.isMaster ? 'Master Campaign' : row.childInfo ? 'Child Order' : 'Single Order',
        'Mother Hollow OD (mm)': row.plan?.mh_od || '—',
        'Mother Hollow WT (mm)': row.plan?.mh_wt || '—',
        // Rolling Mill
        'Rolling Target (Pcs)': rRoll?.planPcs || 0,
        'Rolling Plan (Mtr)': rRoll?.planMtr || 0,
        'Rolling Output (Nos)': rRoll?.outPcs || 0,
        'Rolling Output (Mtr)': rRoll?.outMtr || 0,
        'Rolling Rejection (Nos)': rRoll?.rejPcs || 0,
        'Rolling Rejection (Mtr)': rRoll?.rejMtr || 0,
        'Rolling WIP (Pcs)': rRoll?.wipPcs || 0,
        'Rolling WIP (Mtr)': rRoll?.wipMtr || 0,
        'Rolling WIP (MT)': Number(rRoll?.wipMt || 0).toFixed(2),
        // HTC (Hot Test Check)
        'HTC Tested (Nos)': rHtc?.outPcs || 0,
        'HTC Tested (Mtr)': rHtc?.outMtr || 0,
        'HTC Rejection (Nos)': rHtc?.rejPcs || 0,
        'HTC Rejection (Mtr)': rHtc?.rejMtr || 0,
        'HTC OK (Nos)': rHtc?.htcOkPcs || 0,
        'HTC OK (Mtr)': rHtc?.htcOkMtr || 0,
        'HTC WIP (Pcs)': rHtc?.wipPcs || 0,
        'HTC WIP (Mtr)': rHtc?.wipMtr || 0,
        // Hollow Heat Treatment
        'Hollow HT Output (Nos)': rHht?.outPcs || 0,
        'Hollow HT Output (Mtr)': rHht?.outMtr || 0,
        'Hollow HT Rejection (Nos)': rHht?.rejPcs || 0,
        'Hollow HT Rejection (Mtr)': rHht?.rejMtr || 0,
        'Hollow HT WIP (Pcs)': rHht?.wipPcs || 0,
        'Hollow HT WIP (Mtr)': rHht?.wipMtr || 0,
        // Draw Bench
        'Draw Output (Nos)': rDraw?.outPcs || 0,
        'Draw Output (Mtr)': rDraw?.outMtr || 0,
        'Draw Rejection (Nos)': rDraw?.rejPcs || 0,
        'Draw Rejection (Mtr)': rDraw?.rejMtr || 0,
        'Draw WIP (Pcs)': rDraw?.wipPcs || 0,
        'Draw WIP (Mtr)': rDraw?.wipMtr || 0,
        // Heat Treatment
        'HT Output (Nos)': rHt?.outPcs || 0,
        'HT Output (Mtr)': rHt?.outMtr || 0,
        'HT Rejection (Nos)': rHt?.rejPcs || 0,
        'HT Rejection (Mtr)': rHt?.rejMtr || 0,
        'HT WIP (Pcs)': rHt?.wipPcs || 0,
        'HT WIP (Mtr)': rHt?.wipMtr || 0,
        // Band Saw Cutting
        'Band Saw Output (Nos)': rBandSaw?.outPcs || 0,
        'Band Saw Output (Mtr)': rBandSaw?.outMtr || 0,
        'Band Saw Rejection (Nos)': rBandSaw?.rejPcs || 0,
        'Band Saw Rejection (Mtr)': rBandSaw?.rejMtr || 0,
        'Band Saw WIP (Pcs)': rBandSaw?.wipPcs || 0,
        'Band Saw WIP (Mtr)': rBandSaw?.wipMtr || 0,
        // QC / VDI Inspection
        'VDI Inspected (Nos)': (row.qcList || []).reduce((sum: number, q: any) => sum + Number(q.inspected_pcs || 0), 0),
        'VDI OK (Nos)': (row.qcList || []).reduce((sum: number, q: any) => sum + Number(q.vdi_ok_pcs || 0), 0),
        'VDI Salvage (Nos)': (row.qcList || []).reduce((sum: number, q: any) => sum + Number(q.vdi_salvage_pcs || 0), 0),
        'VDI Rejection (Nos)': (row.qcList || []).reduce((sum: number, q: any) => sum + Number(q.vdi_rejection_pcs || 0), 0),
        'VDI WIP (Pcs)': rVdi?.wipPcs || 0,
        'VDI WIP (Mtr)': rVdi?.wipMtr || 0,
        // Finishing
        'Finishing Target (Pcs)': rFin?.targetPcs || 0,
        'Finishing Output (Nos)': rFin?.outPcs || 0,
        'Finishing Output (Mtr)': rFin?.outMtr || 0,
        'Finishing Rejection (Nos)': rFin?.rejPcs || 0,
        'Finishing Rejection (Mtr)': rFin?.rejMtr || 0,
        'Final Goods WIP (Pcs)': rFin?.wipPcs || 0,
        'Final Goods WIP (Mtr)': rFin?.wipMtr || 0,
        // Summary
        'Completion (%)': `${row.completionPct}%`,
        'Process Yield (%)': `${row.processYieldPct}%`,
      };
    });

    const dateStr = new Date().toISOString().slice(0, 10);
    await exportJsonToExcel(rows, 'WO Tracking', `work-order-tracking-sheet-${dateStr}.xlsx`);
  };

  return (
    <div className="space-y-6">
      {/* Top Header */}
      <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-slate-900 flex items-center gap-2 flex-wrap">
            <span>Work Order Tracking Sheet</span>
            <span className="text-xs font-semibold text-blue-700 bg-blue-50 border border-blue-200 rounded-full px-2.5 py-0.5">
              Live Stage Flow
            </span>
            <span className="text-xs font-semibold text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-full px-2.5 py-0.5 flex items-center gap-1">
              <CheckCircle2 size={11} className="text-emerald-600" />
              Rolled Work Orders Only
            </span>
          </h1>
          <p className="text-sm text-slate-500 mt-0.5">
            End-to-end station tracking for work orders with rolling completed or in progress: Rolling Mill &rarr; HTC &rarr; Draw Bench &rarr; Heat Treatment &rarr; Finishing Line
          </p>
        </div>

        <div className="flex items-center gap-2">
          <Button
            type="button"
            variant="outline"
            onClick={() => window.location.href = '/reports/aging'}
            className="inline-flex items-center gap-1.5 text-xs h-9 border-slate-300 text-slate-700 hover:bg-slate-50"
            title="Open WIP Aging & Bottlenecks Analysis"
          >
            <Clock size={14} className="text-[#0078d4]" /> Aging Analysis
          </Button>
          <Button
            type="button"
            onClick={exportToExcel}
            className="inline-flex items-center gap-1.5 bg-emerald-600 text-white hover:bg-emerald-700 shadow-xs text-sm h-9"
          >
            <Download size={14} /> Export to Excel
          </Button>
          <Button
            type="button"
            variant="outline"
            onClick={fetchData}
            className="text-sm h-9 gap-1.5"
            title="Refresh live tracking data"
          >
            <RotateCcw size={14} className={loading ? 'animate-spin' : ''} /> Refresh
          </Button>
        </div>
      </div>

      {/* KPI Overview Cards */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
        <Card className="border-slate-200 bg-white">
          <CardContent className="p-4">
            <div className="text-xs font-semibold text-slate-500 uppercase tracking-wider">Filtered Orders</div>
            <div className="mt-1 text-2xl font-bold text-slate-900 font-mono">{kpis.totalOrders}</div>
            <div className="text-[11px] text-slate-400 mt-0.5">Active in view</div>
          </CardContent>
        </Card>

        <Card className="border-slate-200 bg-white">
          <CardContent className="p-4">
            <div className="text-xs font-semibold text-slate-500 uppercase tracking-wider">Total Target Volume</div>
            <div className="mt-1 text-2xl font-bold text-slate-900 font-mono">{fmt(kpis.totalTargetPcs)} Pcs</div>
            <div className="text-[11px] text-slate-400 mt-0.5">{fmt(kpis.totalOrderedMtr, 'm')} customer ordered</div>
          </CardContent>
        </Card>

        <Card className="border-blue-200 bg-blue-50/50">
          <CardContent className="p-4">
            <div className="text-xs font-semibold text-blue-700 uppercase tracking-wider">Rolled Mill Output</div>
            <div className="mt-1 text-2xl font-bold text-blue-900 font-mono">{fmt(kpis.totalRollingOutPcs)} Nos</div>
            <div className="text-[11px] text-blue-600 mt-0.5">{fmt(kpis.totalRollingOutMtr, 'm')} mother hollows rolled</div>
          </CardContent>
        </Card>

        <Card className="border-slate-200 bg-slate-50/60">
          <CardContent className="p-4">
            <div className="text-xs font-semibold text-slate-700 uppercase tracking-wider">Total Active Mill WIP</div>
            <div className="mt-1 text-2xl font-bold text-slate-900 font-mono">{fmt(kpis.totalActiveMillWipPcs)} Pcs</div>
            <div className="text-xs text-slate-500 mt-0.5">
              {fmt(kpis.totalActiveMillWipMt.toFixed(2), ' MT')} ({fmt(kpis.totalActiveMillWipMtr, 'm')})
              {kpis.totalRolledStockWipPcs > 0 ? ` • ${fmt(kpis.totalRolledStockWipPcs)} pcs rolled stock` : ''}
            </div>
          </CardContent>
        </Card>

        <Card className="border-emerald-200 bg-emerald-50/50">
          <CardContent className="p-4">
            <div className="text-xs font-semibold text-emerald-700 uppercase tracking-wider">Finished Output</div>
            <div className="mt-1 text-2xl font-bold text-emerald-900 font-mono">{fmt(kpis.totalFinishingOutPcs)} Nos</div>
            <div className="text-[11px] text-emerald-600 mt-0.5">{fmt(kpis.totalFinishingOutMtr, 'm')} final inspected</div>
          </CardContent>
        </Card>
      </div>

      {/* Responsive Filter Panel */}
      <Card className="border-slate-200/90 bg-white shadow-xs">
        <CardHeader className="bg-slate-50/80 px-4 py-3 border-b border-slate-200 flex flex-row items-center justify-between">
          <div className="font-bold text-slate-800 text-sm flex items-center gap-2">
            <SlidersHorizontal size={15} className="text-blue-600" />
            <span>Filter Tracking Sheet</span>
          </div>
          <button
            type="button"
            onClick={resetFilters}
            className="text-xs font-semibold text-slate-500 hover:text-blue-600 transition flex items-center gap-1 cursor-pointer"
          >
            <RotateCcw size={11} /> Reset Filters
          </button>
        </CardHeader>

        <CardContent className="p-4">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-6 text-sm">
            {/* Work Order No search */}
            <div>
              <label className="text-xs font-semibold text-slate-600">Work Order No.</label>
              <div className="relative mt-1">
                <Search className="absolute left-2.5 top-2.5 h-3.5 w-3.5 text-slate-400" />
                <Input
                  className="pl-8 text-sm h-9"
                  placeholder="e.g. WO-2026-101"
                  value={filterWo}
                  onChange={(e: React.ChangeEvent<HTMLInputElement>) => setFilterWo(e.target.value)}
                />
              </div>
            </div>

            {/* Customer Search */}
            <div>
              <label className="text-xs font-semibold text-slate-600">Customer</label>
              <Input
                className="mt-1 text-sm h-9"
                placeholder="e.g. Apex Energy"
                value={filterCustomer}
                onChange={(e: React.ChangeEvent<HTMLInputElement>) => setFilterCustomer(e.target.value)}
              />
            </div>

            {/* From OD (mm) */}
            <div>
              <label className="text-xs font-semibold text-slate-600">From OD (mm)</label>
              <Input
                type="number"
                step="0.1"
                className="mt-1 text-sm h-9"
                placeholder="Min OD (e.g. 40)"
                value={fromOd}
                onChange={(e: React.ChangeEvent<HTMLInputElement>) => setFromOd(e.target.value)}
              />
            </div>

            {/* To OD (mm) */}
            <div>
              <label className="text-xs font-semibold text-slate-600">To OD (mm)</label>
              <Input
                type="number"
                step="0.1"
                className="mt-1 text-sm h-9"
                placeholder="Max OD (e.g. 90)"
                value={toOd}
                onChange={(e: React.ChangeEvent<HTMLInputElement>) => setToOd(e.target.value)}
              />
            </div>

            {/* From Date */}
            <div>
              <label className="text-xs font-semibold text-slate-600">From Date</label>
              <Input
                type="date"
                className="mt-1 text-sm h-9"
                value={fromDate}
                onChange={(e: React.ChangeEvent<HTMLInputElement>) => setFromDate(e.target.value)}
              />
            </div>

            {/* To Date */}
            <div>
              <label className="text-xs font-semibold text-slate-600">To Date</label>
              <Input
                type="date"
                className="mt-1 text-sm h-9"
                value={toDate}
                onChange={(e: React.ChangeEvent<HTMLInputElement>) => setToDate(e.target.value)}
              />
            </div>
          </div>

          <div className="mt-3 flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100">
            <div className="flex items-center gap-2">
              <label className="text-xs font-semibold text-slate-500">Status:</label>
              <Select
                className="text-xs h-8 max-w-[150px]"
                value={filterStatus}
                onChange={(e: React.ChangeEvent<HTMLSelectElement>) => setFilterStatus(e.target.value)}
              >
                <option value="">All Statuses</option>
                <option value="Scheduled">Scheduled</option>
                <option value="In Progress">In Progress</option>
                <option value="Completed">Completed</option>
                <option value="Pending Plan">Pending Plan</option>
                <option value="Diverted">Diverted</option>
              </Select>
              <label className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-600 cursor-pointer select-none ml-2">
                <input
                  type="checkbox"
                  checked={showClosed}
                  onChange={(e) => setShowClosed(e.target.checked)}
                  className="rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                />
                Show Closed Orders
              </label>
            </div>

            <div className="text-xs text-slate-500 font-medium">
              Showing <span className="font-bold text-slate-800">{filteredWorkOrders.length}</span> of{' '}
              <span className="font-bold text-slate-800">{totalRolledCount}</span> rolled work orders{' '}
              <span className="text-slate-400">({workOrders.length} total in system)</span>
            </div>
          </div>
        </CardContent>
      </Card>

      {/* Main Tracking Sheet Table */}
      <div className="rounded-xl border border-slate-200/90 bg-white shadow-xs overflow-hidden">
        <div className="flex items-center justify-between border-b border-slate-200/80 px-4 py-3 bg-slate-50/70">
          <div className="flex items-center gap-2">
            <span className="font-bold text-slate-800 text-sm">Station Progress Matrix</span>
            <span className="text-xs text-slate-500">
              (Rolling &rarr; HTC &rarr; Hollow HT &rarr; Draw Bench &rarr; HT &rarr; Band Saw &rarr; VDI &rarr; Finishing)
            </span>
          </div>
          <button
            type="button"
            onClick={toggleAll}
            className="text-xs font-semibold text-blue-600 hover:text-blue-800 transition cursor-pointer flex items-center gap-1"
          >
            <Layers size={12} />
            {filteredWorkOrders.some((w) => expandedWos[w.id]) ? 'Collapse All History' : 'Expand All History'}
          </button>
        </div>

        <div className="overflow-auto max-h-[70vh] relative">
          {loading ? (
            <div className="p-12 text-center text-sm text-slate-500">Loading work order tracking data...</div>
          ) : filteredWorkOrders.length === 0 ? (
            <div className="p-12 text-center text-sm text-slate-500">
              <Layers size={32} className="mx-auto mb-2 text-slate-300" />
              <p className="font-medium text-slate-700">No work orders with completed rolling found.</p>
              <p className="text-xs text-slate-400 mt-1">
                The Work Order Tracking Sheet strictly displays work orders for which rolling production has been recorded.
              </p>
            </div>
          ) : (
            <table className="min-w-full text-xs">
              <thead className="sticky top-0 z-20 bg-slate-100 border-b border-slate-200 text-slate-700 shadow-2xs">
                <tr>
                  <th className="sticky left-0 top-0 z-30 bg-slate-100 py-3 px-3 text-left font-bold min-w-[200px] border-r border-slate-200 shadow-[2px_0_4px_-2px_rgba(0,0,0,0.06)]">
                    Work Order & Specs
                  </th>
                  <th className="py-3 px-3 text-center font-bold min-w-[125px] bg-blue-50/70 border-x border-blue-100 text-blue-900">
                    1. Rolling Mill
                  </th>
                  <th className="py-3 px-3 text-center font-bold min-w-[115px] bg-teal-50/70 border-r border-teal-100 text-teal-900">
                    2. HTC (QC)
                  </th>
                  <th className="py-3 px-3 text-center font-bold min-w-[115px] bg-amber-50/70 border-r border-amber-100 text-amber-900">
                    3. Hollow HT (Alloy)
                  </th>
                  <th className="py-3 px-3 text-center font-bold min-w-[115px] bg-indigo-50/70 border-r border-indigo-100 text-indigo-900">
                    4. Draw Bench
                  </th>
                  <th className="py-3 px-3 text-center font-bold min-w-[115px] bg-orange-50/70 border-r border-orange-100 text-orange-900">
                    5. Heat Treatment
                  </th>
                  <th className="py-3 px-3 text-center font-bold min-w-[115px] bg-yellow-50/70 border-r border-yellow-100 text-yellow-900">
                    6. Band Saw
                  </th>
                  <th className="py-3 px-3 text-center font-bold min-w-[115px] bg-purple-50/70 border-r border-purple-100 text-purple-900">
                    7. VDI / QC
                  </th>
                  <th className="py-3 px-3 text-center font-bold min-w-[125px] bg-emerald-50/70 border-r border-emerald-100 text-emerald-900">
                    8. Finishing Line
                  </th>
                  <th className="py-3 px-3 text-right font-bold min-w-[110px]">Progress & Yield</th>
                </tr>
              </thead>

              <tbody className="divide-y divide-slate-100">
                {filteredWorkOrders.map((wo) => {
                  const data = getWoTrackingData(wo);
                  const isExpanded = !!expandedWos[wo.id];
                  const rRoll = data.stagesData.find((s) => s.code === 'ROLLING' || s.code === 'HOT_ROLLING');
                  const rHtc = data.stagesData.find((s) => s.code === 'HTC');
                  const rHht = data.stagesData.find((s) => s.code === 'HOLLOW_HEAT_TREATMENT');
                  const rDraw = data.stagesData.find((s) => s.code === 'DRAW');
                  const rHt = data.stagesData.find((s) => s.code === 'HEAT_TREATMENT');
                  const rBandSaw = data.stagesData.find((s) => s.code === 'BAND_SAW');
                  const rVdi = data.stagesData.find((s) => s.code === 'VDI');
                  const rFin = data.stagesData.find((s) => s.code === 'FINISHING');
                  const isUomPcs = String(wo.uom || '').toUpperCase() === 'PCS';

                  return (
                    <React.Fragment key={wo.id}>
                      <tr className="group hover:bg-slate-50/50 transition-colors">
                        {/* Work Order Info (Sticky Left Column) */}
                        <td className="sticky left-0 z-10 bg-white group-hover:bg-slate-50 py-3 px-3 align-top border-r border-slate-200 shadow-[2px_0_4px_-2px_rgba(0,0,0,0.06)] min-w-[200px]">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <span className="font-bold text-slate-900 font-mono text-sm">{wo.work_order_no}</span>
                            <span
                              className={`rounded-full px-2 py-0.5 text-[10px] font-bold border ${wo.status === 'Completed'
                                  ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                                  : wo.status === 'In Progress'
                                    ? 'bg-blue-50 text-blue-800 border-blue-200'
                                    : 'bg-slate-100 text-slate-700 border-slate-200'
                                }`}
                            >
                              {wo.status}
                            </span>
                          </div>

                          <div className="text-slate-600 font-medium truncate max-w-[190px] mt-0.5">
                            {wo.customer_name || '—'}
                          </div>

                          <div className="font-mono text-slate-800 mt-1">
                            {wo.size_od} × {wo.size_wt} mm
                            {wo.l1 != null && wo.l2 != null
                              ? wo.l1 === wo.l2
                                ? ` (${wo.l1}m)`
                                : ` (${wo.l1}-${wo.l2}m)`
                              : wo.l1 != null
                                ? ` (${wo.l1}m)`
                                : ''}
                          </div>

                          <div className="text-slate-500 text-[11px]">
                            Ord: <strong className="text-slate-800">{fmt(wo.ordered_qty)} {wo.uom}</strong> · {wo.grade || wo.specification || '—'}
                          </div>

                          {/* Master / Child Badge */}
                          {data.isMaster && (
                            <div className="mt-1.5">
                              {data.masterInfo?.child_work_orders && data.masterInfo.child_work_orders.length > 0 ? (
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    toggleMasterChildren(wo.id);
                                  }}
                                  className={`inline-flex items-center gap-1.5 rounded-md border px-2 py-1 text-[11px] font-bold transition-all cursor-pointer shadow-2xs ${expandedMasterChildren[wo.id]
                                      ? 'bg-indigo-600 text-white border-indigo-700 shadow-xs ring-2 ring-indigo-300'
                                      : 'bg-indigo-50 hover:bg-indigo-100 text-indigo-900 border-indigo-200 hover:border-indigo-300'
                                    }`}
                                  title="Click to view/hide linked Child Work Orders"
                                >
                                  <Crown size={11} className={expandedMasterChildren[wo.id] ? 'text-amber-300' : 'text-indigo-600'} />
                                  <span>Master Campaign ({data.masterInfo.child_work_orders.length} Child WOs)</span>
                                  {expandedMasterChildren[wo.id] ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
                                </button>
                              ) : (
                                <div className="inline-flex items-center gap-1 rounded bg-indigo-50 border border-indigo-200/80 px-1.5 py-0.5 text-[10px] font-bold text-indigo-900">
                                  <Crown size={10} className="text-indigo-600" />
                                  Master Campaign
                                </div>
                              )}
                            </div>
                          )}
                          {data.childInfo && (
                            <div className="mt-1.5 inline-flex items-center gap-1 rounded bg-slate-100 border border-slate-200 px-1.5 py-0.5 text-[10px] font-medium text-slate-700">
                              Child of {data.childInfo.master_wo_no}
                            </div>
                          )}

                          {data.logs.length > 0 && (
                            <div className="mt-2">
                              <button
                                type="button"
                                onClick={() => toggleWo(wo.id)}
                                className="inline-flex items-center gap-1 text-[11px] font-semibold text-blue-600 hover:text-blue-800 transition cursor-pointer"
                              >
                                {isExpanded ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
                                {data.logs.length} Logged Entries
                              </button>
                            </div>
                          )}
                        </td>

                        {/* 1. Rolling Mill */}
                        <td className="py-3 px-3 align-top bg-blue-50/30 border-x border-blue-100">
                          {data.childInfo ? (
                            <div className="rounded border border-indigo-200 bg-indigo-50/60 p-2 text-center">
                              <span className="text-[10px] font-bold text-indigo-800 uppercase tracking-wider block">
                                Planned in Work Order No
                              </span>
                              <span className="font-mono text-xs text-indigo-950 font-bold block mt-0.5">
                                {data.childInfo.master_wo_no}
                              </span>
                              <span className="text-[10px] text-indigo-600 block mt-0.5 font-medium">
                                WIP: 0 Nos
                              </span>
                            </div>
                          ) : (
                            <div className="space-y-1">
                              {data.plan?.mh_od ? (
                                <div className="text-[10px] font-mono text-blue-900 bg-blue-100/60 rounded px-1 py-0.5">
                                  MH: {data.plan.mh_od} × {data.plan.mh_wt}mm
                                </div>
                              ) : null}

                              <div className="flex justify-between text-slate-600">
                                <span>Target:</span>
                                <span className="font-mono font-bold text-slate-800">{fmt(rRoll?.planPcs || 0)} Pcs</span>
                              </div>

                              <div className="flex justify-between text-slate-600">
                                <span>Rolled:</span>
                                <span className="font-mono font-bold text-emerald-700">{fmt(rRoll?.outPcs || 0)} Nos</span>
                              </div>

                              {Number(rRoll?.rejPcs || 0) > 0 && (
                                <div className="flex justify-between text-rose-600">
                                  <span>Rej:</span>
                                  <span className="font-mono">{fmt(rRoll?.rejPcs || 0)} Nos</span>
                                </div>
                              )}

                              <div className="flex justify-between pt-1 border-t border-blue-200/60 text-blue-900 font-bold">
                                <span>Rolled WIP:</span>
                                <span className="font-mono">{fmt(rRoll?.wipPcs || 0)} Nos</span>
                              </div>

                              {Number(rRoll?.divertedInMtr || 0) > 0 && (
                                <div className="flex justify-between text-emerald-700 text-[10px]">
                                  <span>Div In:</span>
                                  <span className="font-mono font-bold">+{fmt(rRoll?.divertedInMtr, 'm')}</span>
                                </div>
                              )}
                              {Number(rRoll?.divertedOutMtr || 0) > 0 && (
                                <div className="flex justify-between text-amber-700 text-[10px]">
                                  <span>Div Out:</span>
                                  <span className="font-mono font-bold">-{fmt(rRoll?.divertedOutMtr, 'm')}</span>
                                </div>
                              )}

                              {Number(rRoll?.wipPcs || 0) > 0 && rRoll?.dwellDays !== undefined && (
                                <div className="mt-1 flex items-center justify-end">
                                  <span className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[9px] font-mono font-bold ${rRoll.agingSeverity === 'CRITICAL'
                                      ? 'bg-red-100 text-red-700 border border-red-200'
                                      : rRoll.agingSeverity === 'WARNING'
                                        ? 'bg-amber-100 text-amber-800 border border-amber-200'
                                        : 'bg-slate-100 text-slate-600 border border-slate-200'
                                    }`}>
                                    <Clock size={9} />
                                    {rRoll.dwellDays}d at station
                                  </span>
                                </div>
                              )}

                              {Number(rRoll?.outMtr || 0) === 0 && (
                                <div className="text-[10px] text-amber-700 bg-amber-50 rounded px-1 py-0.5 border border-amber-200/70 text-center font-semibold">
                                  Pending Rolling
                                </div>
                              )}
                            </div>
                          )}
                        </td>

                        {/* 2. HTC (QC) */}
                        <td className="py-3 px-3 align-top bg-teal-50/30 border-r border-teal-100">
                          {data.childInfo ? (
                            <div className="rounded border border-indigo-200 bg-indigo-50/60 p-2 text-center">
                              <span className="text-[10px] font-bold text-indigo-800 uppercase tracking-wider block">
                                Planned in Work order No
                              </span>
                              <span className="font-mono text-xs text-indigo-950 font-bold block mt-0.5">
                                {data.childInfo.master_wo_no}
                              </span>
                              <span className="text-[10px] text-indigo-600 block mt-0.5 font-medium">
                                WIP: 0 Nos
                              </span>
                            </div>
                          ) : (Number(rRoll?.outMtr || 0) === 0 && Number(rHtc?.wipPcs || 0) === 0 && Number(rHtc?.divertedInMtr || 0) === 0 && Number(rHtc?.outPcs || 0) === 0) ? (
                            <div className="text-[10px] text-slate-400 italic text-center py-2 bg-slate-50/50 rounded border border-dashed border-slate-200">
                              Waiting Rolling
                              <div className="font-mono font-bold text-slate-500 mt-0.5">WIP: 0 Nos</div>
                            </div>
                          ) : (
                            <div className="space-y-1">
                              <div className="flex justify-between text-slate-600">
                                <span>Tested:</span>
                                <span className="font-mono font-bold text-emerald-700">{fmt(rHtc?.outPcs || 0)} Nos</span>
                              </div>

                              <div className="flex justify-between text-teal-800 font-medium">
                                <span>HTC OK:</span>
                                <span className="font-mono font-bold text-teal-700">{fmt(rHtc?.htcOkPcs || 0)} Nos</span>
                              </div>

                              {Number(rHtc?.rejPcs || 0) > 0 && (
                                <div className="flex justify-between text-rose-600">
                                  <span>Rej:</span>
                                  <span className="font-mono">{fmt(rHtc?.rejPcs || 0)} Nos</span>
                                </div>
                              )}

                              <div className="flex justify-between pt-1 border-t border-teal-200/60 text-teal-950 font-bold">
                                <span>HTC WIP:</span>
                                <span className="font-mono">{fmt(rHtc?.wipPcs || 0)} Nos</span>
                              </div>

                              {Number(rHtc?.divertedInMtr || 0) > 0 && (
                                <div className="flex justify-between text-emerald-700 text-[10px]">
                                  <span>Div In:</span>
                                  <span className="font-mono font-bold">+{fmt(rHtc?.divertedInMtr, 'm')}</span>
                                </div>
                              )}
                              {Number(rHtc?.divertedOutMtr || 0) > 0 && (
                                <div className="flex justify-between text-amber-700 text-[10px]">
                                  <span>Div Out:</span>
                                  <span className="font-mono font-bold">-{fmt(rHtc?.divertedOutMtr, 'm')}</span>
                                </div>
                              )}

                              {Number(rHtc?.wipPcs || 0) > 0 && rHtc?.dwellDays !== undefined && (
                                <div className="mt-1 flex items-center justify-end">
                                  <span className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[9px] font-mono font-bold ${rHtc.agingSeverity === 'CRITICAL'
                                      ? 'bg-red-100 text-red-700 border border-red-200'
                                      : rHtc.agingSeverity === 'WARNING'
                                        ? 'bg-amber-100 text-amber-800 border border-amber-200'
                                        : 'bg-slate-100 text-slate-600 border border-slate-200'
                                    }`}>
                                    <Clock size={9} />
                                    {rHtc.dwellDays}d at station
                                  </span>
                                </div>
                              )}
                            </div>
                          )}
                        </td>

                        {/* 3. Hollow Heat Treatment (Alloy) */}
                        <td className="py-3 px-3 align-top bg-amber-50/30 border-r border-amber-100">
                          {data.childInfo ? (
                            <div className="rounded border border-indigo-200 bg-indigo-50/60 p-2 text-center">
                              <span className="text-[10px] font-bold text-indigo-800 uppercase tracking-wider block">
                                Planned in Work order No
                              </span>
                              <span className="font-mono text-xs text-indigo-950 font-bold block mt-0.5">
                                {data.childInfo.master_wo_no}
                              </span>
                              <span className="text-[10px] text-indigo-600 block mt-0.5 font-medium">
                                WIP: 0 Nos
                              </span>
                            </div>
                          ) : rHht?.isNotInRoute ? (
                            <div className="text-[11px] text-slate-400 italic text-center py-4 bg-slate-50/50 rounded-lg border border-dashed border-slate-200">
                              <div className="font-semibold text-slate-400">Not in Route</div>
                              <div className="text-[10px] text-slate-400 font-mono mt-0.5">WIP: 0 Nos</div>
                            </div>
                          ) : (Number(rRoll?.outMtr || 0) === 0 && Number(rHht?.wipPcs || 0) === 0 && Number(rHht?.divertedInMtr || 0) === 0 && Number(rHht?.outPcs || 0) === 0) ? (
                            <div className="text-[10px] text-slate-400 italic text-center py-2 bg-slate-50/50 rounded border border-dashed border-slate-200">
                              Waiting Upstream
                              <div className="font-mono font-bold text-slate-500 mt-0.5">WIP: 0 Nos</div>
                            </div>
                          ) : (
                            <div className="space-y-1">
                              <div className="flex justify-between text-slate-600">
                                <span>Output:</span>
                                <span className="font-mono font-bold text-emerald-700">{fmt(rHht?.outPcs || 0)} Nos</span>
                              </div>

                              {Number(rHht?.htcOkPcs || 0) > 0 && (
                                <div className="flex justify-between text-indigo-700 font-medium">
                                  <span>HT OK:</span>
                                  <span className="font-mono">{fmt(rHht?.htcOkPcs || 0)} Nos</span>
                                </div>
                              )}

                              {Number(rHht?.rejPcs || 0) > 0 && (
                                <div className="flex justify-between text-rose-600">
                                  <span>Rej:</span>
                                  <span className="font-mono">{fmt(rHht?.rejPcs || 0)} Nos</span>
                                </div>
                              )}

                              <div className="flex justify-between pt-1 border-t border-amber-200/60 text-amber-900 font-bold">
                                <span>WIP:</span>
                                <span className="font-mono">{fmt(rHht?.wipPcs || 0)} Nos</span>
                              </div>

                              {Number(rHht?.divertedInMtr || 0) > 0 && (
                                <div className="flex justify-between text-emerald-700 text-[10px]">
                                  <span>Div In:</span>
                                  <span className="font-mono font-bold">+{fmt(rHht?.divertedInMtr, 'm')}</span>
                                </div>
                              )}
                              {Number(rHht?.divertedOutMtr || 0) > 0 && (
                                <div className="flex justify-between text-amber-700 text-[10px]">
                                  <span>Div Out:</span>
                                  <span className="font-mono font-bold">-{fmt(rHht?.divertedOutMtr, 'm')}</span>
                                </div>
                              )}

                              {Number(rHht?.wipPcs || 0) > 0 && rHht?.dwellDays !== undefined && (
                                <div className="mt-1 flex items-center justify-end">
                                  <span className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[9px] font-mono font-bold ${rHht.agingSeverity === 'CRITICAL'
                                      ? 'bg-red-100 text-red-700 border border-red-200'
                                      : rHht.agingSeverity === 'WARNING'
                                        ? 'bg-amber-100 text-amber-800 border border-amber-200'
                                        : 'bg-slate-100 text-slate-600 border border-slate-200'
                                    }`}>
                                    <Clock size={9} />
                                    {rHht.dwellDays}d at station
                                  </span>
                                </div>
                              )}
                            </div>
                          )}
                        </td>

                        {/* 3. Draw Bench */}
                        <td className="py-3 px-3 align-top bg-indigo-50/30 border-r border-indigo-100">
                          {data.childInfo ? (
                            <div className="rounded border border-indigo-200 bg-indigo-50/60 p-2 text-center">
                              <span className="text-[10px] font-bold text-indigo-800 uppercase tracking-wider block">
                                Planned in Work order No
                              </span>
                              <span className="font-mono text-xs text-indigo-950 font-bold block mt-0.5">
                                {data.childInfo.master_wo_no}
                              </span>
                              <span className="text-[10px] text-indigo-600 block mt-0.5 font-medium">
                                WIP: 0 Nos
                              </span>
                            </div>
                          ) : rDraw?.isNotInRoute ? (
                            <div className="text-[11px] text-slate-400 italic text-center py-4 bg-slate-50/50 rounded-lg border border-dashed border-slate-200">
                              <div className="font-semibold text-slate-400">Not in Route</div>
                              <div className="text-[10px] text-slate-400 font-mono mt-0.5">WIP: 0 Nos</div>
                            </div>
                          ) : (Number(rRoll?.outMtr || 0) === 0 && Number(rDraw?.wipPcs || 0) === 0 && Number(rDraw?.divertedInMtr || 0) === 0 && Number(rDraw?.outPcs || 0) === 0) ? (
                            <div className="text-[10px] text-slate-400 italic text-center py-2 bg-slate-50/50 rounded border border-dashed border-slate-200">
                              Waiting Upstream
                              <div className="font-mono font-bold text-slate-500 mt-0.5">WIP: 0 Nos</div>
                            </div>
                          ) : (
                            <div className="space-y-1">
                              <div className="flex justify-between text-slate-600">
                                <span>Output:</span>
                                <span className="font-mono font-bold text-emerald-700">{fmt(rDraw?.outPcs || 0)} Nos</span>
                              </div>

                              {Number(rDraw?.rejPcs || 0) > 0 && (
                                <div className="flex justify-between text-rose-600">
                                  <span>Rej:</span>
                                  <span className="font-mono">{fmt(rDraw?.rejPcs || 0)} Nos</span>
                                </div>
                              )}

                              <div className="flex justify-between pt-1 border-t border-indigo-200/60 text-indigo-900 font-bold">
                                <span>WIP:</span>
                                <span className="font-mono">{fmt(rDraw?.wipPcs || 0)} Nos</span>
                              </div>

                              {Number(rDraw?.divertedInMtr || 0) > 0 && (
                                <div className="flex justify-between text-emerald-700 text-[10px]">
                                  <span>Div In:</span>
                                  <span className="font-mono font-bold">+{fmt(rDraw?.divertedInMtr, 'm')}</span>
                                </div>
                              )}
                              {Number(rDraw?.divertedOutMtr || 0) > 0 && (
                                <div className="flex justify-between text-amber-700 text-[10px]">
                                  <span>Div Out:</span>
                                  <span className="font-mono font-bold">-{fmt(rDraw?.divertedOutMtr, 'm')}</span>
                                </div>
                              )}

                              {Number(rDraw?.wipPcs || 0) > 0 && rDraw?.dwellDays !== undefined && (
                                <div className="mt-1 flex items-center justify-end">
                                  <span className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[9px] font-mono font-bold ${rDraw.agingSeverity === 'CRITICAL'
                                      ? 'bg-red-100 text-red-700 border border-red-200'
                                      : rDraw.agingSeverity === 'WARNING'
                                        ? 'bg-amber-100 text-amber-800 border border-amber-200'
                                        : 'bg-slate-100 text-slate-600 border border-slate-200'
                                    }`}>
                                    <Clock size={9} />
                                    {rDraw.dwellDays}d at station
                                  </span>
                                </div>
                              )}
                            </div>
                          )}
                        </td>

                        {/* 4. Heat Treatment */}
                        <td className="py-3 px-3 align-top bg-orange-50/30 border-r border-orange-100">
                          {data.childInfo ? (
                            <div className="rounded border border-indigo-200 bg-indigo-50/60 p-2 text-center">
                              <span className="text-[10px] font-bold text-indigo-800 uppercase tracking-wider block">
                                Planned in Work order No
                              </span>
                              <span className="font-mono text-xs text-indigo-950 font-bold block mt-0.5">
                                {data.childInfo.master_wo_no}
                              </span>
                              <span className="text-[10px] text-indigo-600 block mt-0.5 font-medium">
                                WIP: 0 Nos
                              </span>
                            </div>
                          ) : rHt?.isNotInRoute ? (
                            <div className="text-[11px] text-slate-400 italic text-center py-4 bg-slate-50/50 rounded-lg border border-dashed border-slate-200">
                              <div className="font-semibold text-slate-400">Not in Route</div>
                              <div className="text-[10px] text-slate-400 font-mono mt-0.5">WIP: 0 Nos</div>
                            </div>
                          ) : (Number(rRoll?.outMtr || 0) === 0 && Number(rHt?.wipPcs || 0) === 0 && Number(rHt?.divertedInMtr || 0) === 0 && Number(rHt?.outPcs || 0) === 0) ? (
                            <div className="text-[10px] text-slate-400 italic text-center py-2 bg-slate-50/50 rounded border border-dashed border-slate-200">
                              Waiting Upstream
                              <div className="font-mono font-bold text-slate-500 mt-0.5">WIP: 0 Nos</div>
                            </div>
                          ) : (
                            <div className="space-y-1">
                              <div className="flex justify-between text-slate-600">
                                <span>Output:</span>
                                <span className="font-mono font-bold text-emerald-700">{fmt(rHt?.outPcs || 0)} Nos</span>
                              </div>

                              {Number(rHt?.rejPcs || 0) > 0 && (
                                <div className="flex justify-between text-rose-600">
                                  <span>Rej:</span>
                                  <span className="font-mono">{fmt(rHt?.rejPcs || 0)} Nos</span>
                                </div>
                              )}

                              <div className="flex justify-between pt-1 border-t border-orange-200/60 text-orange-900 font-bold">
                                <span>WIP:</span>
                                <span className="font-mono">{fmt(rHt?.wipPcs || 0)} Nos</span>
                              </div>

                              {Number(rHt?.divertedInMtr || 0) > 0 && (
                                <div className="flex justify-between text-emerald-700 text-[10px]">
                                  <span>Div In:</span>
                                  <span className="font-mono font-bold">+{fmt(rHt?.divertedInMtr, 'm')}</span>
                                </div>
                              )}
                              {Number(rHt?.divertedOutMtr || 0) > 0 && (
                                <div className="flex justify-between text-amber-700 text-[10px]">
                                  <span>Div Out:</span>
                                  <span className="font-mono font-bold">-{fmt(rHt?.divertedOutMtr, 'm')}</span>
                                </div>
                              )}

                              {Number(rHt?.wipPcs || 0) > 0 && rHt?.dwellDays !== undefined && (
                                <div className="mt-1 flex items-center justify-end">
                                  <span className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[9px] font-mono font-bold ${rHt.agingSeverity === 'CRITICAL'
                                      ? 'bg-red-100 text-red-700 border border-red-200'
                                      : rHt.agingSeverity === 'WARNING'
                                        ? 'bg-amber-100 text-amber-800 border border-amber-200'
                                        : 'bg-slate-100 text-slate-600 border border-slate-200'
                                    }`}>
                                    <Clock size={9} />
                                    {rHt.dwellDays}d at station
                                  </span>
                                </div>
                              )}
                            </div>
                          )}
                        </td>

                        {/* 5. Band Saw */}
                        <td className="py-3 px-3 align-top bg-yellow-50/30 border-r border-yellow-100">
                          {data.childInfo ? (
                            <div className="rounded border border-indigo-200 bg-indigo-50/60 p-2 text-center">
                              <span className="text-[10px] font-bold text-indigo-800 uppercase tracking-wider block">
                                Planned in Work order No
                              </span>
                              <span className="font-mono text-xs text-indigo-950 font-bold block mt-0.5">
                                {data.childInfo.master_wo_no}
                              </span>
                              <span className="text-[10px] text-indigo-600 block mt-0.5 font-medium">
                                WIP: 0 Nos
                              </span>
                            </div>
                          ) : rBandSaw?.isNotInRoute ? (
                            <div className="text-[11px] text-slate-400 italic text-center py-4 bg-slate-50/50 rounded-lg border border-dashed border-slate-200">
                              <div className="font-semibold text-slate-400">Not in Route</div>
                              <div className="text-[10px] text-slate-400 font-mono mt-0.5">WIP: 0 Nos</div>
                            </div>
                          ) : (Number(rRoll?.outMtr || 0) === 0 && Number(rBandSaw?.wipPcs || 0) === 0 && Number(rBandSaw?.divertedInMtr || 0) === 0 && Number(rBandSaw?.outPcs || 0) === 0) ? (
                            <div className="text-[10px] text-slate-400 italic text-center py-2 bg-slate-50/50 rounded border border-dashed border-slate-200">
                              Waiting Upstream
                              <div className="font-mono font-bold text-slate-500 mt-0.5">WIP: 0 Nos</div>
                            </div>
                          ) : (
                            <div className="space-y-1">
                              <div className="flex justify-between text-slate-600">
                                <span>Cut Output:</span>
                                <span className="font-mono font-bold text-emerald-700">{fmt(rBandSaw?.outPcs || 0)} Nos</span>
                              </div>

                              {Number(rBandSaw?.rejPcs || 0) > 0 && (
                                <div className="flex justify-between text-rose-600">
                                  <span>Rej:</span>
                                  <span className="font-mono">{fmt(rBandSaw?.rejPcs || 0)} Nos</span>
                                </div>
                              )}

                              <div className="flex justify-between pt-1 border-t border-yellow-200/60 text-yellow-950 font-bold">
                                <span>Saw WIP:</span>
                                <span className="font-mono">{fmt(rBandSaw?.wipPcs || 0)} Nos</span>
                              </div>

                              {Number(rBandSaw?.divertedInMtr || 0) > 0 && (
                                <div className="flex justify-between text-emerald-700 text-[10px]">
                                  <span>Div In:</span>
                                  <span className="font-mono font-bold">+{fmt(rBandSaw?.divertedInMtr, 'm')}</span>
                                </div>
                              )}
                              {Number(rBandSaw?.divertedOutMtr || 0) > 0 && (
                                <div className="flex justify-between text-amber-700 text-[10px]">
                                  <span>Div Out:</span>
                                  <span className="font-mono font-bold">-{fmt(rBandSaw?.divertedOutMtr, 'm')}</span>
                                </div>
                              )}

                              {Number(rBandSaw?.wipPcs || 0) > 0 && rBandSaw?.dwellDays !== undefined && (
                                <div className="mt-1 flex items-center justify-end">
                                  <span className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[9px] font-mono font-bold ${rBandSaw.agingSeverity === 'CRITICAL'
                                      ? 'bg-red-100 text-red-700 border border-red-200'
                                      : rBandSaw.agingSeverity === 'WARNING'
                                        ? 'bg-amber-100 text-amber-800 border border-amber-200'
                                        : 'bg-slate-100 text-slate-600 border border-slate-200'
                                    }`}>
                                    <Clock size={9} />
                                    {rBandSaw.dwellDays}d at station
                                  </span>
                                </div>
                              )}
                            </div>
                          )}
                        </td>

                        {/* 6. VDI / QC */}
                        <td className="py-3 px-3 align-top bg-purple-50/30 border-r border-purple-100">
                          {data.childInfo ? (
                            <div className="rounded border border-indigo-200 bg-indigo-50/60 p-2 text-center">
                              <span className="text-[10px] font-bold text-indigo-800 uppercase tracking-wider block">
                                Planned in Work order No
                              </span>
                              <span className="font-mono text-xs text-indigo-950 font-bold block mt-0.5">
                                {data.childInfo.master_wo_no}
                              </span>
                              <span className="text-[10px] text-indigo-600 block mt-0.5 font-medium">
                                WIP: 0 Nos
                              </span>
                            </div>
                          ) : rVdi?.isNotInRoute ? (
                            <div className="text-[11px] text-slate-400 italic text-center py-4 bg-slate-50/50 rounded-lg border border-dashed border-slate-200">
                              <div className="font-semibold text-slate-400">Not in Route</div>
                              <div className="text-[10px] text-slate-400 font-mono mt-0.5">WIP: 0 Nos</div>
                            </div>
                          ) : (Number(rRoll?.outMtr || 0) === 0 && Number(rVdi?.wipPcs || 0) === 0 && Number(rVdi?.divertedInMtr || 0) === 0 && Number(rVdi?.outPcs || 0) === 0) ? (
                            <div className="text-[10px] text-slate-400 italic text-center py-2 bg-slate-50/50 rounded border border-dashed border-slate-200">
                              Waiting Upstream
                              <div className="font-mono font-bold text-slate-500 mt-0.5">WIP: 0 Nos</div>
                            </div>
                          ) : (
                            <div className="space-y-1">
                              <div className="flex justify-between text-slate-600">
                                <span>VDI OK:</span>
                                <span className="font-mono font-bold text-emerald-700">{fmt(rVdi?.outPcs || 0)} Nos</span>
                              </div>

                              {Number(rVdi?.salvagePcs || 0) > 0 && (
                                <div className="flex justify-between text-amber-700">
                                  <span>Salvage:</span>
                                  <span className="font-mono font-bold text-amber-800">{fmt(rVdi?.salvagePcs || 0)} Nos</span>
                                </div>
                              )}

                              {Number(rVdi?.uninspectedPcs || 0) > 0 && Number(rVdi?.salvagePcs || 0) > 0 && (
                                <div className="flex justify-between text-slate-500 text-[10px]">
                                  <span>Uninspected:</span>
                                  <span className="font-mono">{fmt(rVdi?.uninspectedPcs || 0)} Nos</span>
                                </div>
                              )}

                              {Number(rVdi?.rejPcs || 0) > 0 && (
                                <div className="flex justify-between text-rose-600">
                                  <span>Rejection:</span>
                                  <span className="font-mono">{fmt(rVdi?.rejPcs || 0)} Nos</span>
                                </div>
                              )}

                              <div className="flex justify-between pt-1 border-t border-purple-200/60 text-purple-950 font-bold">
                                <span>VDI WIP:</span>
                                <span className="font-mono">{fmt(rVdi?.wipPcs || 0)} Nos</span>
                              </div>

                              {Number(rVdi?.divertedInMtr || 0) > 0 && (
                                <div className="flex justify-between text-emerald-700 text-[10px]">
                                  <span>Div In:</span>
                                  <span className="font-mono font-bold">+{fmt(rVdi?.divertedInMtr, 'm')}</span>
                                </div>
                              )}
                              {Number(rVdi?.divertedOutMtr || 0) > 0 && (
                                <div className="flex justify-between text-amber-700 text-[10px]">
                                  <span>Div Out:</span>
                                  <span className="font-mono font-bold">-{fmt(rVdi?.divertedOutMtr, 'm')}</span>
                                </div>
                              )}

                              {Number(rVdi?.wipPcs || 0) > 0 && rVdi?.dwellDays !== undefined && (
                                <div className="mt-1 flex items-center justify-end">
                                  <span className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[9px] font-mono font-bold ${rVdi.agingSeverity === 'CRITICAL'
                                      ? 'bg-red-100 text-red-700 border border-red-200'
                                      : rVdi.agingSeverity === 'WARNING'
                                        ? 'bg-amber-100 text-amber-800 border border-amber-200'
                                        : 'bg-slate-100 text-slate-600 border border-slate-200'
                                    }`}>
                                    <Clock size={9} />
                                    {rVdi.dwellDays}d at station
                                  </span>
                                </div>
                              )}
                            </div>
                          )}
                        </td>

                        {/* 5. Finishing Line */}
                        <td
                          onClick={() => {
                            setSelectedFinishingWo({
                              wo,
                              stagesData: data.stagesData,
                              isMaster: data.isMaster,
                              childInfo: data.childInfo,
                              qcItems: data.qcList || [],
                              finishingLogs: data.logs.filter((l) => l.stage_code === 'FINISHING'),
                            });
                          }}
                          className="py-3 px-3 align-top bg-emerald-50/30 border-r border-emerald-100 cursor-pointer hover:bg-emerald-100/60 hover:shadow-inner transition-colors group relative select-none"
                          title="Click to view VDI Inspected, VDI OK, VDI Salvage, VDI Rejection & Finishing Done breakdown"
                        >
                          <div className="space-y-1">
                            <div className="flex justify-between items-center text-slate-500 text-[11px]">
                              <span>Target:</span>
                              <div className="flex items-center gap-1">
                                <span className="font-mono font-bold text-slate-700">
                                  {isUomPcs
                                    ? `${fmt(rFin?.targetPcs ?? wo.ordered_qty)} ${wo.uom || 'PCS'}`
                                    : `${fmt(rFin?.targetMtr ?? wo.ordered_qty)} ${wo.uom || 'MTR'}`}
                                </span>
                                <span className="text-[9px] font-bold text-emerald-700 bg-emerald-100 px-1 py-0.2 rounded opacity-0 group-hover:opacity-100 transition-opacity flex items-center gap-0.5">
                                  QC <ArrowRight size={8} />
                                </span>
                              </div>
                            </div>

                            <div className="flex justify-between text-slate-600">
                              <span>Finished:</span>
                              <div className="text-right">
                                <span className="font-mono font-bold text-emerald-800 text-[13px]">{fmt(rFin?.outPcs || 0)} Nos</span>
                                {!isUomPcs && Number(rFin?.outMtr || 0) > 0 && (
                                  <div className="text-[10px] text-emerald-700 font-mono">
                                    {fmt(rFin?.outMtr || 0)} {wo.uom || 'MTR'}
                                  </div>
                                )}
                              </div>
                            </div>

                            {Number(rFin?.rejPcs || 0) > 0 && (
                              <div className="flex justify-between text-rose-600">
                                <span>Rej:</span>
                                <span className="font-mono">{fmt(rFin?.rejPcs || 0)} Nos</span>
                              </div>
                            )}

                            <div className="flex justify-between pt-1 border-t border-emerald-200/60 text-emerald-900 font-bold">
                              <span>Stock WIP:</span>
                              <span className="font-mono">{fmt(rFin?.wipPcs || 0)} Nos</span>
                            </div>

                            {Number(rFin?.divertedInMtr || 0) > 0 && (
                              <div className="flex justify-between text-emerald-700 text-[10px]">
                                <span>Div In:</span>
                                <span className="font-mono font-bold">+{fmt(rFin?.divertedInMtr, 'm')}</span>
                              </div>
                            )}
                            {Number(rFin?.divertedOutMtr || 0) > 0 && (
                              <div className="flex justify-between text-amber-700 text-[10px]">
                                <span>Div Out:</span>
                                <span className="font-mono font-bold">-{fmt(rFin?.divertedOutMtr, 'm')}</span>
                              </div>
                            )}

                            {Number(rFin?.wipPcs || 0) > 0 && rFin?.dwellDays !== undefined && (
                              <div className="mt-1 flex items-center justify-end">
                                <span className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[9px] font-mono font-bold ${rFin.agingSeverity === 'CRITICAL'
                                    ? 'bg-red-100 text-red-700 border border-red-200'
                                    : rFin.agingSeverity === 'WARNING'
                                      ? 'bg-amber-100 text-amber-800 border border-amber-200'
                                      : 'bg-slate-100 text-slate-600 border border-slate-200'
                                  }`}>
                                  <Clock size={9} />
                                  {rFin.dwellDays}d at station
                                </span>
                              </div>
                            )}
                          </div>
                        </td>

                        {/* Overall Completion & Yield */}
                        <td className="py-3 px-3 align-top text-right">
                          <div className="space-y-1.5">
                            <div>
                              <div className="flex justify-between text-[11px]">
                                <span className="text-slate-500">Completed:</span>
                                <span className="font-bold text-slate-900 font-mono">{data.completionPct}%</span>
                              </div>
                              <div className="w-full bg-slate-100 rounded-full h-1.5 mt-0.5 overflow-hidden">
                                <div
                                  className="bg-emerald-600 h-1.5 rounded-full transition-all"
                                  style={{ width: `${data.completionPct}%` }}
                                />
                              </div>
                            </div>

                            <div className="text-[11px] flex justify-between">
                              <span className="text-slate-500">Yield:</span>
                              <span className="font-bold font-mono text-indigo-700">{data.processYieldPct}%</span>
                            </div>

                            {data.totalRejPcs > 0 && (
                              <div className="text-[10px] text-rose-600 font-mono">
                                Total Scrap: {fmt(data.totalRejPcs)} Nos
                              </div>
                            )}
                          </div>
                        </td>
                      </tr>

                      {/* Expanded Child Work Orders Breakdown for Master Campaign */}
                      {expandedMasterChildren[wo.id] && data.masterInfo?.child_work_orders && data.masterInfo.child_work_orders.length > 0 && (
                        <tr className="bg-indigo-50/40 border-y-2 border-indigo-200">
                          <td colSpan={10} className="p-3.5">
                            <div className="rounded-xl border border-indigo-200 bg-white p-3.5 space-y-3 shadow-xs">
                              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-indigo-100 pb-2">
                                <div className="flex items-center gap-2">
                                  <span className="inline-flex items-center gap-1 rounded-md bg-indigo-600 px-2 py-0.5 text-[10px] font-bold text-white uppercase tracking-wider">
                                    <Crown size={11} className="text-amber-300" />
                                    Master Campaign
                                  </span>
                                  <span className="text-xs font-bold text-indigo-950">
                                    Linked Child Work Orders for Master WO #{wo.work_order_no} ({data.masterInfo.child_work_orders.length} Children)
                                  </span>
                                </div>
                                <button
                                  type="button"
                                  onClick={() => toggleMasterChildren(wo.id)}
                                  className="text-[11px] font-bold text-indigo-600 hover:text-indigo-900 cursor-pointer"
                                >
                                  Collapse Child Orders ▲
                                </button>
                              </div>

                              <div className="overflow-x-auto">
                                <table className="min-w-full text-xs">
                                  <thead className="bg-indigo-50/70 border-b border-indigo-200 text-slate-700 text-[10.5px] uppercase font-bold">
                                    <tr>
                                      <th className="py-2 px-3 text-left">Child Work Order &amp; Spec</th>
                                      <th className="py-2 px-3 text-center bg-blue-50/50 border-x border-blue-100 text-blue-900">
                                        1. Rolling
                                      </th>
                                      <th className="py-2 px-3 text-center bg-teal-50/50 border-r border-teal-100 text-teal-900">
                                        2. HTC (QC)
                                      </th>
                                      <th className="py-2 px-3 text-center bg-amber-50/50 border-r border-amber-100 text-amber-900">
                                        3. Hollow HT
                                      </th>
                                      <th className="py-2 px-3 text-center bg-indigo-50/50 border-r border-indigo-100 text-indigo-900">
                                        4. Draw Bench
                                      </th>
                                      <th className="py-2 px-3 text-center bg-orange-50/50 border-r border-orange-100 text-orange-900">
                                        5. Heat Treatment
                                      </th>
                                      <th className="py-2 px-3 text-center bg-yellow-50/50 border-r border-yellow-100 text-yellow-900">
                                        6. Band Saw
                                      </th>
                                      <th className="py-2 px-3 text-center bg-purple-50/50 border-r border-purple-100 text-purple-900">
                                        7. VDI / QC
                                      </th>
                                      <th className="py-2 px-3 text-center bg-emerald-50/50 border-r border-emerald-100 text-emerald-900">
                                        8. Finishing Line
                                      </th>
                                      <th className="py-2 px-3 text-right">Completion</th>
                                    </tr>
                                  </thead>
                                  <tbody className="divide-y divide-slate-100">
                                    {data.masterInfo.child_work_orders.map((child: any, cIdx: number) => {
                                      const childId = child.work_order_id || child.id;
                                      const childWoMatch = workOrders.find((w) => w.id === childId || w.work_order_no === child.work_order_no);
                                      const cData = childWoMatch ? getWoTrackingData(childWoMatch) : null;
                                      const cL1 = Number(child.l1 || childWoMatch?.l1 || 0);
                                      const cL2 = Number(child.l2 || childWoMatch?.l2 || 0);
                                      const cLenStr = cL1 > 0 && cL2 > 0 ? (cL1 === cL2 ? `${cL1}m` : `${cL1}-${cL2}m`) : cL1 > 0 ? `${cL1}m` : '6.0m';
                                      const childFin = cData?.stagesData?.find((s) => s.code === 'FINISHING');
                                      const childIsUomPcs = String(childWoMatch?.uom || child.uom || wo.uom || '').toUpperCase() === 'PCS';
                                      const childUom = childWoMatch?.uom || child.uom || (childIsUomPcs ? 'PCS' : 'MTR');
                                      const cTarget = childIsUomPcs
                                        ? (childFin?.targetPcs ?? Number(childWoMatch?.ordered_qty || childWoMatch?.ordered_qty_pcs || child.planned_pcs || child.total_order_pcs || 0))
                                        : (childFin?.targetMtr ?? Number(childWoMatch?.ordered_qty || childWoMatch?.ordered_qty_mtr || child.planned_mtr || child.total_order_mtr || 0));
                                      const cFinOutPcs = childFin?.outPcs || 0;
                                      const cFinOutMtr = childFin?.outMtr || 0;
                                      const cWipPcs = childFin?.wipPcs || 0;
                                      const cCompletionPct = cData?.completionPct || (cTarget > 0 ? Math.min(100, Math.round(((childIsUomPcs ? cFinOutPcs : cFinOutMtr) / cTarget) * 100)) : 0);

                                      return (
                                        <tr key={childId || cIdx} className="hover:bg-slate-50/70">
                                          <td className="py-2.5 px-3 align-top font-sans">
                                            <div className="flex items-center gap-1.5">
                                              <span className="text-slate-400">↳</span>
                                              <span className="font-mono font-bold text-slate-900 text-xs">WO #{child.work_order_no}</span>
                                              <span className="rounded bg-indigo-50 border border-indigo-200 px-1 py-0.2 text-[9.5px] font-bold text-indigo-700">
                                                Child Order
                                              </span>
                                            </div>
                                            <div className="text-[11px] text-slate-600 font-medium pl-3 truncate max-w-[200px]">
                                              {child.customer_name || childWoMatch?.customer_name || 'Standard'}
                                            </div>
                                            <div className="text-[10px] font-mono text-slate-500 pl-3">
                                              {child.size_od || childWoMatch?.size_od || wo.size_od} × {child.size_wt || childWoMatch?.size_wt || wo.size_wt} mm
                                              {' • '}Target: <strong className="text-amber-700">{cLenStr}</strong>
                                            </div>
                                            <div className="text-[10px] text-slate-400 pl-3">
                                              Ord: <strong className="text-slate-700 font-mono">{fmt(childWoMatch?.ordered_qty || child.planned_pcs || child.total_order_pcs || 0)} {childUom}</strong>
                                            </div>
                                          </td>

                                          <td className="py-2.5 px-3 text-center align-top bg-blue-50/20 border-x border-blue-100 text-[10px] text-slate-500 font-mono">
                                            <div className="rounded bg-blue-50/80 p-1 border border-blue-100">
                                              <span className="text-blue-900 font-semibold block">Bundled in Master</span>
                                              <span className="text-[9.5px] text-blue-700 block">#{wo.work_order_no}</span>
                                            </div>
                                          </td>

                                          <td className="py-2.5 px-3 text-center align-top bg-teal-50/20 border-r border-teal-100 text-[10px] text-slate-500 font-mono">
                                            <div className="rounded bg-teal-50/80 p-1 border border-teal-100">
                                              <span className="text-teal-900 font-semibold block">Bundled in Master</span>
                                              <span className="text-[9.5px] text-teal-700 block">#{wo.work_order_no}</span>
                                            </div>
                                          </td>

                                          <td className="py-2.5 px-3 text-center align-top bg-amber-50/20 border-r border-amber-100 text-[10px] text-slate-500 font-mono">
                                            <div className="rounded bg-amber-50/80 p-1 border border-amber-100">
                                              <span className="text-amber-900 font-semibold block">Bundled in Master</span>
                                              <span className="text-[9.5px] text-amber-700 block">#{wo.work_order_no}</span>
                                            </div>
                                          </td>

                                          <td className="py-2.5 px-3 text-center align-top bg-indigo-50/20 border-r border-indigo-100 text-[10px] text-slate-500 font-mono">
                                            <div className="rounded bg-indigo-50/80 p-1 border border-indigo-100">
                                              <span className="text-indigo-900 font-semibold block">Bundled in Master</span>
                                              <span className="text-[9.5px] text-indigo-700 block">#{wo.work_order_no}</span>
                                            </div>
                                          </td>

                                          <td className="py-2.5 px-3 text-center align-top bg-orange-50/20 border-r border-orange-100 text-[10px] text-slate-500 font-mono">
                                            <div className="rounded bg-orange-50/80 p-1 border border-orange-100">
                                              <span className="text-orange-900 font-semibold block">Bundled in Master</span>
                                              <span className="text-[9.5px] text-orange-700 block">#{wo.work_order_no}</span>
                                            </div>
                                          </td>

                                          <td className="py-2.5 px-3 text-center align-top bg-yellow-50/20 border-r border-yellow-100 text-[10px] text-slate-500 font-mono">
                                            <div className="rounded bg-yellow-50/80 p-1 border border-yellow-100">
                                              <span className="text-yellow-900 font-semibold block">Bundled in Master</span>
                                              <span className="text-[9.5px] text-yellow-700 block">#{wo.work_order_no}</span>
                                            </div>
                                          </td>

                                          <td className="py-2.5 px-3 text-center align-top bg-purple-50/20 border-r border-purple-100 text-[10px] text-slate-500 font-mono">
                                            <div className="rounded bg-purple-50/80 p-1 border border-purple-100">
                                              <span className="text-purple-900 font-semibold block">Bundled in Master</span>
                                              <span className="text-[9.5px] text-purple-700 block">#{wo.work_order_no}</span>
                                            </div>
                                          </td>

                                          <td className="py-2.5 px-3 align-top bg-emerald-50/20 border-r border-emerald-100 text-xs">
                                            <div className="space-y-0.5 text-right font-mono">
                                              <div className="flex justify-between text-[10.5px]">
                                                <span className="text-slate-500 font-sans">Target:</span>
                                                <span className="font-bold text-slate-700">{fmt(cTarget)} {childUom}</span>
                                              </div>
                                              <div className="flex justify-between text-[10.5px]">
                                                <span className="text-slate-600 font-sans">Finished:</span>
                                                <div>
                                                  <span className="font-bold text-emerald-800">{fmt(cFinOutPcs)} Nos</span>
                                                  {!childIsUomPcs && cFinOutMtr > 0 && (
                                                    <div className="text-[9.5px] text-emerald-700 font-mono">
                                                      {fmt(cFinOutMtr)} {childUom}
                                                    </div>
                                                  )}
                                                </div>
                                              </div>
                                              <div className="flex justify-between text-[10px] text-emerald-900 pt-0.5 border-t border-emerald-200">
                                                <span className="font-sans">Stock WIP:</span>
                                                <span className="font-bold">{fmt(cWipPcs)} Nos</span>
                                              </div>
                                            </div>
                                          </td>

                                          <td className="py-2.5 px-3 align-top text-right font-mono">
                                            <div className="space-y-1">
                                              <div className="flex justify-between text-[10.5px]">
                                                <span className="text-slate-500 font-sans">Done:</span>
                                                <span className="font-bold text-slate-900">{cCompletionPct}%</span>
                                              </div>
                                              <div className="w-full bg-slate-100 rounded-full h-1.5 overflow-hidden">
                                                <div
                                                  className="bg-emerald-600 h-1.5 rounded-full transition-all"
                                                  style={{ width: `${cCompletionPct}%` }}
                                                />
                                              </div>
                                              {childWoMatch && (
                                                <button
                                                  type="button"
                                                  onClick={() => setFilterWo(child.work_order_no)}
                                                  className="text-[9.5px] text-blue-600 hover:text-blue-800 font-sans underline cursor-pointer"
                                                >
                                                  Filter to this WO
                                                </button>
                                              )}
                                            </div>
                                          </td>
                                        </tr>
                                      );
                                    })}
                                  </tbody>
                                </table>
                              </div>
                            </div>
                          </td>
                        </tr>
                      )}

                      {/* Expanded Production History Rows */}
                      {isExpanded && (
                        <tr className="bg-slate-50/80 border-b border-slate-200">
                          <td colSpan={10} className="p-3">
                            <div className="rounded-lg border border-slate-200 bg-white p-3 space-y-2 shadow-2xs">
                              <div className="flex items-center justify-between border-b border-slate-100 pb-1.5">
                                <span className="text-xs font-bold text-slate-800 uppercase tracking-wider flex items-center gap-1.5">
                                  <Clock size={13} className="text-blue-600" />
                                  Shift Production Log History for {wo.work_order_no}
                                </span>
                                <button
                                  type="button"
                                  onClick={() => toggleWo(wo.id)}
                                  className="text-[11px] font-semibold text-slate-500 hover:text-slate-900 cursor-pointer"
                                >
                                  Close History
                                </button>
                              </div>

                              <div className="overflow-x-auto">
                                <table className="min-w-full text-[11px]">
                                  <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                                    <tr>
                                      <th className="py-1.5 px-2 text-left font-semibold">Date & Shift</th>
                                      <th className="py-1.5 px-2 text-left font-semibold">Stage</th>
                                      <th className="py-1.5 px-2 text-left font-semibold">Heat / Lot</th>
                                      <th className="py-1.5 px-2 text-right font-semibold">Output</th>
                                      <th className="py-1.5 px-2 text-right font-semibold">Rejection</th>
                                      <th className="py-1.5 px-2 text-right font-semibold">HTC OK</th>
                                      <th className="py-1.5 px-2 text-left font-semibold">Operator</th>
                                      <th className="py-1.5 px-2 text-left font-semibold">Remarks</th>
                                    </tr>
                                  </thead>
                                  <tbody className="divide-y divide-slate-100 font-mono">
                                    {data.logs.map((log) => {
                                      const isMh = log.stage_code === 'ROLLING' || log.stage_code === 'HOT_ROLLING' || log.stage_code === 'HTC' || log.stage_code === 'HOLLOW_HEAT_TREATMENT';
                                      const mhLen = (data.plan?.mh_l1 && data.plan?.mh_l2 ? (data.plan.mh_l1 + data.plan.mh_l2) / 2 : data.plan?.mh_l1 || data.plan?.mh_l2) || data.avgLen;
                                      const effLen = isMh && mhLen > 0 ? mhLen : (data.avgLen > 0 ? data.avgLen : 6.0);
                                      const { pcs: logRemarksPcs, rejPcs: logRemarksRejPcs } = extractPcsFromRemarks(log.remarks);
                                      const outPcs = log.output_pcs > 0 ? log.output_pcs : (logRemarksPcs || (effLen > 0 && log.output_qty > 0 ? Math.round(log.output_qty / effLen) : 0));
                                      const rejPcs = log.rejection_pcs > 0 ? log.rejection_pcs : (logRemarksRejPcs || (effLen > 0 && log.rejection_qty > 0 ? Math.round(log.rejection_qty / effLen) : 0));
                                      const htcPcs = Number(log.htc_ok_pcs || 0) > 0
                                        ? Number(log.htc_ok_pcs)
                                        : (Number(log.htc_ok_qty || log.htc_ok || 0) > 0
                                          ? (logRemarksPcs ? Math.max(0, logRemarksPcs - (rejPcs || 0)) : (effLen > 0 ? Math.round(Number(log.htc_ok_qty || log.htc_ok || 0) / effLen) : 0))
                                          : 0);

                                      return (
                                        <tr key={log.id} className="hover:bg-slate-50/60">
                                          <td className="py-1.5 px-2 text-slate-800 font-sans">
                                            {log.shift_date} {log.shift ? `(${log.shift})` : ''}
                                          </td>
                                          <td className="py-1.5 px-2 text-slate-900 font-sans font-medium">
                                            {log.stage_name}
                                          </td>
                                          <td className="py-1.5 px-2 text-slate-600">
                                            {log.heat_no || '—'} / {log.lot_no || '—'}
                                          </td>
                                          <td className="py-1.5 px-2 text-right font-bold text-emerald-700">
                                            {fmt(outPcs)} Nos
                                            {log.output_qty > 0 && (
                                              <span className="text-[10px] text-slate-400 font-normal ml-1 font-sans">
                                                ({fmt(log.output_qty)}m)
                                              </span>
                                            )}
                                          </td>
                                          <td className="py-1.5 px-2 text-right text-rose-600">
                                            {rejPcs > 0 ? `${fmt(rejPcs)} Nos` : '0'}
                                          </td>
                                          <td className="py-1.5 px-2 text-right text-indigo-700 font-semibold">
                                            {htcPcs > 0 ? `${fmt(htcPcs)} Nos` : '—'}
                                          </td>
                                          <td className="py-1.5 px-2 text-slate-600 font-sans">
                                            {log.operator_name || '—'}
                                          </td>
                                          <td className="py-1.5 px-2 text-slate-500 font-sans truncate max-w-[200px]">
                                            {log.remarks || '—'}
                                          </td>
                                        </tr>
                                      );
                                    })}
                                  </tbody>
                                </table>
                              </div>
                            </div>
                          </td>
                        </tr>
                      )}
                    </React.Fragment>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>
      </div>

      {/* QC & Finishing Breakdown Modal (Requirement 5) */}
      {selectedFinishingWo && (
        <FinishingQcModal
          data={selectedFinishingWo}
          onClose={() => setSelectedFinishingWo(null)}
        />
      )}
    </div>
  );
}

interface FinishingQcModalProps {
  data: {
    wo: WorkOrder;
    stagesData: StageTrackingMetric[];
    isMaster: boolean;
    childInfo?: any;
    qcItems: any[];
    finishingLogs: ProductionLog[];
  };
  onClose: () => void;
}

function FinishingQcModal({ data, onClose }: FinishingQcModalProps) {
  const { wo, childInfo, isMaster, qcItems, finishingLogs } = data;
  const od = Number(wo.size_od || 0);
  const wt = Number(wo.size_wt || 0);
  const l1 = Number(wo.l1 || 6);
  const l2 = Number(wo.l2 || 6.5);
  const avgLen = l1 > 0 && l2 > 0 ? (l1 + l2) / 2 : l1 || 6.25;

  // VDI QC Totals
  const totalInspectedPcs = qcItems.reduce((sum: number, q: any) => sum + Number(q.inspected_pcs || 0), 0);
  const totalInspectedMtr = qcItems.reduce((sum: number, q: any) => sum + Number(q.inspected_mtr || 0), 0);
  const totalInspectedMt = qcItems.reduce((sum: number, q: any) => sum + Number(q.inspected_mt || 0), 0) || mtFromMtr(totalInspectedMtr, od, wt);

  const totalVdiOkPcs = qcItems.reduce((sum: number, q: any) => sum + Number(q.vdi_ok_pcs || 0), 0);
  const totalVdiOkMtr = qcItems.reduce((sum: number, q: any) => sum + Number(q.vdi_ok_mtr || 0), 0);
  const totalVdiOkMt = qcItems.reduce((sum: number, q: any) => sum + Number(q.vdi_ok_mt || 0), 0) || mtFromMtr(totalVdiOkMtr, od, wt);

  const totalVdiSalvagePcs = qcItems.reduce((sum: number, q: any) => sum + Number(q.vdi_salvage_pcs || 0), 0);
  const totalVdiSalvageMtr = qcItems.reduce((sum: number, q: any) => sum + Number(q.vdi_salvage_mtr || 0), 0);
  const totalVdiSalvageMt = qcItems.reduce((sum: number, q: any) => sum + Number(q.vdi_salvage_mt || 0), 0) || mtFromMtr(totalVdiSalvageMtr, od, wt);

  const totalVdiRejPcs = qcItems.reduce((sum: number, q: any) => sum + Number(q.vdi_rejection_pcs || 0), 0);
  const totalVdiRejMtr = qcItems.reduce((sum: number, q: any) => sum + Number(q.vdi_rejection_mtr || 0), 0);
  const totalVdiRejMt = qcItems.reduce((sum: number, q: any) => sum + Number(q.vdi_rejection_mt || 0), 0) || mtFromMtr(totalVdiRejMtr, od, wt);

  // Finishing Production Totals
  const finishingDonePcs = finishingLogs.reduce((sum: number, l: any) => sum + Number(l.output_pcs || 0), 0);
  const finishingDoneMtr = finishingLogs.reduce((sum: number, l: any) => sum + Number(l.output_qty || 0), 0);
  const finishingDoneMt = mtFromMtr(finishingDoneMtr, od, wt);

  const finishingRejPcs = finishingLogs.reduce((sum: number, l: any) => sum + Number(l.rejection_pcs || 0), 0);
  const finishingRejMtr = finishingLogs.reduce((sum: number, l: any) => sum + Number(l.rejection_qty || 0), 0);

  // Approved for Finishing (Strictly VDI OK)
  const totalPassedPcs = totalVdiOkPcs;
  const totalPassedMt = totalVdiOkMt;

  // Finishing diversions if any
  const rFin = data.stagesData.find((s) => s.code === 'FINISHING');
  const divInMtr = Number(rFin?.divertedInMtr || 0);
  const divOutMtr = Number(rFin?.divertedOutMtr || 0);
  const divInPcs = avgLen > 0 ? Math.round(divInMtr / avgLen) : 0;
  const divOutPcs = avgLen > 0 ? Math.round(divOutMtr / avgLen) : 0;

  // Current WIP Available in Finishing
  const finishingWipPcs = Math.max(0, totalPassedPcs + divInPcs - finishingDonePcs - finishingRejPcs - divOutPcs);
  const finishingWipMtr = avgLen > 0 ? Number((finishingWipPcs * avgLen).toFixed(3)) : 0;
  const finishingWipMt = mtFromMtr(finishingWipMtr, od, wt);

  // Flatten all salvage reasons across QC inspection entries
  const allSalvageReasons: { reason: string; pcs: number; mt: number; description?: string }[] = [];
  qcItems.forEach((q: any) => {
    if (Array.isArray(q.salvage_reasons)) {
      q.salvage_reasons.forEach((sr: any) => {
        allSalvageReasons.push({
          reason: sr.reason || 'General Defect',
          pcs: Number(sr.pcs || 0),
          mt: Number(sr.mt || 0),
          description: sr.description || '',
        });
      });
    }
  });

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-sm flex items-center justify-center p-4 overflow-y-auto animate-in fade-in duration-150">
      <div className="bg-white rounded-2xl shadow-2xl border border-slate-200 w-full max-w-4xl overflow-hidden my-8">
        {/* Modal Header */}
        <div className="bg-gradient-to-r from-slate-900 via-slate-800 to-indigo-950 text-white p-5 flex items-start justify-between">
          <div>
            <div className="flex items-center gap-2.5 flex-wrap">
              <span className="bg-emerald-500/20 text-emerald-300 border border-emerald-500/40 text-xs px-2.5 py-0.5 rounded-full font-bold uppercase tracking-wider">
                QC / VDI Breakdown
              </span>
              <h2 className="text-xl font-bold font-mono tracking-tight text-white">
                {wo.work_order_no}
              </h2>
              {isMaster && (
                <span className="bg-indigo-500/30 text-indigo-200 border border-indigo-400/40 text-xs px-2 py-0.5 rounded-full font-semibold">
                  Master Campaign
                </span>
              )}
              {childInfo && (
                <span className="bg-amber-500/30 text-amber-200 border border-amber-400/40 text-xs px-2 py-0.5 rounded-full font-semibold">
                  Child of {childInfo.master_wo_no}
                </span>
              )}
            </div>
            <div className="text-slate-300 text-sm mt-1 flex flex-wrap items-center gap-x-3 gap-y-1">
              <span>Customer: <strong className="text-white">{wo.customer_name || '—'}</strong></span>
              <span>·</span>
              <span>Grade: <strong className="text-white">{wo.grade || '—'}</strong></span>
              <span>·</span>
              <span>Size: <strong className="text-white font-mono">{od} × {wt} mm</strong></span>
              <span>·</span>
              <span>Length: <strong className="text-white font-mono">{l1} - {l2} m</strong></span>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-white transition cursor-pointer"
          >
            <X size={20} />
          </button>
        </div>

        <div className="p-6 space-y-6 max-h-[calc(85vh-120px)] overflow-y-auto">
          {/* 5 Primary Highlighted Metric Cards (Requirement 5) */}
          <div>
            <div className="text-xs font-bold text-slate-500 uppercase tracking-wider mb-3">
              Quality Inspection & Finishing Metrics
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-5 gap-3">
              {/* 1. VDI Inspected */}
              <div className="bg-blue-50/80 border border-blue-200 rounded-xl p-3.5 flex flex-col justify-between">
                <div className="flex items-center justify-between text-blue-900 mb-1">
                  <span className="text-xs font-bold uppercase tracking-wider">VDI Inspected</span>
                  <ClipboardCheck size={16} className="text-blue-600" />
                </div>
                <div>
                  <div className="text-2xl font-extrabold font-mono text-blue-950">
                    {fmt(totalInspectedPcs)} <span className="text-sm font-semibold font-sans text-blue-700">Nos</span>
                  </div>
                  <div className="text-xs font-medium text-blue-800 mt-0.5">
                    {fmt(totalInspectedMt)} MT
                  </div>
                  <div className="text-[11px] text-blue-600/80 font-mono">
                    {fmt(totalInspectedMtr)} Mtr
                  </div>
                </div>
              </div>

              {/* 2. VDI OK */}
              <div className="bg-emerald-50/80 border border-emerald-200 rounded-xl p-3.5 flex flex-col justify-between">
                <div className="flex items-center justify-between text-emerald-900 mb-1">
                  <span className="text-xs font-bold uppercase tracking-wider">VDI OK</span>
                  <CheckCircle2 size={16} className="text-emerald-600" />
                </div>
                <div>
                  <div className="text-2xl font-extrabold font-mono text-emerald-950">
                    {fmt(totalVdiOkPcs)} <span className="text-sm font-semibold font-sans text-emerald-700">Nos</span>
                  </div>
                  <div className="text-xs font-medium text-emerald-800 mt-0.5">
                    {fmt(totalVdiOkMt)} MT
                  </div>
                  <div className="text-[11px] text-emerald-600/80 font-mono">
                    {fmt(totalVdiOkMtr)} Mtr
                  </div>
                </div>
              </div>

              {/* 3. VDI Salvage */}
              <div className="bg-amber-50/80 border border-amber-200 rounded-xl p-3.5 flex flex-col justify-between">
                <div className="flex items-center justify-between text-amber-900 mb-1">
                  <span className="text-xs font-bold uppercase tracking-wider">VDI Salvage</span>
                  <AlertTriangle size={16} className="text-amber-600" />
                </div>
                <div>
                  <div className="text-2xl font-extrabold font-mono text-amber-950">
                    {fmt(totalVdiSalvagePcs)} <span className="text-sm font-semibold font-sans text-amber-700">Nos</span>
                  </div>
                  <div className="text-xs font-medium text-amber-800 mt-0.5">
                    {fmt(totalVdiSalvageMt)} MT
                  </div>
                  <div className="text-[11px] text-amber-600/80 font-mono">
                    {fmt(totalVdiSalvageMtr)} Mtr
                  </div>
                </div>
              </div>

              {/* 4. VDI Rejection */}
              <div className="bg-rose-50/80 border border-rose-200 rounded-xl p-3.5 flex flex-col justify-between">
                <div className="flex items-center justify-between text-rose-900 mb-1">
                  <span className="text-xs font-bold uppercase tracking-wider">VDI Rejection</span>
                  <XCircle size={16} className="text-rose-600" />
                </div>
                <div>
                  <div className="text-2xl font-extrabold font-mono text-rose-950">
                    {fmt(totalVdiRejPcs)} <span className="text-sm font-semibold font-sans text-rose-700">Nos</span>
                  </div>
                  <div className="text-xs font-medium text-rose-800 mt-0.5">
                    {fmt(totalVdiRejMt)} MT
                  </div>
                  <div className="text-[11px] text-rose-600/80 font-mono">
                    {fmt(totalVdiRejMtr)} Mtr
                  </div>
                </div>
              </div>

              {/* 5. Finishing Done */}
              <div className="bg-emerald-50/60 border border-emerald-200 rounded-xl p-3.5 flex flex-col justify-between">
                <div className="flex items-center justify-between text-emerald-900 mb-1">
                  <span className="text-xs font-bold uppercase tracking-wider">Finishing Done</span>
                  <PackageCheck size={16} className="text-emerald-600" />
                </div>
                <div>
                  <div className="text-2xl font-extrabold font-mono text-emerald-950">
                    {fmt(finishingDonePcs)} <span className="text-sm font-semibold font-sans text-emerald-700">Nos</span>
                  </div>
                  <div className="text-xs font-medium text-emerald-800 mt-0.5">
                    {fmt(finishingDoneMt)} MT
                  </div>
                  <div className="text-xs text-emerald-600/90 font-mono">
                    {fmt(finishingDoneMtr)} Mtr
                  </div>
                </div>
              </div>
            </div>
          </div>

          {/* Flow Balance Summary (VDI OK + Salvage -> Finishing Done -> Stock WIP) */}
          <div className="bg-slate-50 rounded-xl p-4 border border-slate-200">
            <div className="flex flex-wrap items-center justify-between gap-4 text-xs">
              <div className="flex items-center gap-3">
                <div className="font-semibold text-slate-700">Finishing Input Allowed:</div>
                <div className="font-mono font-bold text-slate-900 bg-white px-2.5 py-1 rounded-lg border border-slate-200">
                  {fmt(totalPassedPcs)} Nos ({fmt(totalPassedMt)} MT)
                  <span className="text-[10px] text-slate-500 font-normal ml-1">(VDI OK)</span>
                </div>
              </div>
              <div className="flex items-center gap-3">
                <div className="font-semibold text-slate-700">Remaining Finishing WIP:</div>
                <div className={`font-mono font-bold px-2.5 py-1 rounded-lg border ${finishingWipPcs > 0
                    ? 'bg-emerald-50 text-emerald-900 border-emerald-200'
                    : 'bg-slate-100 text-slate-600 border-slate-200'
                  }`}>
                  {fmt(finishingWipPcs)} Nos ({fmt(finishingWipMt)} MT)
                </div>
              </div>
              {finishingRejPcs > 0 && (
                <div className="flex items-center gap-3">
                  <div className="font-semibold text-rose-700">Finishing Line Rejection:</div>
                  <div className="font-mono font-bold text-rose-900 bg-rose-50 px-2 py-0.5 rounded border border-rose-200">
                    {fmt(finishingRejPcs)} Nos
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* Salvage Reasons Breakdown */}
          <div>
            <div className="flex items-center justify-between mb-2">
              <div className="text-xs font-bold text-slate-700 uppercase tracking-wider flex items-center gap-1.5">
                <AlertTriangle size={14} className="text-amber-500" />
                Itemized Salvage Reasons Breakdown
              </div>
              <span className="text-xs text-slate-500 font-mono">
                Total Salvage: <strong>{fmt(totalVdiSalvagePcs)} Nos</strong> ({fmt(totalVdiSalvageMt)} MT)
              </span>
            </div>

            {allSalvageReasons.length === 0 ? (
              <div className="p-4 bg-slate-50 rounded-xl border border-dashed border-slate-200 text-center text-slate-500 text-xs">
                No salvage defects recorded for this work order.
              </div>
            ) : (
              <div className="border border-slate-200 rounded-xl overflow-hidden shadow-sm">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-100/90 text-slate-700 font-semibold border-b border-slate-200">
                    <tr>
                      <th className="py-2 px-3">Defect Reason</th>
                      <th className="py-2 px-3 text-right">Quantity (Nos)</th>
                      <th className="py-2 px-3 text-right">Weight (MT)</th>
                      <th className="py-2 px-3">Notes / Description</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {allSalvageReasons.map((sr, idx) => (
                      <tr key={idx} className="hover:bg-slate-50/70">
                        <td className="py-2 px-3 font-medium text-slate-800">
                          <span className="inline-block w-2 h-2 rounded-full bg-amber-500 mr-2" />
                          {sr.reason}
                        </td>
                        <td className="py-2 px-3 text-right font-mono font-bold text-amber-900">
                          {fmt(sr.pcs)} Nos
                        </td>
                        <td className="py-2 px-3 text-right font-mono text-slate-600">
                          {fmt(sr.mt)} MT
                        </td>
                        <td className="py-2 px-3 text-slate-500 italic">
                          {sr.description || '—'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {/* Logged QC Inspection Entries */}
          <div>
            <div className="flex items-center justify-between mb-2">
              <div className="text-xs font-bold text-slate-700 uppercase tracking-wider flex items-center gap-1.5">
                <ClipboardCheck size={14} className="text-blue-600" />
                QC / VDI Inspection History ({qcItems.length} Logged Entries)
              </div>
              <Link
                href="/qc"
                className="text-xs font-bold text-indigo-600 hover:text-indigo-800 flex items-center gap-1 hover:underline"
              >
                Open QC Form <ExternalLink size={12} />
              </Link>
            </div>

            {qcItems.length === 0 ? (
              <div className="p-4 bg-amber-50 rounded-xl border border-amber-200 text-amber-900 text-xs flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <AlertCircle size={16} className="text-amber-600 flex-shrink-0" />
                  <span>No QC / VDI inspections logged yet for this work order. Heat Treatment OK stock must be inspected in the QC form before it becomes available in Finishing.</span>
                </div>
                <Link
                  href="/qc"
                  className="ml-3 bg-amber-600 hover:bg-amber-700 text-white font-semibold px-3 py-1.5 rounded-lg transition text-xs whitespace-nowrap"
                >
                  Enter QC Inspection
                </Link>
              </div>
            ) : (
              <div className="border border-slate-200 rounded-xl overflow-hidden shadow-sm">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-100/90 text-slate-700 font-semibold border-b border-slate-200">
                    <tr>
                      <th className="py-2 px-3">Date</th>
                      <th className="py-2 px-3 text-right">Inspected Nos</th>
                      <th className="py-2 px-3 text-right text-emerald-700">VDI OK Nos</th>
                      <th className="py-2 px-3 text-right text-amber-700">Salvage Nos</th>
                      <th className="py-2 px-3 text-right text-rose-700">Rejection Nos</th>
                      <th className="py-2 px-3">Inspector</th>
                      <th className="py-2 px-3">Remarks</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {qcItems.map((q: any) => (
                      <tr key={q.id} className="hover:bg-slate-50/70">
                        <td className="py-2 px-3 font-mono text-slate-700">
                          {q.inspection_date || '—'}
                        </td>
                        <td className="py-2 px-3 text-right font-mono font-bold text-blue-900">
                          {fmt(q.inspected_pcs || 0)} Nos
                        </td>
                        <td className="py-2 px-3 text-right font-mono font-bold text-emerald-700">
                          {fmt(q.vdi_ok_pcs || 0)} Nos
                        </td>
                        <td className="py-2 px-3 text-right font-mono font-bold text-amber-700">
                          {fmt(q.vdi_salvage_pcs || 0)} Nos
                        </td>
                        <td className="py-2 px-3 text-right font-mono font-bold text-rose-700">
                          {fmt(q.vdi_rejection_pcs || 0)} Nos
                        </td>
                        <td className="py-2 px-3 text-slate-600">
                          {q.inspected_by || q.created_by || '—'}
                        </td>
                        <td className="py-2 px-3 text-slate-500 truncate max-w-[180px]">
                          {q.remarks || '—'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>

        {/* Modal Footer */}
        <div className="bg-slate-50 border-t border-slate-200 p-4 flex items-center justify-between">
          <span className="text-xs text-slate-500">
            Clicking the Finishing Line field opens this detailed VDI & Finishing view.
          </span>
          <Button
            variant="outline"
            onClick={onClose}
            className="px-5 cursor-pointer"
          >
            Close
          </Button>
        </div>
      </div>
    </div>
  );
}
