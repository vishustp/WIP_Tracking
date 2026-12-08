'use client';

import React, { useState, useEffect, useMemo, useCallback } from 'react';
import { exportSheetsToExcel } from '@/lib/excelUtils';
import { createClient } from '@/lib/supabase/client';
import { fmt, n, mtFromMtr, extractBandSawCutsFromRemarks, extractPcsFromRemarks, parseDiversionStages, isHollowBankOrder, HOLLOW_BANK_WO_ID } from '@/lib/productionUtils';
import { getCurrentAppUser } from '@/lib/users/client';
import { isUserAuthorizedForQc } from '@/lib/permissions';
import type { AppUserProfile } from '@/lib/users/types';
import type { QcInspection, SalvageReasonItem, QcQueueItem, QcSalvageQueueItem, WorkOrder, ProductionLog } from '@/types';
import {
  ClipboardCheck, Search, Plus, Trash2, Edit2, AlertCircle, CheckCircle2,
  ShieldCheck, Lock, RefreshCw, X, Filter, Layers, ArrowRight, Info, Check,
  Wrench, ArrowRightLeft, GitFork, AlertTriangle, FileSpreadsheet
} from 'lucide-react';
import { toast } from 'sonner';
import { SearchableSelect } from '@/components/ui/SearchableSelect';
import { WorkOrderSelect } from '@/components/ui/WorkOrderSelect';

const DEFAULT_SALVAGE_REASONS = [
  'Bend / Str Mark / OD Wave',
  'OD, ID Dent / Pitting / Mechanical Mark',
  'OD, WT, Length Variation',
  'End / Point Uncut/ Sink Required',
  'Bevel Not OK/Taper Cut',
  'Crack Detected',
  'OD, ID Chattering / Line',
  'OD, ID Spiral/ Lamination/ Chipping ',
  'Grade Mix',
  'Other / Custom Defect'
];

function getCurrentDateStr(): string {
  const d = new Date();
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export default function QcInspectionClient() {
  const supabase = createClient();

  // Current user & permissions
  const [currentUser, setCurrentUser] = useState<AppUserProfile | null>(null);
  const [loadingUser, setLoadingUser] = useState(true);

  // Data states
  const [workOrders, setWorkOrders] = useState<WorkOrder[]>([]);
  const [productionLogs, setProductionLogs] = useState<ProductionLog[]>([]);
  const [qcInspections, setQcInspections] = useState<QcInspection[]>([]);
  const [stages, setStages] = useState<{ id: string; stage_code: string; stage_name: string }[]>([]);
  const [routes, setRoutes] = useState<{ id: string; route_code: string; route_name: string }[]>([]);
  const [rollingPlans, setRollingPlans] = useState<any[]>([]);
  const [diversionPlans, setDiversionPlans] = useState<any[]>([]);
  const [hollowBankInventory, setHollowBankInventory] = useState<any[]>([]);
  const [serverVdiRows, setServerVdiRows] = useState<any[] | null>(null);
  const [serverSalvageRows, setServerSalvageRows] = useState<any[] | null>(null);
  const [loading, setLoading] = useState(true);

  // Search & Filter
  const [queueSearch, setQueueSearch] = useState('');
  const [salvageSearch, setSalvageSearch] = useState('');
  const [historySearch, setHistorySearch] = useState('');
  const [activeTab, setActiveTab] = useState<'queue' | 'salvage' | 'history'>('queue');
  const [historyFromDate, setHistoryFromDate] = useState('');
  const [historyToDate, setHistoryToDate] = useState('');

  // Modal / Drawer state for recording or editing an inspection
  const [modalOpen, setModalOpen] = useState(false);
  const [editingInspection, setEditingInspection] = useState<QcInspection | null>(null);
  const [selectedQueueItem, setSelectedQueueItem] = useState<QcQueueItem | null>(null);
  const [targetWorkOrderId, setTargetWorkOrderId] = useState<string>('');

  // Form inputs
  const [formDate, setFormDate] = useState(() => getCurrentDateStr());
  const [inspectedPcs, setInspectedPcs] = useState('');
  const [vdiOkPcs, setVdiOkPcs] = useState('');
  const [vdiSalvagePcs, setVdiSalvagePcs] = useState('');
  const [vdiRejectionPcs, setVdiRejectionPcs] = useState('');
  const [salvageReasons, setSalvageReasons] = useState<SalvageReasonItem[]>([]);
  const [remarks, setRemarks] = useState('');
  const [formHeatLotNo, setFormHeatLotNo] = useState('');
  const [saving, setSaving] = useState(false);
  const [exportingExcel, setExportingExcel] = useState(false);

  // Delete modal state
  const [deleteTarget, setDeleteTarget] = useState<QcInspection | null>(null);
  const [deleting, setDeleting] = useState(false);

  // --- Post-Rework Processing Modal State ---
  const [reworkModalOpen, setReworkModalOpen] = useState(false);
  const [reworkTargetWo, setReworkTargetWo] = useState<QcSalvageQueueItem | null>(null);
  const [reworkTargetInspection, setReworkTargetInspection] = useState<QcInspection | null>(null);
  const [reworkDate, setReworkDate] = useState(() => getCurrentDateStr());
  const [reworkVdiOkPcs, setReworkVdiOkPcs] = useState('');
  const [reworkDivertedPcs, setReworkDivertedPcs] = useState('');
  const [reworkTargetWoId, setReworkTargetWoId] = useState('');
  const [reworkDiversionReason, setReworkDiversionReason] = useState('');
  const [reworkRejectionPcs, setReworkRejectionPcs] = useState('');
  const [reworkRemarks, setReworkRemarks] = useState('');
  const [reworkSaving, setReworkSaving] = useState(false);

  // Load current user profile
  useEffect(() => {
    async function loadUser() {
      try {
        const u = await getCurrentAppUser();
        setCurrentUser(u);
      } catch (err) {
        console.error('Failed to load user in QC client', err);
      } finally {
        setLoadingUser(false);
      }
    }
    loadUser();
  }, []);

  const canModify = useMemo(() => isUserAuthorizedForQc(currentUser), [currentUser]);

  // Load all required dataset
  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const fetchAllLogs = async () => {
        const all: ProductionLog[] = [];
        let from = 0;
        const PAGE_SIZE = 1000;
        while (true) {
          const { data, error } = await supabase
            .from('production_logs')
            .select('*')
            .order('created_at', { ascending: false })
            .range(from, from + PAGE_SIZE - 1);
          if (error || !data || data.length === 0) break;
          all.push(...(data as ProductionLog[]));
          if (data.length < PAGE_SIZE) break;
          from += PAGE_SIZE;
        }
        return { data: all };
      };

      const [woRes, qcRes, stagesRes, routesRes, plansLiteRes, divsRes, hbRes, vdiQueueRes, salvageQueueRes] = await Promise.all([
        supabase.from('work_orders').select('id, work_order_no, customer_name, grade, specification, size_od, size_wt, l1, l2, ordered_qty_pcs, ordered_qty_mtr, balance_qty_pcs, balance_qty_mtr, status, excel_completed').order('created_at', { ascending: false }),
        supabase.from('qc_inspections').select('*').order('created_at', { ascending: false }),
        supabase.from('process_stages').select('id, stage_code, stage_name'),
        supabase.from('process_routes').select('id, route_code, route_name'),
        supabase.from('rolling_plans').select('id, work_order_id, plan_no, process_route_id, multiple').not('status', 'is', null),
        supabase.from('diversion_plans').select('id, source_wo_id, target_wo_id, diverted_qty, work_center, reason, status'),
        supabase.from('hollow_bank_inventory').select('id, source_wo_id, source_stage_code, pcs, total_meters'),
        fetch(`/api/production/queue?stage=VDI&_t=${Date.now()}`, { cache: 'no-store' })
          .then((r) => (r.ok ? r.json() : null))
          .catch(() => null),
        fetch(`/api/production/queue?stage=VDI_SALVAGE&_t=${Date.now()}`, { cache: 'no-store' })
          .then((r) => (r.ok ? r.json() : null))
          .catch(() => null),
      ]);

      const hasServerVdi = Array.isArray(vdiQueueRes?.data);
      const hasServerSalvage = Array.isArray(salvageQueueRes?.data);
      setServerVdiRows(hasServerVdi ? vdiQueueRes.data : null);
      setServerSalvageRows(hasServerSalvage ? salvageQueueRes.data : null);

      // Only run heavy full-table fallback queries if server Queue API did not respond
      let logsRes: { data: ProductionLog[] | null } = { data: [] };
      let plansRes: { data: any[] | null } = { data: plansLiteRes.data };
      if (!hasServerVdi || !hasServerSalvage) {
        const [fallbackLogs, fallbackPlans] = await Promise.all([
          fetchAllLogs(),
          supabase.from('rolling_plans').select('*').not('status', 'is', null),
        ]);
        logsRes = fallbackLogs;
        plansRes = fallbackPlans;
      }

      if (woRes.data) {
        const nonHollowWos = (woRes.data as WorkOrder[]).filter((w) => !isHollowBankOrder(w));
        setWorkOrders(nonHollowWos);
      }
      if (logsRes.data) setProductionLogs(logsRes.data as ProductionLog[]);
      if (stagesRes.data) setStages(stagesRes.data);
      if (routesRes.data) setRoutes(routesRes.data);
      if (plansRes.data) setRollingPlans(plansRes.data);
      if (divsRes.data) setDiversionPlans(divsRes.data);
      if (hbRes?.data) setHollowBankInventory(hbRes.data);

      // Handle qc_inspections gracefully even if table was just created
      if (qcRes.data) {
        const normalizedQc = (qcRes.data as any[]).map((q) => ({
          ...q,
          heat_lot_no: q.heat_lot_no || (q.remarks ? q.remarks.match(/\[(?:HEAT_)?LOT:\s*([^\]]+)\]/i)?.[1] : null) || null,
        }));
        setQcInspections(normalizedQc as QcInspection[]);
      } else if (qcRes.error && qcRes.error.code !== 'PGRST116') {
        console.warn('qc_inspections notice:', qcRes.error.message);
        setQcInspections([]);
      }
    } catch (err: any) {
      console.error('Error fetching QC data:', err);
      toast.error('Failed to load data for QC Inspection.');
    } finally {
      setLoading(false);
    }
  }, [supabase]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  // Build QC Queue Items: Prefer canonical server /api/production/queue?stage=VDI so VDI Portal, Dashboard & WIP Matrix match 100%
  const queueItems = useMemo(() => {
    if (serverVdiRows !== null) {
      return serverVdiRows
        .filter((r: any) => !isHollowBankOrder(r) && !r.is_feeder_source && Number(r.ready_pcs ?? r.balance_to_make_pcs ?? 0) >= 1)
        .map((r: any): QcQueueItem => {
          const od = Number(r.size_od ?? r.od ?? 0);
          const wt = Number(r.size_wt ?? r.wl ?? 0);
          const availPcs = Math.round(Number(r.ready_pcs ?? r.balance_to_make_pcs ?? 0));
          const availMtr = Number(Number(r.ready_mtr ?? r.balance_to_make_mtr ?? 0).toFixed(2));
          const availMt = Number(Number(r.ready_mt ?? r.balance_to_make_mt ?? mtFromMtr(availMtr, od, wt)).toFixed(3));
          const alreadyInspected = Number(r.vdi_already_inspected_pcs ?? 0);
          const totalIncomingPcs = Number(r.vdi_incoming_pcs ?? (availPcs + alreadyInspected));
          const totalIncomingMtr = Number(Number(r.vdi_incoming_mtr ?? availMtr).toFixed(2));
          const heatLotNo = r.heat_lot_no || (r.has_diversion ? `DIV-${r.work_order_no}` : null);
          const heatLots = Array.isArray(r.heat_lots) && r.heat_lots.length > 0
            ? r.heat_lots
            : (heatLotNo ? [{ lot_no: heatLotNo, pcs: availPcs, mtr: availMtr }] : []);

          return {
            work_order_id: r.work_order_id,
            work_order_no: r.work_order_no,
            customer_name: r.customer_name || null,
            specification: r.specification || r.grade || null,
            size_od: od,
            size_wt: wt,
            l1: r.l1 ?? null,
            l2: r.l2 ?? null,
            avg_length: Number(r.avg_length || 6.0),
            process_route_id: r.route_id || null,
            route_code: r.route_code || 'CDS',
            feeder_source_label: r.feeder_source_label || 'Band Saw Cut Qty',
            feeder_stage_code: r.feeder_stage_code || 'BAND_SAW',
            ht_ok_pcs: totalIncomingPcs,
            ht_ok_mtr: totalIncomingMtr,
            ht_ok_mt: mtFromMtr(totalIncomingMtr, od, wt),
            already_inspected_pcs: alreadyInspected,
            available_ht_ok_pcs: availPcs,
            available_ht_ok_mtr: availMtr,
            available_ht_ok_mt: availMt,
            heat_lot_no: heatLotNo,
            heat_lots: heatLots,
            is_master: Boolean(r.is_master),
            master_plan_no: r.master_plan_no,
            child_work_orders: r.child_work_orders,
            is_child: Boolean(r.is_child),
            master_wo_id: r.master_wo_id,
            master_wo_no: r.master_wo_no,
          };
        });
    }

    const htStage = stages.find((s) => s.stage_code === 'HEAT_TREATMENT');
    const rollingStage = stages.find((s) => s.stage_code === 'ROLLING');
    const htStageIds = new Set(
      stages
        .filter((s) => s.stage_code === 'HEAT_TREATMENT' || s.stage_code === 'HOLLOW_HEAT_TREATMENT')
        .map((s) => s.id)
    );
    const routeMap = new Map<string, any>();
    routes.forEach((r) => routeMap.set(r.id, r));

    const masterCampaignMap = new Map<string, any>();
    const childWoMap = new Map<string, any>();

    (rollingPlans || []).forEach((p: any) => {
      try {
        const parsed = typeof p.status === 'string' ? JSON.parse(p.status) : p.status || {};
        if (parsed?.is_master && Array.isArray(parsed?.child_work_orders)) {
          const masterPlannedMtr = Number(parsed.master_planned_mtr || p.planned_qty || 0);
          const childPlannedMtr = (parsed.child_work_orders || []).reduce(
            (sum: number, c: any) => sum + Number(c.planned_mtr || 0),
            0
          );
          const totalCampaignMtr =
            Number(parsed.total_campaign_mtr) > 0
              ? Number(parsed.total_campaign_mtr)
              : masterPlannedMtr + childPlannedMtr;

          const masterPlannedPcs = Number(parsed.master_planned_pcs || 0);
          const childPlannedPcs = (parsed.child_work_orders || []).reduce(
            (sum: number, c: any) => sum + Number(c.planned_pcs || 0),
            0
          );
          const totalCampaignPcs =
            Number(parsed.total_campaign_pcs) > 0
              ? Number(parsed.total_campaign_pcs)
              : masterPlannedPcs + childPlannedPcs;

          masterCampaignMap.set(p.work_order_id, {
            plan_id: p.id,
            plan_no: p.plan_no,
            master_wo_id: p.work_order_id,
            master_wo_no: parsed.master_wo_no || p.work_order_no,
            master_planned_mtr: masterPlannedMtr,
            master_planned_pcs: masterPlannedPcs,
            total_campaign_mtr: totalCampaignMtr,
            total_campaign_pcs: totalCampaignPcs,
            child_work_orders: parsed.child_work_orders,
            route_id: p.process_route_id,
          });

          for (const child of parsed.child_work_orders) {
            const childId = child.work_order_id || child.id;
            if (childId) {
              childWoMap.set(childId, {
                ...child,
                master_wo_id: p.work_order_id,
                master_wo_no: parsed.master_wo_no || p.work_order_no,
                master_plan_no: p.plan_no,
                master_plan_id: p.id,
              });
            }
          }
        } else if (parsed?.is_child) {
          childWoMap.set(p.work_order_id, {
            work_order_id: p.work_order_id,
            master_wo_id: parsed.master_wo_id,
            master_wo_no: parsed.master_wo_no,
            master_plan_no: parsed.master_plan_no,
            planned_mtr: parsed.planned_mtr || p.planned_qty,
            planned_pcs: parsed.planned_pcs,
          });
        }
      } catch {}
    });

    // CRITICAL: Any work order that is a Master in its own campaign must not be treated as a child
    for (const masterWoId of masterCampaignMap.keys()) {
      childWoMap.delete(masterWoId);
    }
    for (const [key, campaign] of masterCampaignMap.entries()) {
      if (Array.isArray(campaign.child_work_orders)) {
        campaign.child_work_orders = campaign.child_work_orders.filter(
          (c: any) => !masterCampaignMap.has(c.work_order_id || c.id) && !masterCampaignMap.has(String(c.work_order_no).trim())
        );
      }
    }

    const items: QcQueueItem[] = [];
    const processedWoIds = new Set<string>();

    const getStageDivIn = (wId: string, stageCode: string) =>
      diversionPlans
        .filter((d: any) => d.target_wo_id === wId && parseDiversionStages(d).targetStage === stageCode)
        .reduce((sum: number, d: any) => sum + Number(d.diverted_qty || 0), 0);

    const getStageDivOut = (wId: string, stageCode: string) =>
      diversionPlans
        .filter((d: any) => d.source_wo_id === wId && parseDiversionStages(d).sourceStage === stageCode)
        .reduce((sum: number, d: any) => sum + Number(d.diverted_qty || 0), 0);

    const getStageDivInPcs = (wId: string, stageCode: string, fallbackAvgLen: number) =>
      diversionPlans
        .filter((d: any) => d.target_wo_id === wId && parseDiversionStages(d).targetStage === stageCode)
        .reduce((sum: number, d: any) => {
          const dQty = Number(d.diverted_qty || 0);
          if (dQty <= 0) return sum;
          if (d.diverted_pcs != null && Number(d.diverted_pcs) > 0) return sum + Number(d.diverted_pcs);
          const pcsMatch = typeof d.reason === 'string' ? d.reason.match(/\[PCS:\s*([0-9]+)\]/i) : null;
          if (pcsMatch) return sum + Number(pcsMatch[1]);
          return sum + (fallbackAvgLen > 0 ? Math.round(dQty / fallbackAvgLen) : 0);
        }, 0);

    const getStageDivOutPcs = (wId: string, stageCode: string, fallbackAvgLen: number) =>
      diversionPlans
        .filter((d: any) => d.source_wo_id === wId && parseDiversionStages(d).sourceStage === stageCode)
        .reduce((sum: number, d: any) => {
          const dQty = Number(d.diverted_qty || 0);
          if (dQty <= 0) return sum;
          if (d.diverted_pcs != null && Number(d.diverted_pcs) > 0) return sum + Number(d.diverted_pcs);
          const pcsMatch = typeof d.reason === 'string' ? d.reason.match(/\[PCS:\s*([0-9]+)\]/i) : null;
          if (pcsMatch) return sum + Number(pcsMatch[1]);
          return sum + (fallbackAvgLen > 0 ? Math.round(dQty / fallbackAvgLen) : 0);
        }, 0);

    workOrders.forEach((wo) => {
      if (isHollowBankOrder(wo) || wo.id === HOLLOW_BANK_WO_ID) return;
      if (processedWoIds.has(wo.id)) return;

      const campaign = masterCampaignMap.get(wo.id);
      const childInfo = campaign ? null : childWoMap.get(wo.id);

      const isCompleted = (wo.status || '').toLowerCase() === 'completed' || (wo.status || '').toLowerCase() === 'closed' || Boolean((wo as any).excel_completed);
      const vdiDivInRaw = getStageDivIn(wo.id, 'VDI');
      if (isCompleted && vdiDivInRaw <= 0) {
        if (!campaign) return;
        const hasActiveChildOrders = Array.isArray(campaign.child_work_orders) && campaign.child_work_orders.some((c: any) => {
          const childWo = workOrders.find((w) => w.id === (c.work_order_id || c.id));
          const st = (childWo?.status || '').toLowerCase();
          return st === 'in progress' || st === 'in_progress';
        });
        if (!hasActiveChildOrders) return;
      }

      // Work order dimensions & average length
      const od = Number(wo.size_od || 0);
      const wt = Number(wo.size_wt || 0);
      const l1 = Number(wo.l1 || 0);
      const l2 = Number(wo.l2 || 0);
      const avgLen = l1 > 0 && l2 > 0 ? (l1 + l2) / 2 : (l1 || l2 || 6.0);

      // Logs for this work order
      const woLogs = productionLogs.filter((l) => l.work_order_id === wo.id);

      // Determine route: HFS vs CDS
      const routeId = wo.process_route_id || woLogs.find((l) => l.process_route_id)?.process_route_id || campaign?.route_id;
      const matchedRoute = routeId ? routeMap.get(routeId) : null;
      const routeCode = matchedRoute?.route_code || (wo.grade?.toUpperCase().includes('HFS') ? 'HFS' : 'CDS');
      const isHfs = routeCode === 'HFS' || routeCode === 'ALLOY_HFS';

      const bandSawStage = stages.find((s) => s.stage_code === 'BAND_SAW');
      let feederLabel = 'Band Saw Cut OK';
      let feederStageCode = 'BAND_SAW';

      // Helper to compute cut pieces and cut meters from Band Saw production logs
      const getBandSawCutStats = (logs: ProductionLog[], defaultAvg: number) => {
        let cutPcs = 0;
        let cutMtr = 0;
        logs.forEach((l) => {
          const { cuts } = extractBandSawCutsFromRemarks(l.remarks);
          const primeCuts = cuts?.filter((c) => c.cat === 'PRIME' || !c.cat || c.cat === 'SECONDARY').reduce((s, c) => s + Number(c.pcs || 0), 0);
          if (primeCuts && primeCuts > 0) {
            cutPcs += primeCuts;
          } else {
            const totalCuts = cuts?.reduce((s, c) => s + Number(c.pcs || 0), 0);
            if (totalCuts && totalCuts > 0) {
              cutPcs += totalCuts;
            } else {
              const { pcs } = extractPcsFromRemarks(l.remarks);
              if (pcs !== null && pcs > 0) {
                cutPcs += pcs;
              } else {
                cutPcs += defaultAvg > 0 && l.output_qty ? Math.round(Number(l.output_qty) / defaultAvg) : 0;
              }
            }
          }
          cutMtr += Number(l.output_qty || 0);
        });
        return { cutPcs, cutMtr };
      };

      // 1. MASTER CAMPAIGN: Represent unified cutting pool as a single master campaign row
      if (campaign && Array.isArray(campaign.child_work_orders) && campaign.child_work_orders.length > 0) {
        processedWoIds.add(wo.id);

        // Collect all work order IDs in this campaign pool (master + all children)
        const allCampaignWoIds = new Set<string>([
          wo.id,
          ...campaign.child_work_orders.map((c: any) => c.work_order_id || c.id).filter(Boolean),
        ]);

        // Mark all child orders as processed so they are not duplicated as standalone rows with duplicate balance,
        // EXCEPT if a child order received a direct standalone VDI diversion
        for (const child of campaign.child_work_orders) {
          const childId = child.work_order_id || child.id;
          if (childId && getStageDivIn(childId, 'VDI') <= 0) {
            processedWoIds.add(childId);
          }
        }

        const campaignBandSawLogs = productionLogs.filter(
          (l) => allCampaignWoIds.has(l.work_order_id) && bandSawStage && l.stage_id === bandSawStage.id
        );
        const campaignAllLogs = productionLogs.filter((l) => allCampaignWoIds.has(l.work_order_id));
        
        // Extract all distinct lots for campaign (prefer Band Saw cuts, fallback to HT)
        const campaignLotMap = new Map<string, { lot_no: string; pcs: number; mtr: number }>();
        const candidateCampaignLogs = campaignBandSawLogs.length > 0 ? campaignBandSawLogs : campaignAllLogs;
        candidateCampaignLogs.forEach((l) => {
          const lot = (l.heat_lot_no || '').trim();
          if (!lot) return;
          const pcs = Number(l.output_pcs || 0) || (avgLen > 0 ? Math.round(Number(l.output_qty || 0) / avgLen) : 0);
          const mtr = Number(l.output_qty || 0);
          if (!campaignLotMap.has(lot)) {
            campaignLotMap.set(lot, { lot_no: lot, pcs, mtr });
          } else {
            const ex = campaignLotMap.get(lot)!;
            ex.pcs += pcs;
            ex.mtr += mtr;
          }
        });
        const campaignLots = Array.from(campaignLotMap.values());
        const campaignHeatLotNo = campaignLots[0]?.lot_no || null;

        const { cutPcs: totalCampaignCutPcs, cutMtr: totalCampaignCutMtr } = getBandSawCutStats(campaignBandSawLogs, avgLen);

        let campaignDivIn = 0;
        let campaignDivInPcs = 0;
        let campaignDivOut = 0;
        let campaignDivOutPcs = 0;
        for (const cWoId of allCampaignWoIds) {
          if (cWoId !== wo.id && getStageDivIn(cWoId, 'VDI') > 0) continue;
          campaignDivIn += getStageDivIn(cWoId, 'VDI');
          campaignDivInPcs += getStageDivInPcs(cWoId, 'VDI', avgLen);
          campaignDivOut += getStageDivOut(cWoId, 'VDI');
          campaignDivOutPcs += getStageDivOutPcs(cWoId, 'VDI', avgLen);
        }

        const totalCampaignIncomingPcs = totalCampaignCutPcs + campaignDivInPcs;
        const totalCampaignIncomingMtr = Number((totalCampaignCutMtr + campaignDivIn).toFixed(2));

        // Total inspected so far across the ENTIRE campaign pool
        const campaignInspections = qcInspections.filter((q) => allCampaignWoIds.has(q.work_order_id));
        const campaignAlreadyInspectedPcs = campaignInspections.reduce((sum, q) => sum + Number(q.inspected_pcs || 0), 0);
        const campaignAlreadyInspectedMtr = Number(campaignInspections.reduce((sum, q) => sum + Number(q.inspected_mtr || 0), 0).toFixed(2));

        // Shared total remaining WIP balance at VDI for the entire campaign
        const sharedAvailPcs = Math.max(0, totalCampaignIncomingPcs - campaignAlreadyInspectedPcs - campaignDivOutPcs);
        const sharedAvailMtr = Number(Math.max(0, totalCampaignIncomingMtr - campaignAlreadyInspectedMtr - campaignDivOut).toFixed(2));
        const sharedAvailMt = mtFromMtr(sharedAvailMtr, od, wt);

        if (sharedAvailPcs >= 1) {
          items.push({
            work_order_id: wo.id,
            work_order_no: wo.work_order_no,
            customer_name: wo.customer_name || null,
            specification: wo.specification || wo.grade || null,
            size_od: od,
            size_wt: wt,
            l1,
            l2,
            avg_length: avgLen,
            process_route_id: routeId || null,
            route_code: routeCode,
            feeder_source_label: campaignDivIn > 0 && totalCampaignCutPcs === 0 ? 'Diverted Material In' : feederLabel,
            feeder_stage_code: feederStageCode,
            ht_ok_pcs: totalCampaignIncomingPcs,
            ht_ok_mtr: totalCampaignIncomingMtr,
            ht_ok_mt: mtFromMtr(totalCampaignIncomingMtr, od, wt),
            already_inspected_pcs: campaignAlreadyInspectedPcs,
            available_ht_ok_pcs: sharedAvailPcs,
            available_ht_ok_mtr: sharedAvailMtr,
            available_ht_ok_mt: sharedAvailMt,
            heat_lot_no: campaignHeatLotNo,
            heat_lots: campaignLots,
            is_master: true,
            master_plan_no: campaign.plan_no,
            child_work_orders: campaign.child_work_orders,
          });
        }
      } else {
        // 2. STANDALONE WORK ORDER (OR STANDALONE CHILD)
        processedWoIds.add(wo.id);

        const vdiDivIn = getStageDivIn(wo.id, 'VDI');
        const vdiDivOut = getStageDivOut(wo.id, 'VDI');
        const vdiDivInPcs = getStageDivInPcs(wo.id, 'VDI', avgLen);
        const vdiDivOutPcs = getStageDivOutPcs(wo.id, 'VDI', avgLen);

        const woBandSawLogs = woLogs.filter(
          (l) => bandSawStage && l.stage_id === bandSawStage.id
        );

        const { cutPcs: bandSawCutPcs, cutMtr: bandSawCutMtr } = getBandSawCutStats(woBandSawLogs, avgLen);

        const woFinLogs = woLogs.filter((l) => finStage && l.stage_id === finStage.id);
        const finOutPcs = woFinLogs.reduce((sum, l) => {
          const { pcs } = extractPcsFromRemarks(l.remarks);
          return sum + (pcs !== null && pcs > 0 ? pcs : (avgLen > 0 && l.output_qty ? Math.round(Number(l.output_qty) / avgLen) : 0));
        }, 0);
        const finOutMtr = woFinLogs.reduce((sum, l) => sum + Number(l.output_qty || 0), 0);

        const totalIncomingPcs = bandSawCutPcs + vdiDivInPcs;
        const totalIncomingMtr = Number((bandSawCutMtr + vdiDivIn).toFixed(2));

        const woQcList = qcInspections.filter((q) => q.work_order_id === wo.id);
        const alreadyInspectedPcs = woQcList.reduce((sum, q) => sum + Number(q.inspected_pcs || 0), 0);
        const alreadyInspectedMtr = Number(woQcList.reduce((sum, q) => sum + Number(q.inspected_mtr || 0), 0).toFixed(2));

        // Skip order if finishing is already complete (no more pieces to inspect for finished order),
        // unless uninspected incoming VDI diversions exist
        const finStage = stages.find((s) => s.stage_code === 'FINISHING');
        const isFinishingComplete = woFinLogs.length > 0 && (
          Number(wo.balance_qty_mtr ?? 0) <= 0 ||
          Number(wo.balance_qty_pcs ?? 0) <= 0 ||
          (Number(wo.ordered_qty_pcs || 0) > 0 && finOutPcs >= Number(wo.ordered_qty_pcs)) ||
          (Number(wo.ordered_qty_mtr || 0) > 0 && finOutMtr >= Number(wo.ordered_qty_mtr) * 0.95)
        );
        const hasUninspectedDiv = vdiDivInPcs > 0 && (totalIncomingPcs > alreadyInspectedPcs);
        if (isFinishingComplete && !hasUninspectedDiv) return;

        // Skip order only if it has neither Band Saw cut output nor diverted incoming material
        if (bandSawCutPcs <= 0 && bandSawCutMtr <= 0 && vdiDivIn <= 0) return;

        // Extract all distinct lots for standalone order
        const woLotMap = new Map<string, { lot_no: string; pcs: number; mtr: number }>();
        const candidateWoLogs = woBandSawLogs.length > 0 ? woBandSawLogs : woLogs;
        candidateWoLogs.forEach((l) => {
          const lot = (l.heat_lot_no || '').trim();
          if (!lot) return;
          const pcs = Number(l.output_pcs || 0) || (avgLen > 0 ? Math.round(Number(l.output_qty || 0) / avgLen) : 0);
          const mtr = Number(l.output_qty || 0);
          if (!woLotMap.has(lot)) {
            woLotMap.set(lot, { lot_no: lot, pcs, mtr });
          } else {
            const ex = woLotMap.get(lot)!;
            ex.pcs += pcs;
            ex.mtr += mtr;
          }
        });

        const effectiveCutMt = mtFromMtr(totalIncomingMtr, od, wt);

        const availablePcs = Math.max(0, totalIncomingPcs - alreadyInspectedPcs - vdiDivOutPcs);
        const availableMtr = Number(Math.max(0, totalIncomingMtr - alreadyInspectedMtr - vdiDivOut).toFixed(2));
        const availableMt = mtFromMtr(availableMtr, od, wt);

        if (availablePcs >= 1) {
          const woLots = Array.from(woLotMap.values());
          const woHeatLotNo = woLots[0]?.lot_no || (vdiDivIn > 0 ? `DIV-${wo.work_order_no}` : null);
          const finalLots = woLots.length > 0
            ? woLots
            : (woHeatLotNo ? [{ lot_no: woHeatLotNo, pcs: availablePcs, mtr: availableMtr }] : []);

          const effectiveFeederLabel = vdiDivIn > 0 && bandSawCutPcs === 0 ? 'Diverted Material In' : feederLabel;

          items.push({
            work_order_id: wo.id,
            work_order_no: wo.work_order_no,
            customer_name: wo.customer_name || null,
            specification: wo.specification || wo.grade || null,
            size_od: od,
            size_wt: wt,
            l1,
            l2,
            avg_length: avgLen,
            process_route_id: routeId || null,
            route_code: routeCode,
            feeder_source_label: effectiveFeederLabel,
            feeder_stage_code: feederStageCode,
            ht_ok_pcs: totalIncomingPcs,
            ht_ok_mtr: totalIncomingMtr,
            ht_ok_mt: effectiveCutMt,
            already_inspected_pcs: alreadyInspectedPcs,
            available_ht_ok_pcs: availablePcs,
            available_ht_ok_mtr: availableMtr,
            available_ht_ok_mt: availableMt,
            heat_lot_no: woHeatLotNo,
            heat_lots: finalLots,
            is_child: !!childInfo,
            master_wo_id: childInfo?.master_wo_id,
            master_wo_no: childInfo?.master_wo_no,
            master_plan_no: childInfo?.master_plan_no,
          });
        }
      }
    });

    return items;
  }, [serverVdiRows, workOrders, productionLogs, qcInspections, stages, routes, rollingPlans, diversionPlans]);

  // Filtered Queue
  const filteredQueue = useMemo(() => {
    if (!queueSearch.trim()) return queueItems;
    const q = queueSearch.toLowerCase();
    return queueItems.filter(
      (item) =>
        item.work_order_no.toLowerCase().includes(q) ||
        (item.customer_name || '').toLowerCase().includes(q) ||
        (item.specification || '').toLowerCase().includes(q) ||
        (item.master_wo_no || '').toLowerCase().includes(q) ||
        (item.heat_lot_no || '').toLowerCase().includes(q) ||
        (item.heat_lots && item.heat_lots.some((l) => l.lot_no.toLowerCase().includes(q)))
    );
  }, [queueItems, queueSearch]);

  // Enriched History with Work Order Details
  const enrichedHistory = useMemo(() => {
    const woMap = new Map<string, any>();
    workOrders.forEach((w) => woMap.set(w.id, w));

    // Also populate child orders from rolling plans
    (rollingPlans || []).forEach((p: any) => {
      try {
        const parsed = typeof p.status === 'string' ? JSON.parse(p.status) : p.status || {};
        if (parsed?.is_master && Array.isArray(parsed?.child_work_orders)) {
          parsed.child_work_orders.forEach((c: any) => {
            const cId = c.work_order_id || c.id;
            if (cId && !woMap.has(cId)) {
              woMap.set(cId, {
                work_order_no: c.work_order_no,
                customer_name: c.customer_name,
                specification: c.grade,
                size_od: c.size_od,
                size_wt: c.size_wt,
              });
            }
          });
        }
      } catch {}
    });

    return qcInspections.map((q) => {
      const wo = woMap.get(q.work_order_id);
      return {
        ...q,
        work_order_no: wo?.work_order_no || q.work_order_no || '—',
        customer_name: wo?.customer_name || q.customer_name || null,
        specification: wo?.specification || wo?.grade || q.specification || null,
        size_od: wo?.size_od || q.size_od,
        size_wt: wo?.size_wt || q.size_wt,
      };
    });
  }, [qcInspections, workOrders, rollingPlans]);

  // Filtered History
  const filteredHistory = useMemo(() => {
    return enrichedHistory.filter((item) => {
      if (historyFromDate && item.inspection_date < historyFromDate) return false;
      if (historyToDate && item.inspection_date > historyToDate) return false;
      if (!historySearch.trim()) return true;

      const q = historySearch.toLowerCase();
      return (
        item.work_order_no.toLowerCase().includes(q) ||
        (item.customer_name || '').toLowerCase().includes(q) ||
        (item.specification || '').toLowerCase().includes(q) ||
        (item.heat_lot_no || '').toLowerCase().includes(q) ||
        (item.remarks || '').toLowerCase().includes(q)
      );
    });
  }, [enrichedHistory, historySearch, historyFromDate, historyToDate]);

  // Build Salvage Queue Items: Prefer canonical server /api/production/queue?stage=VDI_SALVAGE so VDI Salvage matches Dashboard & WIP Matrix 100%
  const salvageQueueItems = useMemo(() => {
    if (serverSalvageRows !== null) {
      return serverSalvageRows
        .filter((r: any) => !isHollowBankOrder(r) && Number(r.ready_pcs ?? r.balance_to_make_pcs ?? 0) >= 1)
        .map((r: any): QcSalvageQueueItem => {
          const campaignIds = new Set<string>([r.work_order_id]);
          if (Array.isArray(r.child_work_orders)) {
            r.child_work_orders.forEach((c: any) => {
              const cid = c.work_order_id || c.id;
              if (cid) campaignIds.add(cid);
            });
          }
          const woInspections = qcInspections.filter(
            (q) => campaignIds.has(q.work_order_id) && Number(q.vdi_salvage_pcs || 0) > 0
          );
          const allReasons: SalvageReasonItem[] = [];
          woInspections.forEach((q) => {
            if (Array.isArray(q.salvage_reasons)) {
              allReasons.push(...q.salvage_reasons);
            }
          });
          const od = Number(r.size_od ?? r.od ?? 0);
          const wt = Number(r.size_wt ?? r.wl ?? 0);
          const totalSalvagePcs = Math.round(Number(r.ready_pcs ?? r.balance_to_make_pcs ?? 0));
          const totalSalvageMtr = Number(Number(r.ready_mtr ?? r.balance_to_make_mtr ?? 0).toFixed(2));
          const totalSalvageMt = Number(Number(r.ready_mt ?? r.balance_to_make_mt ?? mtFromMtr(totalSalvageMtr, od, wt)).toFixed(3));

          return {
            work_order_id: r.work_order_id,
            work_order_no: r.work_order_no,
            customer_name: r.customer_name || null,
            specification: r.specification || r.grade || null,
            size_od: od,
            size_wt: wt,
            avg_length: Number(r.avg_length || 6.0),
            process_route_id: r.route_id || null,
            total_salvage_pcs: totalSalvagePcs,
            total_salvage_mtr: totalSalvageMtr,
            total_salvage_mt: totalSalvageMt,
            salvage_reasons: allReasons,
            inspections: woInspections,
          };
        });
    }

    const items: QcSalvageQueueItem[] = [];
    const allWorkOrders = [...workOrders].filter((w) => !isHollowBankOrder(w));

    // Include any child work orders from rolling plans
    (rollingPlans || []).forEach((p: any) => {
      try {
        if (p.work_order_id === HOLLOW_BANK_WO_ID) return;
        const parsed = typeof p.status === 'string' ? JSON.parse(p.status) : p.status || {};
        if (parsed?.is_master && Array.isArray(parsed?.child_work_orders)) {
          parsed.child_work_orders.forEach((c: any) => {
            const cId = c.work_order_id || c.id;
            if (cId && !isHollowBankOrder(c) && cId !== HOLLOW_BANK_WO_ID && !allWorkOrders.some((w) => w.id === cId)) {
              allWorkOrders.push({
                id: cId,
                work_order_no: c.work_order_no,
                customer_name: c.customer_name || null,
                grade: c.grade || '—',
                specification: c.grade || '—',
                size_od: c.size_od || 0,
                size_wt: c.size_wt || 0,
                l1: c.l1 || 6,
                l2: c.l2 || 6,
                process_route_id: p.process_route_id || null,
              } as any);
            }
          });
        }
      } catch {}
    });

    allWorkOrders.forEach((wo) => {
      if (isHollowBankOrder(wo) || wo.id === HOLLOW_BANK_WO_ID) return;
      const woInspections = qcInspections.filter(
        (q) => q.work_order_id === wo.id && Number(q.vdi_salvage_pcs || 0) > 0
      );
      if (woInspections.length === 0) return;

      const od = Number(wo.size_od || 0);
      const wt = Number(wo.size_wt || 0);
      const l1 = Number(wo.l1 || 0);
      const l2 = Number(wo.l2 || 0);
      const avgLen = l1 > 0 && l2 > 0 ? (l1 + l2) / 2 : (l1 || l2 || 6.0);

      const rawSalvagePcs = woInspections.reduce((sum, q) => sum + Number(q.vdi_salvage_pcs || 0), 0);
      const rawSalvageMtr = Number(woInspections.reduce((sum, q) => sum + Number(q.vdi_salvage_mtr || 0), 0).toFixed(2));
      const rawSalvageMt = Number(woInspections.reduce((sum, q) => sum + Number(q.vdi_salvage_mt || 0), 0).toFixed(3));
      if (rawSalvagePcs <= 0) return;

      // Deduct material diverted out from VDI / VDI Salvage (including diversions to Hollow Bank)
      const vdiSalvageDivOutPcs = (diversionPlans || [])
        .filter((d: any) => {
          if (d.source_wo_id !== wo.id) return false;
          if (d.target_wo_id === HOLLOW_BANK_WO_ID) return true;
          const { sourceStage } = parseDiversionStages(d);
          if (sourceStage === 'VDI_SALVAGE') return true;
          if (sourceStage === 'VDI') {
            const rStr = typeof d.reason === 'string' ? d.reason.toLowerCase() : '';
            if (
              rStr.includes('salvage') ||
              rStr.includes('hollow bank') ||
              rStr.includes('bank') ||
              rStr.includes('rejection')
            ) return true;
          }
          return false;
        })
        .reduce((sum: number, d: any) => {
          const motherMatch = typeof d.reason === 'string' ? d.reason.match(/(\d+)\s+mother pipes/i) : null;
          if (motherMatch) return sum + Number(motherMatch[1]);
          if (d.diverted_pcs != null && Number(d.diverted_pcs) > 0) return sum + Number(d.diverted_pcs);
          const pcsMatch = typeof d.reason === 'string' ? d.reason.match(/\[PCS:\s*([0-9]+)\]/i) : null;
          if (pcsMatch) return sum + Number(pcsMatch[1]);
          const dQty = Number(d.diverted_qty || 0);
          return sum + (avgLen > 0 ? Math.round(dQty / avgLen) : 0);
        }, 0);

      const vdiSalvageDivOutMtr = (diversionPlans || [])
        .filter((d: any) => {
          if (d.source_wo_id !== wo.id) return false;
          if (d.target_wo_id === HOLLOW_BANK_WO_ID) return true;
          const { sourceStage } = parseDiversionStages(d);
          if (sourceStage === 'VDI_SALVAGE') return true;
          if (sourceStage === 'VDI') {
            const rStr = typeof d.reason === 'string' ? d.reason.toLowerCase() : '';
            if (
              rStr.includes('salvage') ||
              rStr.includes('hollow bank') ||
              rStr.includes('bank') ||
              rStr.includes('rejection')
            ) return true;
          }
          return false;
        })
        .reduce((sum: number, d: any) => sum + Number(d.diverted_qty || 0), 0);

      // Deduct material in hollow_bank_inventory (avoid double deducting if already in diversionPlans)
      const hbEntries = (hollowBankInventory || []).filter(
        (hb: any) => hb.source_wo_id === wo.id && (!hb.source_stage_code || hb.source_stage_code === 'VDI' || hb.source_stage_code === 'VDI_SALVAGE')
      );
      const directHbPcs = hbEntries.reduce((sum: number, hb: any) => sum + Number(hb.pcs || 0), 0);
      const directHbMtr = hbEntries.reduce((sum: number, hb: any) => sum + Number(hb.total_meters || 0), 0);

      const divToHbPcs = (diversionPlans || [])
        .filter((d: any) => d.source_wo_id === wo.id && d.target_wo_id === HOLLOW_BANK_WO_ID)
        .reduce((sum: number, d: any) => {
          const pcsMatch = typeof d.reason === 'string' ? d.reason.match(/\[PCS:\s*([0-9]+)\]/i) : null;
          if (pcsMatch) return sum + Number(pcsMatch[1]);
          const dQty = Number(d.diverted_qty || 0);
          return sum + (avgLen > 0 ? Math.round(dQty / avgLen) : 0);
        }, 0);
      const divToHbMtr = (diversionPlans || [])
        .filter((d: any) => d.source_wo_id === wo.id && d.target_wo_id === HOLLOW_BANK_WO_ID)
        .reduce((sum: number, d: any) => sum + Number(d.diverted_qty || 0), 0);

      const extraHbPcs = Math.max(0, directHbPcs - divToHbPcs);
      const extraHbMtr = Math.max(0, directHbMtr - divToHbMtr);

      const totalDeductedPcs = vdiSalvageDivOutPcs + extraHbPcs;
      const totalDeductedMtr = vdiSalvageDivOutMtr + extraHbMtr;

      const totalSalvagePcs = Math.max(0, rawSalvagePcs - totalDeductedPcs);
      const totalSalvageMtr = Math.max(0, Number((rawSalvageMtr - totalDeductedMtr).toFixed(2)));
      const totalSalvageMt = (rawSalvagePcs > 0 && totalSalvagePcs !== rawSalvagePcs)
        ? mtFromMtr(totalSalvageMtr, od, wt)
        : rawSalvageMt;

      // When all salvage pieces have been diverted or banked in Hollow Bank, completely remove from Salvage queue
      if (totalSalvagePcs <= 0 || totalSalvageMtr <= 0) return;




      // Collect all salvage reasons across inspections
      const allReasons: SalvageReasonItem[] = [];
      woInspections.forEach((q) => {
        if (Array.isArray(q.salvage_reasons)) {
          allReasons.push(...q.salvage_reasons);
        }
      });

      items.push({
        work_order_id: wo.id,
        work_order_no: wo.work_order_no,
        customer_name: wo.customer_name || null,
        specification: wo.specification || wo.grade || null,
        size_od: od,
        size_wt: wt,
        avg_length: avgLen,
        process_route_id: wo.process_route_id || null,
        total_salvage_pcs: totalSalvagePcs,
        total_salvage_mtr: totalSalvageMtr,
        total_salvage_mt: totalSalvageMt,
        salvage_reasons: allReasons,
        inspections: woInspections,
      });
    });

    return items;
  }, [serverSalvageRows, workOrders, qcInspections, rollingPlans, diversionPlans, hollowBankInventory]);

  // Filtered Salvage Queue
  const filteredSalvageQueue = useMemo(() => {
    if (!salvageSearch.trim()) return salvageQueueItems;
    const q = salvageSearch.toLowerCase();
    return salvageQueueItems.filter(
      (item) =>
        item.work_order_no.toLowerCase().includes(q) ||
        (item.customer_name || '').toLowerCase().includes(q) ||
        (item.specification || '').toLowerCase().includes(q) ||
        item.inspections.some((insp) => (insp.heat_lot_no || '').toLowerCase().includes(q))
    );
  }, [salvageQueueItems, salvageSearch]);

  // Top KPI Metrics
  const kpis = useMemo(() => {
    const today = new Date().toISOString().slice(0, 10);
    const todayLogs = qcInspections.filter((q) => q.inspection_date === today);

    const pendingPcs = queueItems.filter((item) => !item.is_child).reduce((sum, item) => sum + item.available_ht_ok_pcs, 0);
    const pendingMt = queueItems.filter((item) => !item.is_child).reduce((sum, item) => sum + item.available_ht_ok_mt, 0);

    const inspectedTodayPcs = todayLogs.reduce((sum, q) => sum + Number(q.inspected_pcs || 0), 0);
    const inspectedTodayMt = todayLogs.reduce((sum, q) => sum + Number(q.inspected_mt || 0), 0);

    const vdiOkTodayPcs = todayLogs.reduce((sum, q) => sum + Number(q.vdi_ok_pcs || 0), 0);
    const vdiOkTodayMt = todayLogs.reduce((sum, q) => sum + Number(q.vdi_ok_mt || 0), 0);

    const salvageTodayPcs = todayLogs.reduce((sum, q) => sum + Number(q.vdi_salvage_pcs || 0), 0);
    const salvageTodayMt = todayLogs.reduce((sum, q) => sum + Number(q.vdi_salvage_mt || 0), 0);

    const rejTodayPcs = todayLogs.reduce((sum, q) => sum + Number(q.vdi_rejection_pcs || 0), 0);
    const rejTodayMt = todayLogs.reduce((sum, q) => sum + Number(q.vdi_rejection_mt || 0), 0);

    const totalPendingSalvagePcs = salvageQueueItems.reduce((sum, item) => sum + item.total_salvage_pcs, 0);
    const totalPendingSalvageMt = salvageQueueItems.reduce((sum, item) => sum + item.total_salvage_mt, 0);

    return {
      pendingPcs,
      pendingMt,
      inspectedTodayPcs,
      inspectedTodayMt,
      vdiOkTodayPcs,
      vdiOkTodayMt,
      salvageTodayPcs,
      salvageTodayMt,
      rejTodayPcs,
      rejTodayMt,
      totalPendingSalvagePcs,
      totalPendingSalvageMt,
    };
  }, [queueItems, qcInspections, salvageQueueItems]);

  // Open modal to record inspection for a queue item
  const openRecordModal = (item: QcQueueItem) => {
    if (!canModify) {
      toast.error('Permission Denied: Only PPC and QC personnel can record QC inspections.');
      return;
    }
    setSelectedQueueItem(item);
    setTargetWorkOrderId(item.work_order_id);
    setEditingInspection(null);
    setFormDate(getCurrentDateStr());
    setFormHeatLotNo(item.heat_lot_no || '');
    setInspectedPcs(String(item.available_ht_ok_pcs));
    setVdiOkPcs(String(item.available_ht_ok_pcs));
    setVdiSalvagePcs('0');
    setVdiRejectionPcs('0');
    setSalvageReasons([]);
    setRemarks('');
    setModalOpen(true);
  };

  // Open modal to edit an existing inspection
  const openEditModal = (inspection: QcInspection) => {
    if (!canModify) {
      toast.error('Permission Denied: Only PPC and QC personnel can edit QC inspections.');
      return;
    }
    const wo = workOrders.find((w) => w.id === inspection.work_order_id);
    const od = Number(wo?.size_od || inspection.size_od || 0);
    const wt = Number(wo?.size_wt || inspection.size_wt || 0);
    const l1 = Number(wo?.l1 || 0);
    const l2 = Number(wo?.l2 || 0);
    const avgLen = l1 > 0 && l2 > 0 ? (l1 + l2) / 2 : (l1 || l2 || 6.0);

    // Reconstruct queue item context
    const queueItem: QcQueueItem = {
      work_order_id: inspection.work_order_id,
      work_order_no: wo?.work_order_no || inspection.work_order_no || '—',
      customer_name: wo?.customer_name || null,
      specification: wo?.specification || wo?.grade || null,
      size_od: od,
      size_wt: wt,
      l1,
      l2,
      avg_length: avgLen,
      ht_ok_pcs: Number(inspection.inspected_pcs),
      ht_ok_mtr: Number(inspection.inspected_mtr),
      ht_ok_mt: Number(inspection.inspected_mt),
      already_inspected_pcs: 0,
      available_ht_ok_pcs: Number(inspection.inspected_pcs),
      available_ht_ok_mtr: Number(inspection.inspected_mtr),
      available_ht_ok_mt: Number(inspection.inspected_mt),
      heat_lot_no: inspection.heat_lot_no || null,
    };

    setSelectedQueueItem(queueItem);
    setTargetWorkOrderId(inspection.work_order_id);
    setEditingInspection(inspection);
    setFormDate(inspection.inspection_date.slice(0, 10));
    setFormHeatLotNo(inspection.heat_lot_no || '');
    setInspectedPcs(String(inspection.inspected_pcs));
    setVdiOkPcs(String(inspection.vdi_ok_pcs));
    setVdiSalvagePcs(String(inspection.vdi_salvage_pcs));
    setVdiRejectionPcs(String(inspection.vdi_rejection_pcs));
    setSalvageReasons(Array.isArray(inspection.salvage_reasons) ? inspection.salvage_reasons : []);
    setRemarks(inspection.remarks || '');
    setModalOpen(true);
  };

  // Add salvage reason line
  const addSalvageReason = () => {
    const newItem: SalvageReasonItem = {
      id: Math.random().toString(36).slice(2, 9),
      reason: DEFAULT_SALVAGE_REASONS[0],
      pcs: 0,
      remarks: '',
    };
    setSalvageReasons((prev) => [...prev, newItem]);
  };

  // Update salvage reason line
  const updateSalvageReason = (id: string, field: keyof SalvageReasonItem, val: any) => {
    setSalvageReasons((prev) =>
      prev.map((item) => (item.id === id ? { ...item, [field]: val } : item))
    );
  };

  // Remove salvage reason line
  const removeSalvageReason = (id: string) => {
    setSalvageReasons((prev) => prev.filter((item) => item.id !== id));
  };

  // Auto-calculate VDI OK Nos when inspection inputs change
  const handleInspectedPcsChange = (val: string) => {
    setInspectedPcs(val);
    const insp = parseFloat(val) || 0;
    const sal = parseFloat(vdiSalvagePcs) || 0;
    const rej = parseFloat(vdiRejectionPcs) || 0;
    setVdiOkPcs(String(Math.max(0, insp - sal - rej)));
  };

  const handleSalvagePcsChange = (val: string) => {
    setVdiSalvagePcs(val);
    const insp = parseFloat(inspectedPcs) || 0;
    const sal = parseFloat(val) || 0;
    const rej = parseFloat(vdiRejectionPcs) || 0;
    setVdiOkPcs(String(Math.max(0, insp - sal - rej)));
  };

  const handleRejectionPcsChange = (val: string) => {
    setVdiRejectionPcs(val);
    const insp = parseFloat(inspectedPcs) || 0;
    const sal = parseFloat(vdiSalvagePcs) || 0;
    const rej = parseFloat(val) || 0;
    setVdiOkPcs(String(Math.max(0, insp - sal - rej)));
  };

  // Computed live metrics for the form
  const formMetrics = useMemo(() => {
    if (!selectedQueueItem) return { inspMtr: 0, inspMt: 0, okMtr: 0, okMt: 0, salMtr: 0, salMt: 0, rejMtr: 0, rejMt: 0, totalSalvageReasonPcs: 0, isSalvageBalanced: true, isPcsBalanced: true };

    const effectiveWoId = targetWorkOrderId || selectedQueueItem.work_order_id;
    const targetChild = selectedQueueItem.child_work_orders?.find((c: any) => (c.work_order_id || c.id) === effectiveWoId);
    const targetWo = workOrders.find((w) => w.id === effectiveWoId);

    const avg = targetChild?.l1 && targetChild?.l2
      ? (Number(targetChild.l1) + Number(targetChild.l2)) / 2
      : Number(targetChild?.l1 || targetWo?.l1 || selectedQueueItem.avg_length || 6.0);
    const od = Number(targetChild?.size_od || targetWo?.size_od || selectedQueueItem.size_od || 0);
    const wt = Number(targetChild?.size_wt || targetWo?.size_wt || selectedQueueItem.size_wt || 0);

    const inspP = n(inspectedPcs);
    const okP = n(vdiOkPcs);
    const salP = n(vdiSalvagePcs);
    const rejP = n(vdiRejectionPcs);

    const inspMtr = Number((inspP * avg).toFixed(2));
    const okMtr = Number((okP * avg).toFixed(2));
    const salMtr = Number((salP * avg).toFixed(2));
    const rejMtr = Number((rejP * avg).toFixed(2));

    const inspMt = Number(mtFromMtr(inspMtr, od, wt).toFixed(3));
    const okMt = Number(mtFromMtr(okMtr, od, wt).toFixed(3));
    const salMt = Number(mtFromMtr(salMtr, od, wt).toFixed(3));
    const rejMt = Number(mtFromMtr(rejMtr, od, wt).toFixed(3));

    const totalSalvageReasonPcs = salvageReasons.reduce((sum, r) => sum + n(r.pcs), 0);
    const isSalvageBalanced = salP === 0 || salvageReasons.length === 0 || totalSalvageReasonPcs === salP;
    const isPcsBalanced = inspP > 0 && okP + salP + rejP === inspP;

    return {
      inspMtr,
      inspMt,
      okMtr,
      okMt,
      salMtr,
      salMt,
      rejMtr,
      rejMt,
      totalSalvageReasonPcs,
      isSalvageBalanced,
      isPcsBalanced,
    };
  }, [selectedQueueItem, targetWorkOrderId, workOrders, inspectedPcs, vdiOkPcs, vdiSalvagePcs, vdiRejectionPcs, salvageReasons]);

  // Save QC Inspection Entry
  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canModify) {
      toast.error('Permission Denied: Only PPC and QC personnel can save QC inspections.');
      return;
    }
    if (!selectedQueueItem) return;

    const inspP = n(inspectedPcs);
    const okP = n(vdiOkPcs);
    const salP = n(vdiSalvagePcs);
    const rejP = n(vdiRejectionPcs);

    if (inspP <= 0) {
      toast.error('Inspected Nos must be greater than 0.');
      return;
    }

    if (!editingInspection && inspP > selectedQueueItem.available_ht_ok_pcs) {
      toast.error(`Cannot inspect more than Available HT OK pieces (${selectedQueueItem.available_ht_ok_pcs} Nos).`);
      return;
    }

    if (okP + salP + rejP !== inspP) {
      toast.error(`Sum of VDI OK (${okP}) + Salvage (${salP}) + Rejection (${rejP}) must equal Inspected pieces (${inspP}).`);
      return;
    }

    const effectiveWoId = targetWorkOrderId || selectedQueueItem.work_order_id;
    if (
      isHollowBankOrder(selectedQueueItem) ||
      effectiveWoId === HOLLOW_BANK_WO_ID ||
      isHollowBankOrder({ work_order_id: effectiveWoId })
    ) {
      toast.error('QC Inspection entry is not permitted for Hollow Bank buffer inventory.');
      return;
    }
    const targetChild = selectedQueueItem.child_work_orders?.find((c: any) => (c.work_order_id || c.id) === effectiveWoId);
    const targetWo = workOrders.find((w) => w.id === effectiveWoId);
    const displayWoNo = targetChild?.work_order_no || targetWo?.work_order_no || selectedQueueItem.work_order_no;

    const targetChildPlan = rollingPlans.find((p) => p.work_order_id === effectiveWoId);
    const targetRouteId = targetChildPlan?.process_route_id || selectedQueueItem.process_route_id || null;

    setSaving(true);
    try {
      const targetLotNo = (formHeatLotNo.trim() || selectedQueueItem.heat_lot_no || '').trim();
      const lotTag = targetLotNo ? `[LOT: ${targetLotNo}]` : '';
      const userRemarks = (remarks || '').trim();
      const finalRemarks = lotTag ? (userRemarks ? `${lotTag} ${userRemarks}` : lotTag) : (userRemarks || null);

      const basePayload: any = {
        work_order_id: effectiveWoId,
        process_route_id: targetRouteId,
        inspection_date: formDate,
        inspected_pcs: inspP,
        inspected_mtr: formMetrics.inspMtr,
        inspected_mt: formMetrics.inspMt,
        vdi_ok_pcs: okP,
        vdi_ok_mtr: formMetrics.okMtr,
        vdi_ok_mt: formMetrics.okMt,
        vdi_salvage_pcs: salP,
        vdi_salvage_mtr: formMetrics.salMtr,
        vdi_salvage_mt: formMetrics.salMt,
        vdi_rejection_pcs: rejP,
        vdi_rejection_mtr: formMetrics.rejMtr,
        vdi_rejection_mt: formMetrics.rejMt,
        salvage_reasons: salvageReasons,
        remarks: finalRemarks,
        created_by: currentUser?.name || currentUser?.email || 'QC Inspector',
        updated_at: new Date().toISOString(),
      };

      const payload = targetLotNo ? { ...basePayload, heat_lot_no: targetLotNo } : basePayload;

      if (editingInspection) {
        let { error } = await supabase
          .from('qc_inspections')
          .update(payload)
          .eq('id', editingInspection.id);
        if (error && (error.code === '42703' || error.message?.includes('heat_lot_no'))) {
          const retryRes = await supabase
            .from('qc_inspections')
            .update(basePayload)
            .eq('id', editingInspection.id);
          error = retryRes.error;
        }
        if (error) throw error;
        toast.success(`Updated QC Inspection for WO ${displayWoNo}`);
      } else {
        let { error } = await supabase.from('qc_inspections').insert([payload]);
        if (error && (error.code === '42703' || error.message?.includes('heat_lot_no'))) {
          const retryRes = await supabase.from('qc_inspections').insert([basePayload]);
          error = retryRes.error;
        }
        if (error) throw error;
        toast.success(`Recorded QC Inspection for WO ${displayWoNo}: ${okP} OK, ${salP} Salvage`);
      }

      setModalOpen(false);
      loadData();
    } catch (err: any) {
      console.error('Error saving QC inspection:', err);
      toast.error(`Failed to save QC inspection: ${err.message || err}`);
    } finally {
      setSaving(false);
    }
  };

  // Delete an inspection entry
  const handleDelete = async () => {
    if (!deleteTarget) return;
    if (!canModify) {
      toast.error('Permission Denied: Only PPC and QC personnel can delete QC inspections.');
      return;
    }

    setDeleting(true);
    try {
      const { error } = await supabase.from('qc_inspections').delete().eq('id', deleteTarget.id);
      if (error) throw error;

      toast.success(`Deleted QC Inspection record.`);
      setDeleteTarget(null);
      loadData();
    } catch (err: any) {
      console.error('Error deleting QC inspection:', err);
      toast.error(`Failed to delete record: ${err.message || err}`);
    } finally {
      setDeleting(false);
    }
  };

  // --- Post-Rework Handlers & Form Calculations ---
  const availableTargetWos = useMemo(() => {
    if (!reworkTargetWo) return workOrders.filter((w) => !isHollowBankOrder(w));
    return workOrders.filter((w) => w.id !== reworkTargetWo.work_order_id && !isHollowBankOrder(w));
  }, [workOrders, reworkTargetWo]);

  const openReworkModal = (item: QcSalvageQueueItem, inspection?: QcInspection) => {
    if (!canModify) {
      toast.error('Permission Denied: Only PPC and QC personnel can process rework.');
      return;
    }
    setReworkTargetWo(item);
    setReworkTargetInspection(inspection || null);
    setReworkDate(getCurrentDateStr());

    const availPcs = inspection
      ? Number(inspection.vdi_salvage_pcs || 0)
      : item.total_salvage_pcs;

    setReworkVdiOkPcs(String(availPcs));
    setReworkDivertedPcs('0');
    setReworkTargetWoId('');
    setReworkDiversionReason('');
    setReworkRejectionPcs('0');
    setReworkRemarks('');
    setReworkModalOpen(true);
  };

  // Auto-calculate passed VDI OK pieces when rework inputs change
  const handleReworkDivertedChange = (val: string) => {
    setReworkDivertedPcs(val);
    const avail = reworkTargetInspection
      ? Number(reworkTargetInspection.vdi_salvage_pcs || 0)
      : (reworkTargetWo?.total_salvage_pcs || 0);
    const div = parseFloat(val) || 0;
    const rej = parseFloat(reworkRejectionPcs) || 0;
    setReworkVdiOkPcs(String(Math.max(0, avail - div - rej)));
  };

  const handleReworkRejectionChange = (val: string) => {
    setReworkRejectionPcs(val);
    const avail = reworkTargetInspection
      ? Number(reworkTargetInspection.vdi_salvage_pcs || 0)
      : (reworkTargetWo?.total_salvage_pcs || 0);
    const div = parseFloat(reworkDivertedPcs) || 0;
    const rej = parseFloat(val) || 0;
    setReworkVdiOkPcs(String(Math.max(0, avail - div - rej)));
  };

  const reworkFormMetrics = useMemo(() => {
    if (!reworkTargetWo) {
      return {
        availPcs: 0,
        availMtr: 0,
        availMt: 0,
        okPcs: 0,
        okMtr: 0,
        okMt: 0,
        divPcs: 0,
        divMtr: 0,
        divMt: 0,
        rejPcs: 0,
        rejMtr: 0,
        rejMt: 0,
        totalProcessed: 0,
        remainingSalvage: 0,
        isValid: false,
      };
    }

    const avg = reworkTargetWo.avg_length || 6.0;
    const od = reworkTargetWo.size_od || 0;
    const wt = reworkTargetWo.size_wt || 0;

    const availPcs = reworkTargetInspection
      ? Number(reworkTargetInspection.vdi_salvage_pcs || 0)
      : reworkTargetWo.total_salvage_pcs;
    const availMtr = Number((availPcs * avg).toFixed(2));
    const availMt = Number(mtFromMtr(availMtr, od, wt).toFixed(3));

    const okPcs = Math.max(0, n(reworkVdiOkPcs));
    const divPcs = Math.max(0, n(reworkDivertedPcs));
    const rejPcs = Math.max(0, n(reworkRejectionPcs));

    const okMtr = Number((okPcs * avg).toFixed(2));
    const okMt = Number(mtFromMtr(okMtr, od, wt).toFixed(3));

    const divMtr = Number((divPcs * avg).toFixed(2));
    const divMt = Number(mtFromMtr(divMtr, od, wt).toFixed(3));

    const rejMtr = Number((rejPcs * avg).toFixed(2));
    const rejMt = Number(mtFromMtr(rejMtr, od, wt).toFixed(3));

    const totalProcessed = okPcs + divPcs + rejPcs;
    const remainingSalvage = Math.max(0, availPcs - totalProcessed);
    const isValid = totalProcessed > 0 && totalProcessed <= availPcs && (divPcs === 0 || reworkTargetWoId !== '');

    return {
      availPcs,
      availMtr,
      availMt,
      okPcs,
      okMtr,
      okMt,
      divPcs,
      divMtr,
      divMt,
      rejPcs,
      rejMtr,
      rejMt,
      totalProcessed,
      remainingSalvage,
      isValid,
    };
  }, [reworkTargetWo, reworkTargetInspection, reworkVdiOkPcs, reworkDivertedPcs, reworkRejectionPcs, reworkTargetWoId]);

  const handleReworkSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canModify) {
      toast.error('Permission Denied: Only PPC and QC personnel can process rework.');
      return;
    }
    if (!reworkTargetWo) return;

    if (!reworkFormMetrics.isValid) {
      if (reworkFormMetrics.totalProcessed <= 0) {
        toast.error('Please enter at least 1 piece to process into VDI OK, Diverted, or Rejection.');
        return;
      }
      if (reworkFormMetrics.totalProcessed > reworkFormMetrics.availPcs) {
        toast.error(`Total processed (${reworkFormMetrics.totalProcessed} Nos) exceeds available salvage (${reworkFormMetrics.availPcs} Nos).`);
        return;
      }
      if (reworkFormMetrics.divPcs > 0 && !reworkTargetWoId) {
        toast.error('Please select a Target Work Order for the diverted quantity.');
        return;
      }
      if (
        reworkFormMetrics.divPcs > 0 &&
        (reworkTargetWoId === HOLLOW_BANK_WO_ID || isHollowBankOrder({ work_order_id: reworkTargetWoId }))
      ) {
        toast.error('Diverting rework directly to Hollow Bank is not permitted via this form.');
        return;
      }
    }

    setReworkSaving(true);
    try {
      const res = await fetch('/api/qc/rework', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          work_order_id: reworkTargetWo.work_order_id,
          inspection_id: reworkTargetInspection?.id || null,
          rework_date: reworkDate,
          vdi_ok_pcs: reworkFormMetrics.okPcs,
          diverted_pcs: reworkFormMetrics.divPcs,
          target_work_order_id: reworkTargetWoId || null,
          diversion_reason: reworkDiversionReason || null,
          rejection_pcs: reworkFormMetrics.rejPcs,
          remarks: reworkRemarks,
          processed_by: currentUser?.name || currentUser?.email || 'QC Inspector',
        }),
      });

      const resData = await res.json();
      if (!res.ok || !resData.success) {
        throw new Error(resData.error || 'Failed to process VDI Salvage rework.');
      }

      const summaryParts = [
        reworkFormMetrics.okPcs > 0 ? `${reworkFormMetrics.okPcs} Nos -> VDI OK` : null,
        reworkFormMetrics.divPcs > 0 ? `${reworkFormMetrics.divPcs} Nos -> Diverted` : null,
        reworkFormMetrics.rejPcs > 0 ? `${reworkFormMetrics.rejPcs} Nos -> Scrapped` : null,
      ].filter(Boolean);

      toast.success(
        `Successfully processed rework for WO ${reworkTargetWo.work_order_no}: ${summaryParts.join(', ')}`
      );

      setReworkModalOpen(false);
      setReworkTargetWo(null);
      setReworkTargetInspection(null);
      await loadData();
    } catch (err: any) {
      console.error('Error submitting rework disposition:', err);
      toast.error(err.message || 'Failed to record rework disposition.');
    } finally {
      setReworkSaving(false);
    }
  };

  // Handle Excel Export for QC & VDI
  const handleExportExcel = async () => {
    setExportingExcel(true);
    try {
      // 1. Build Queue Export Data
      const queueExportData: Record<string, any>[] = filteredQueue.map((item, idx) => ({
        '#': idx + 1,
        'Work Order No': item.work_order_no,
        'Order Type': item.is_master ? 'Master Campaign' : item.is_child ? 'Child WO' : 'Standard WO',
        'Feeder Source': item.feeder_source_label || 'Heat Treatment OK',
        'HT / Lot No': item.heat_lots && item.heat_lots.length > 0
          ? item.heat_lots.map((l) => l.lot_no).join(', ')
          : item.heat_lot_no || '—',
        'Customer': item.customer_name || '—',
        'Specification': item.specification || '—',
        'Size OD (mm)': item.size_od,
        'Size WT (mm)': item.size_wt,
        'Pipe Length (m)': item.l1 && item.l2 ? `${item.l1} - ${item.l2}m` : `${item.avg_length}m`,
        'Total Feeder OK (Pcs)': item.ht_ok_pcs,
        'Total Feeder OK (Mtr)': Number(item.ht_ok_mtr.toFixed(2)),
        'Total Feeder OK (MT)': Number(item.ht_ok_mt.toFixed(3)),
        'Already Inspected (Pcs)': item.already_inspected_pcs,
        'Available for Inspection (Pcs)': item.available_ht_ok_pcs,
        'Available for Inspection (Mtr)': Number(item.available_ht_ok_mtr.toFixed(2)),
        'Available for Inspection (MT)': Number(item.available_ht_ok_mt.toFixed(3)),
      }));

      if (queueExportData.length > 0) {
        queueExportData.push({
          '#': 'TOTAL',
          'Work Order No': `${filteredQueue.length} Orders`,
          'Order Type': '—',
          'Feeder Source': '—',
          'HT / Lot No': '—',
          'Customer': '—',
          'Specification': '—',
          'Size OD (mm)': '—' as any,
          'Size WT (mm)': '—' as any,
          'Pipe Length (m)': '—',
          'Total Feeder OK (Pcs)': filteredQueue.reduce((s, i) => s + (i.ht_ok_pcs || 0), 0),
          'Total Feeder OK (Mtr)': Number(filteredQueue.reduce((s, i) => s + (i.ht_ok_mtr || 0), 0).toFixed(2)),
          'Total Feeder OK (MT)': Number(filteredQueue.reduce((s, i) => s + (i.ht_ok_mt || 0), 0).toFixed(3)),
          'Already Inspected (Pcs)': filteredQueue.reduce((s, i) => s + (i.already_inspected_pcs || 0), 0),
          'Available for Inspection (Pcs)': filteredQueue.reduce((s, i) => s + (i.available_ht_ok_pcs || 0), 0),
          'Available for Inspection (Mtr)': Number(filteredQueue.reduce((s, i) => s + (i.available_ht_ok_mtr || 0), 0).toFixed(2)),
          'Available for Inspection (MT)': Number(filteredQueue.reduce((s, i) => s + (i.available_ht_ok_mt || 0), 0).toFixed(3)),
        });
      }

      // 2. Build Salvage Export Data
      const salvageExportData: Record<string, any>[] = filteredSalvageQueue.map((item, idx) => ({
        '#': idx + 1,
        'Work Order No': item.work_order_no,
        'Customer': item.customer_name || '—',
        'Specification': item.specification || '—',
        'Size OD (mm)': item.size_od,
        'Size WT (mm)': item.size_wt,
        'Avg Length (m)': item.avg_length,
        'Pending Salvage (Pcs)': item.total_salvage_pcs,
        'Pending Salvage (Mtr)': Number(item.total_salvage_mtr.toFixed(2)),
        'Pending Salvage (MT)': Number(item.total_salvage_mt.toFixed(3)),
        'Defects Requiring Rework': item.salvage_reasons && item.salvage_reasons.length > 0
          ? item.salvage_reasons.map((r) => `${r.reason}: ${r.pcs} Nos${r.remarks ? ` (${r.remarks})` : ''}`).join('; ')
          : 'General Salvage',
        'Inspection Logs Count': item.inspections.length,
        'Latest Inspection Date': item.inspections[0]?.inspection_date || '—',
      }));

      if (salvageExportData.length > 0) {
        salvageExportData.push({
          '#': 'TOTAL',
          'Work Order No': `${filteredSalvageQueue.length} Orders`,
          'Customer': '—',
          'Specification': '—',
          'Size OD (mm)': '—' as any,
          'Size WT (mm)': '—' as any,
          'Avg Length (m)': '—' as any,
          'Pending Salvage (Pcs)': filteredSalvageQueue.reduce((s, i) => s + (i.total_salvage_pcs || 0), 0),
          'Pending Salvage (Mtr)': Number(filteredSalvageQueue.reduce((s, i) => s + (i.total_salvage_mtr || 0), 0).toFixed(2)),
          'Pending Salvage (MT)': Number(filteredSalvageQueue.reduce((s, i) => s + (i.total_salvage_mt || 0), 0).toFixed(3)),
          'Defects Requiring Rework': '—',
          'Inspection Logs Count': filteredSalvageQueue.reduce((s, i) => s + (i.inspections?.length || 0), 0),
          'Latest Inspection Date': '—',
        });
      }

      // 3. Build History Export Data
      const historyExportData: Record<string, any>[] = filteredHistory.map((item, idx) => {
        const reasons = Array.isArray(item.salvage_reasons) ? item.salvage_reasons : [];
        const reasonsStr = reasons.length > 0
          ? reasons.map((r) => `${r.reason}: ${r.pcs} Nos${r.remarks ? ` (${r.remarks})` : ''}`).join('; ')
          : '—';

        return {
          '#': idx + 1,
          'Inspection Date': item.inspection_date,
          'Work Order No': item.work_order_no,
          'HT / Lot No': item.heat_lot_no || '—',
          'Customer': item.customer_name || '—',
          'Specification': item.specification || '—',
          'Size OD (mm)': item.size_od || '—',
          'Size WT (mm)': item.size_wt || '—',
          'Inspected (Pcs)': item.inspected_pcs,
          'Inspected (Mtr)': Number((item.inspected_mtr || 0).toFixed(2)),
          'Inspected (MT)': Number((item.inspected_mt || 0).toFixed(3)),
          'VDI OK (Pcs)': item.vdi_ok_pcs,
          'VDI OK (Mtr)': Number((item.vdi_ok_mtr || 0).toFixed(2)),
          'VDI OK (MT)': Number((item.vdi_ok_mt || 0).toFixed(3)),
          'VDI Salvage (Pcs)': item.vdi_salvage_pcs,
          'VDI Salvage (Mtr)': Number((item.vdi_salvage_mtr || 0).toFixed(2)),
          'VDI Salvage (MT)': Number((item.vdi_salvage_mt || 0).toFixed(3)),
          'VDI Rejection (Pcs)': item.vdi_rejection_pcs,
          'VDI Rejection (Mtr)': Number((item.vdi_rejection_mtr || 0).toFixed(2)),
          'VDI Rejection (MT)': Number((item.vdi_rejection_mt || 0).toFixed(3)),
          'Salvage Reasons': reasonsStr,
          'Inspector': item.created_by || '—',
          'Remarks': item.remarks || '',
        };
      });

      if (historyExportData.length > 0) {
        historyExportData.push({
          '#': 'TOTAL',
          'Inspection Date': `${filteredHistory.length} Inspections`,
          'Work Order No': '—',
          'HT / Lot No': '—',
          'Customer': '—',
          'Specification': '—',
          'Size OD (mm)': '—' as any,
          'Size WT (mm)': '—' as any,
          'Inspected (Pcs)': filteredHistory.reduce((s, i) => s + (i.inspected_pcs || 0), 0),
          'Inspected (Mtr)': Number(filteredHistory.reduce((s, i) => s + (i.inspected_mtr || 0), 0).toFixed(2)),
          'Inspected (MT)': Number(filteredHistory.reduce((s, i) => s + (i.inspected_mt || 0), 0).toFixed(3)),
          'VDI OK (Pcs)': filteredHistory.reduce((s, i) => s + (i.vdi_ok_pcs || 0), 0),
          'VDI OK (Mtr)': Number(filteredHistory.reduce((s, i) => s + (i.vdi_ok_mtr || 0), 0).toFixed(2)),
          'VDI OK (MT)': Number(filteredHistory.reduce((s, i) => s + (i.vdi_ok_mt || 0), 0).toFixed(3)),
          'VDI Salvage (Pcs)': filteredHistory.reduce((s, i) => s + (i.vdi_salvage_pcs || 0), 0),
          'VDI Salvage (Mtr)': Number(filteredHistory.reduce((s, i) => s + (i.vdi_salvage_mtr || 0), 0).toFixed(2)),
          'VDI Salvage (MT)': Number(filteredHistory.reduce((s, i) => s + (i.vdi_salvage_mt || 0), 0).toFixed(3)),
          'VDI Rejection (Pcs)': filteredHistory.reduce((s, i) => s + (i.vdi_rejection_pcs || 0), 0),
          'VDI Rejection (Mtr)': Number(filteredHistory.reduce((s, i) => s + (i.vdi_rejection_mtr || 0), 0).toFixed(2)),
          'VDI Rejection (MT)': Number(filteredHistory.reduce((s, i) => s + (i.vdi_rejection_mt || 0), 0).toFixed(3)),
          'Salvage Reasons': '—',
          'Inspector': '—',
          'Remarks': '',
        });
      }

      // Prioritize active tab sheet first
      const allSheets = [
        { key: 'queue', name: 'Inspection Queue', data: queueExportData },
        { key: 'salvage', name: 'VDI Salvage', data: salvageExportData },
        { key: 'history', name: 'Inspection History', data: historyExportData },
      ];

      const sortedSheets = [
        ...allSheets.filter((s) => s.key === activeTab),
        ...allSheets.filter((s) => s.key !== activeTab),
      ].filter((s) => s.data.length > 0);

      if (sortedSheets.length === 0) {
        toast.error('No data available to export.');
        return;
      }

      const dateStr = new Date().toISOString().slice(0, 10);
      const fileName = `QC_VDI_Inspection_Report_${dateStr}.xlsx`;

      await exportSheetsToExcel(
        sortedSheets.map((s) => ({ name: s.name, data: s.data })),
        fileName
      );
      toast.success(`Exported ${sortedSheets.length} sheet(s) to ${fileName}`);
    } catch (err: any) {
      console.error('Failed to export QC data to Excel:', err);
      toast.error('Export failed: ' + (err?.message || err));
    } finally {
      setExportingExcel(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-50/60 dark:bg-slate-950 p-4 sm:p-6 lg:p-8 space-y-6 text-slate-900 dark:text-slate-100">
      {/* Header Banner */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 border-b border-slate-200 dark:border-slate-800 pb-5">
        <div>
          <div className="flex items-center gap-2.5">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-blue-600 text-white shadow-md shadow-blue-500/20">
              <ClipboardCheck size={22} />
            </div>
            <div>
              <h1 className="text-xl font-bold text-slate-900 dark:text-white tracking-tight">
                QC & VDI Inspection Form
              </h1>
              <p className="text-xs text-slate-500 dark:text-slate-400 font-medium mt-0.5">
                Quality gate verifying Heat Treatment OK output before releasing WIP to Finishing Line
              </p>
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2 self-start sm:self-auto">
          {canModify ? (
            <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-50 dark:bg-emerald-950/60 border border-emerald-200 dark:border-emerald-800 px-3 py-1 text-xs font-semibold text-emerald-800 dark:text-emerald-300">
              <ShieldCheck size={14} className="text-emerald-600 dark:text-emerald-400" />
              Full QC & PPC Authority
            </span>
          ) : (
            <span className="inline-flex items-center gap-1.5 rounded-full bg-amber-50 dark:bg-amber-950/60 border border-amber-200 dark:border-amber-800 px-3 py-1 text-xs font-semibold text-amber-800 dark:text-amber-300" title="PPC and QC departments have create/edit permission">
              <Lock size={13} className="text-amber-600 dark:text-amber-400" />
              Read-Only Access
            </span>
          )}

          <button
            type="button"
            onClick={handleExportExcel}
            disabled={exportingExcel}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-1.5 text-xs font-semibold text-slate-700 dark:text-slate-200 shadow-sm hover:bg-slate-50 dark:hover:bg-slate-700 active:scale-95 transition-all cursor-pointer disabled:opacity-50"
            title="Export QC Inspection data to Excel (.xlsx)"
          >
            <FileSpreadsheet size={13} className="text-emerald-600 dark:text-emerald-400" />
            {exportingExcel ? 'Exporting...' : 'Excel Export'}
          </button>

          <button
            type="button"
            onClick={loadData}
            disabled={loading}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-1.5 text-xs font-semibold text-slate-700 dark:text-slate-200 shadow-sm hover:bg-slate-50 dark:hover:bg-slate-700 active:scale-95 transition-all cursor-pointer"
            title="Refresh Inspection Queue and History"
          >
            <RefreshCw size={13} className={loading ? 'animate-spin text-blue-600 dark:text-blue-400' : 'text-slate-500 dark:text-slate-400'} />
            Refresh
          </button>
        </div>
      </div>

      {/* Permission Callout if Read-Only */}
      {!canModify && !loadingUser && (
        <div className="rounded-xl border border-amber-200 dark:border-amber-800/80 bg-amber-50/80 dark:bg-amber-950/40 p-3.5 flex items-start gap-3 text-xs text-amber-900 dark:text-amber-200">
          <Info size={18} className="text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
          <div>
            <span className="font-bold">Viewing in Read-Only Mode:</span> You can explore pending orders in the QC Inspection queue and review historical inspection logs. Recording new inspections and modifying entries is restricted to the <strong>PPC and QC</strong> departments (or System Administrators).
          </div>
        </div>
      )}

      {/* Top Metric Cards */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-2 lg:grid-cols-5">
        {/* Pending HT OK WIP */}
        <div className="rounded-xl border border-orange-200 dark:border-orange-900/50 bg-gradient-to-br from-orange-50/80 to-white dark:from-orange-950/30 dark:to-slate-900 p-4 shadow-sm">
          <div className="text-xs font-bold text-orange-800 dark:text-orange-300 uppercase tracking-wider">Pending QC Inspection</div>
          <div className="mt-2 flex items-baseline gap-1.5">
            <span className="font-mono text-2xl font-black text-orange-950 dark:text-orange-100">{fmt(kpis.pendingPcs)}</span>
            <span className="text-xs font-semibold text-orange-700 dark:text-orange-400">Nos</span>
          </div>
          <div className="mt-1 text-xs text-orange-700/80 dark:text-orange-400/80 font-mono">
            {fmt(kpis.pendingMt, ' MT')} from Heat Treatment
          </div>
        </div>

        {/* Inspected Today */}
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 shadow-sm">
          <div className="text-xs font-bold text-slate-600 dark:text-slate-400 uppercase tracking-wider">Inspected Today</div>
          <div className="mt-2 flex items-baseline gap-1.5">
            <span className="font-mono text-2xl font-black text-slate-900 dark:text-slate-100">{fmt(kpis.inspectedTodayPcs)}</span>
            <span className="text-xs font-semibold text-slate-600 dark:text-slate-400">Nos</span>
          </div>
          <div className="mt-1 text-xs text-slate-500 dark:text-slate-400 font-mono">
            {fmt(kpis.inspectedTodayMt, ' MT')} total checked
          </div>
        </div>

        {/* VDI OK Today */}
        <div className="rounded-xl border border-emerald-200 dark:border-emerald-900/50 bg-gradient-to-br from-emerald-50/70 to-white dark:from-emerald-950/30 dark:to-slate-900 p-4 shadow-sm">
          <div className="text-xs font-bold text-emerald-800 dark:text-emerald-300 uppercase tracking-wider">VDI OK Today</div>
          <div className="mt-2 flex items-baseline gap-1.5">
            <span className="font-mono text-2xl font-black text-emerald-950 dark:text-emerald-100">{fmt(kpis.vdiOkTodayPcs)}</span>
            <span className="text-xs font-semibold text-emerald-700 dark:text-emerald-400">Nos</span>
          </div>
          <div className="mt-1 text-xs text-emerald-700 dark:text-emerald-400 font-mono">
            {fmt(kpis.vdiOkTodayMt, ' MT')} passed to Finishing
          </div>
        </div>

        {/* VDI Salvage Pending Rework */}
        <div
          onClick={() => setActiveTab('salvage')}
          className="rounded-xl border border-amber-300 dark:border-amber-800/60 bg-gradient-to-br from-amber-50/80 to-white dark:from-amber-950/30 dark:to-slate-900 p-4 shadow-sm cursor-pointer hover:border-amber-400 dark:hover:border-amber-700 hover:shadow-md transition-all group"
          title="Click to view VDI Salvage & Rework Queue"
        >
          <div className="flex items-center justify-between">
            <div className="text-xs font-bold text-amber-800 dark:text-amber-300 uppercase tracking-wider">VDI Salvage Pending</div>
            <span className="text-[10px] font-semibold bg-amber-200/80 dark:bg-amber-900/60 text-amber-900 dark:text-amber-200 px-1.5 py-0.5 rounded group-hover:bg-amber-300 dark:group-hover:bg-amber-800 transition-colors">
              Queue →
            </span>
          </div>
          <div className="mt-2 flex items-baseline gap-1.5">
            <span className="font-mono text-2xl font-black text-amber-950 dark:text-amber-100">{fmt(kpis.totalPendingSalvagePcs)}</span>
            <span className="text-xs font-semibold text-amber-700 dark:text-amber-400">Nos</span>
          </div>
          <div className="mt-1 text-xs text-amber-700 dark:text-amber-400 font-mono">
            {fmt(kpis.totalPendingSalvageMt, ' MT')} reworkable ({fmt(kpis.salvageTodayPcs)} logged today)
          </div>
        </div>

        {/* VDI Rejection Today */}
        <div className="rounded-xl border border-rose-200 dark:border-rose-900/50 bg-gradient-to-br from-rose-50/70 to-white dark:from-rose-950/30 dark:to-slate-900 p-4 shadow-sm">
          <div className="text-xs font-bold text-rose-800 dark:text-rose-300 uppercase tracking-wider">VDI Rejection Today</div>
          <div className="mt-2 flex items-baseline gap-1.5">
            <span className="font-mono text-2xl font-black text-rose-950 dark:text-rose-100">{fmt(kpis.rejTodayPcs)}</span>
            <span className="text-xs font-semibold text-rose-700 dark:text-rose-400">Nos</span>
          </div>
          <div className="mt-1 text-xs text-rose-700 dark:text-rose-400 font-mono">
            {fmt(kpis.rejTodayMt, ' MT')} scrapped
          </div>
        </div>
      </div>

      {/* Tabs */}
      <div className="flex border-b border-slate-200 dark:border-slate-800 space-x-6 text-sm font-semibold">
        <button
          type="button"
          onClick={() => setActiveTab('queue')}
          className={`pb-3.5 flex items-center gap-2 border-b-2 transition-all duration-150 active:scale-[0.97] cursor-pointer select-none ${
            activeTab === 'queue'
              ? 'border-blue-600 text-blue-600 dark:text-blue-400 font-bold'
              : 'border-transparent text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200'
          }`}
        >
          <Layers size={16} />
          Pending Inspection Queue
          <span className="rounded-full bg-blue-100 dark:bg-blue-950/70 text-blue-800 dark:text-blue-300 border border-blue-200 dark:border-blue-800 px-2 py-0.5 text-xs font-bold font-mono">
            {queueItems.length}
          </span>
        </button>

        <button
          type="button"
          onClick={() => setActiveTab('salvage')}
          className={`pb-3.5 flex items-center gap-2 border-b-2 transition-all duration-150 active:scale-[0.97] cursor-pointer select-none ${
            activeTab === 'salvage'
              ? 'border-amber-600 text-amber-700 dark:text-amber-400 font-bold'
              : 'border-transparent text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200'
          }`}
        >
          <Wrench size={16} />
          VDI Salvage & Rework
          <span
            className={`rounded-full px-2 py-0.5 text-xs font-bold font-mono border ${
              salvageQueueItems.length > 0
                ? 'bg-amber-100 dark:bg-amber-950/70 text-amber-900 dark:text-amber-300 border-amber-300 dark:border-amber-800 font-black'
                : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700'
            }`}
          >
            {salvageQueueItems.length}
          </span>
        </button>

        <button
          type="button"
          onClick={() => setActiveTab('history')}
          className={`pb-3.5 flex items-center gap-2 border-b-2 transition-all duration-150 active:scale-[0.97] cursor-pointer select-none ${
            activeTab === 'history'
              ? 'border-blue-600 text-blue-600 dark:text-blue-400 font-bold'
              : 'border-transparent text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200'
          }`}
        >
          <ClipboardCheck size={16} />
          Inspection History Logs
          <span className="rounded-full bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-slate-700 px-2 py-0.5 text-xs font-bold font-mono">
            {qcInspections.length}
          </span>
        </button>
      </div>

      {/* TAB 1: PENDING INSPECTION QUEUE */}
      {activeTab === 'queue' && (
        <div className="space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 bg-white dark:bg-slate-900 p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 shadow-sm">
            <div className="flex-1 max-w-sm">
              <label className="block text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-1">
                Quick Select Order to Inspect
              </label>
              <WorkOrderSelect
                value=""
                onChange={(woId) => {
                  const item = queueItems.find((q) => q.work_order_id === woId);
                  if (item) {
                    openRecordModal(item);
                  }
                }}
                workOrders={queueItems.map((q) => ({
                  id: q.work_order_id,
                  work_order_no: q.work_order_no,
                  customer_name: q.customer_name,
                  grade: q.specification,
                  size_od: q.size_od,
                  size_wt: q.size_wt,
                  avg_length: q.avg_length,
                  available_pcs: q.available_ht_ok_pcs,
                  available_mtr: q.available_ht_ok_mtr,
                }))}
                placeholder="Select / Search WO to inspect..."
                searchPlaceholder="Search queue by WO#, customer, size..."
                showWipBadge
                buttonClassName="text-xs min-h-[38px]"
              />
            </div>
            <div className="relative flex-1 max-w-sm">
              <label className="block text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-1">
                Filter Queue List
              </label>
              <div className="relative">
                <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 dark:text-slate-500" />
                <input
                  type="text"
                  aria-label="Search inspection queue by work order number, lot number, customer, or specification"
                  value={queueSearch}
                  onChange={(e) => setQueueSearch(e.target.value)}
                  placeholder="Filter by WO#, Lot, Customer..."
                  className="w-full pl-8 pr-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-blue-500 min-h-[38px]"
                />
              </div>
            </div>
            <div className="text-xs text-slate-500 dark:text-slate-400 font-medium self-end sm:self-center">
              Showing <span className="font-bold text-slate-800 dark:text-slate-200">{filteredQueue.length}</span> awaiting QC
            </div>
          </div>

          <div className="rounded-xl border border-slate-200/90 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-sm overflow-hidden">
            {loading ? (
              <div className="overflow-auto max-h-[70vh] relative" aria-busy="true" aria-label="Loading Heat Treatment inspection queue">
                <table className="min-w-full text-left text-xs">
                  <thead className="sticky top-0 z-20 bg-slate-100 dark:bg-slate-800 border-b border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 font-semibold shadow-2xs">
                    <tr>
                      <th className="py-3 px-3.5">Work Order #</th>
                      <th className="py-3 px-3">HT Lot No.</th>
                      <th className="py-3 px-3">Customer</th>
                      <th className="py-3 px-3">Specification</th>
                      <th className="py-3 px-3 text-right">OD x WT</th>
                      <th className="py-3 px-3 text-right">Length</th>
                      <th className="py-3 px-3 text-right bg-orange-50/50 dark:bg-orange-950/40">Total Feeder OK</th>
                      <th className="py-3 px-3 text-right">Already Inspected</th>
                      <th className="py-3 px-3 text-right bg-blue-50/50 dark:bg-blue-950/40">Available for Inspection</th>
                      <th className="py-3 px-3.5 text-center">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {Array.from({ length: 4 }).map((_, i) => (
                      <tr key={i} className="animate-pulse border-b border-slate-100 dark:border-slate-800">
                        <td className="py-3 px-3.5"><div className="h-4 w-28 bg-slate-200 dark:bg-slate-700 rounded" /><div className="mt-1 h-3 w-16 bg-slate-100 dark:bg-slate-800 rounded" /></td>
                        <td className="py-3 px-3"><div className="h-5 w-20 bg-amber-100/70 dark:bg-amber-900/50 rounded" /></td>
                        <td className="py-3 px-3"><div className="h-4 w-24 bg-slate-200 dark:bg-slate-700 rounded" /></td>
                        <td className="py-3 px-3"><div className="h-4 w-20 bg-slate-200 dark:bg-slate-700 rounded" /></td>
                        <td className="py-3 px-3 text-right"><div className="h-4 w-16 bg-slate-200 dark:bg-slate-700 rounded ml-auto" /></td>
                        <td className="py-3 px-3 text-right"><div className="h-4 w-14 bg-slate-200 dark:bg-slate-700 rounded ml-auto" /></td>
                        <td className="py-3 px-3 text-right bg-orange-50/30 dark:bg-orange-950/20"><div className="h-4 w-14 bg-orange-200/60 dark:bg-orange-800/40 rounded ml-auto" /></td>
                        <td className="py-3 px-3 text-right"><div className="h-4 w-12 bg-slate-200 dark:bg-slate-700 rounded ml-auto" /></td>
                        <td className="py-3 px-3 text-right bg-blue-50/30 dark:bg-blue-950/20"><div className="h-4 w-16 bg-blue-200/60 dark:bg-blue-800/40 rounded ml-auto" /></td>
                        <td className="py-3 px-3.5 text-center"><div className="h-7 w-20 bg-blue-200/80 dark:bg-blue-800/60 rounded mx-auto" /></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : filteredQueue.length === 0 ? (
              <div className="p-12 text-center text-sm text-slate-500 dark:text-slate-400 space-y-1">
                <CheckCircle2 size={32} className="mx-auto text-emerald-500 mb-1" />
                <div className="font-bold text-slate-800 dark:text-slate-200">Inspection Queue is Clear</div>
                <div className="text-xs text-slate-400 dark:text-slate-500">
                  {queueSearch ? 'No orders match your search criteria.' : 'All Heat Treatment OK material has been inspected.'}
                </div>
              </div>
            ) : (
              <>
                {/* 1. Mobile Responsive Queue Cards (< 768px) */}
                <div className="grid grid-cols-1 gap-2.5 p-2.5 md:hidden">
                  {filteredQueue.map((item) => (
                    <div
                      key={item.work_order_id}
                      className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-800/80 p-3 shadow-2xs space-y-2.5"
                    >
                      <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-700/60 pb-2">
                        <div>
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <span className="font-mono font-bold text-sm text-slate-900 dark:text-slate-100">
                              {item.work_order_no}
                            </span>
                            {item.is_master && (
                              <span className="rounded bg-indigo-50 dark:bg-indigo-950/70 border border-indigo-200 dark:border-indigo-800 px-1.5 py-0.5 text-[10px] font-bold text-indigo-700 dark:text-indigo-300">
                                Master
                              </span>
                            )}
                            {item.is_child && (
                              <span className="rounded bg-teal-50 dark:bg-teal-950/70 border border-teal-200 dark:border-teal-800 px-1.5 py-0.5 text-[10px] font-bold text-teal-700 dark:text-teal-300">
                                Child
                              </span>
                            )}
                          </div>
                          <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate max-w-[200px]">
                            {item.customer_name || 'Commercial Tube'}
                          </div>
                        </div>
                        {item.heat_lot_no && (
                          <span className="font-mono font-bold text-[10px] px-2 py-0.5 rounded bg-amber-50 dark:bg-amber-950/60 text-amber-900 dark:text-amber-200 border border-amber-300 dark:border-amber-800">
                            {item.heat_lot_no}
                          </span>
                        )}
                      </div>

                      <div className="grid grid-cols-2 gap-2 text-xs">
                        <div>
                          <span className="text-[10px] text-slate-400 block">Dimensions:</span>
                          <span className="font-mono font-semibold text-slate-800 dark:text-slate-200">
                            {item.size_od} × {item.size_wt} mm
                          </span>
                        </div>
                        <div>
                          <span className="text-[10px] text-slate-400 block">Length:</span>
                          <span className="font-mono font-semibold text-slate-800 dark:text-slate-200">
                            {item.l1 && item.l2 ? `${item.l1}-${item.l2}m` : `${item.avg_length}m`}
                          </span>
                        </div>
                      </div>

                      <div className="flex items-center justify-between rounded-lg bg-blue-50/60 dark:bg-blue-950/30 border border-blue-100 dark:border-blue-900/40 p-2 text-xs">
                        <div>
                          <span className="text-[10px] text-blue-600 dark:text-blue-400 font-semibold block">Available to Inspect:</span>
                          <span className="font-mono font-black text-sm text-blue-900 dark:text-blue-200">
                            {fmt(item.available_ht_ok_pcs)} Nos
                          </span>
                          <span className="text-[10px] font-mono text-blue-700 dark:text-blue-300 ml-1">
                            ({fmt(item.available_ht_ok_mt, ' MT')})
                          </span>
                        </div>
                        <button
                          type="button"
                          onClick={() => openRecordModal(item)}
                          disabled={!canModify}
                          className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-3.5 py-2 text-xs font-bold text-white shadow hover:bg-blue-700 active:scale-95 disabled:opacity-40 min-h-[40px] cursor-pointer"
                        >
                          <ClipboardCheck size={14} />
                          Inspect
                        </button>
                      </div>
                    </div>
                  ))}
                </div>

                {/* 2. Desktop Queue Table (>= 768px) */}
                <div className="hidden md:block overflow-auto max-h-[70vh] relative">
                  <table className="min-w-full text-left text-xs">
                  <thead className="sticky top-0 z-20 bg-slate-100 dark:bg-slate-800 border-b border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 font-semibold shadow-2xs">
                    <tr>
                      <th className="py-3 px-3.5">Work Order #</th>
                      <th className="py-3 px-3">HT Lot No.</th>
                      <th className="py-3 px-3">Customer</th>
                      <th className="py-3 px-3">Specification</th>
                      <th className="py-3 px-3 text-right">OD x WT</th>
                      <th className="py-3 px-3 text-right">Length</th>
                      <th className="py-3 px-3 text-right bg-orange-50/50 dark:bg-orange-950/40">Total Feeder OK</th>
                      <th className="py-3 px-3 text-right">Already Inspected</th>
                      <th className="py-3 px-3 text-right bg-blue-50/50 dark:bg-blue-950/40 font-bold text-blue-950 dark:text-blue-300">
                        Available for Inspection
                      </th>
                      <th className="py-3 px-3.5 text-center">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {filteredQueue.map((item) => (
                      <tr key={item.work_order_id} className="hover:bg-slate-50/60 dark:hover:bg-slate-800/50 transition-colors">
                        <td className="py-3 px-3.5 font-bold font-mono text-slate-900 dark:text-slate-100 text-sm">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <span>{item.work_order_no}</span>
                            {item.is_master && (
                              <span className="rounded bg-indigo-50 dark:bg-indigo-950/70 border border-indigo-200 dark:border-indigo-800 px-1.5 py-0.5 text-[10px] font-bold text-indigo-700 dark:text-indigo-300">
                                Master Campaign
                              </span>
                            )}
                            {item.is_child && (
                              <span className="rounded bg-teal-50 dark:bg-teal-950/70 border border-teal-200 dark:border-teal-800 px-1.5 py-0.5 text-[10px] font-bold text-teal-700 dark:text-teal-300" title={item.master_wo_no ? `Child of Master WO ${item.master_wo_no}` : 'Child Work Order'}>
                                Child WO
                              </span>
                            )}
                          </div>
                          {item.feeder_source_label && (
                            <div className="mt-1 flex items-center gap-1 flex-wrap">
                              <span className="inline-flex items-center gap-1 rounded bg-blue-50 dark:bg-blue-950/60 border border-blue-200 dark:border-blue-800 text-blue-700 dark:text-blue-300 px-1.5 py-0.5 text-[10px] font-bold">
                                Feeder: {item.feeder_source_label}
                              </span>
                              {item.is_child && item.master_wo_no && (
                                <span className="text-[10px] text-slate-500 dark:text-slate-400 font-normal">
                                  (via {item.master_wo_no})
                                </span>
                              )}
                            </div>
                          )}
                          {item.is_master && Array.isArray(item.child_work_orders) && item.child_work_orders.length > 0 && (
                            <div className="mt-1 flex items-center gap-1 flex-wrap">
                              <span className="inline-flex items-center gap-1 rounded bg-indigo-50 dark:bg-indigo-950/60 border border-indigo-200 dark:border-indigo-800 text-indigo-700 dark:text-indigo-300 px-1.5 py-0.5 text-[10px] font-semibold">
                                Child Orders ({item.child_work_orders.length}): {item.child_work_orders.map((c: any) => c.work_order_no).filter(Boolean).join(', ')}
                              </span>
                            </div>
                          )}
                        </td>
                        <td className="py-3 px-3">
                          {item.heat_lots && item.heat_lots.length > 1 ? (
                            <span className="inline-flex items-center px-2 py-0.5 rounded text-[11px] font-mono font-bold bg-amber-50 dark:bg-amber-950/60 text-amber-900 dark:text-amber-200 border border-amber-300 dark:border-amber-800 shadow-2xs" title={item.heat_lots.map((l) => l.lot_no).join(', ')}>
                              {item.heat_lots.length} Lots
                            </span>
                          ) : item.heat_lot_no ? (
                            <span className="inline-flex items-center px-2 py-0.5 rounded text-[11px] font-mono font-bold bg-amber-50 dark:bg-amber-950/60 text-amber-900 dark:text-amber-200 border border-amber-300 dark:border-amber-800 shadow-2xs">
                              {item.heat_lot_no}
                            </span>
                          ) : (
                            <span className="text-slate-400 dark:text-slate-500 font-mono text-xs">—</span>
                          )}
                        </td>
                        <td className="py-3 px-3 text-slate-700 dark:text-slate-300 max-w-[150px] truncate">
                          {item.customer_name || '—'}
                        </td>
                        <td className="py-3 px-3 text-slate-600 dark:text-slate-400 max-w-[140px] truncate" title={item.specification || '—'}>
                          {item.specification || '—'}
                        </td>
                        <td className="py-3 px-3 text-right font-mono tabular-nums tracking-tight text-slate-800 dark:text-slate-200">
                          {item.size_od} × {item.size_wt} mm
                        </td>
                        <td className="py-3 px-3 text-right font-mono tabular-nums tracking-tight text-slate-600 dark:text-slate-400">
                          {item.l1 && item.l2 ? `${item.l1} - ${item.l2}m` : `${item.avg_length}m`}
                        </td>
                        <td className="py-3 px-3 text-right font-mono tabular-nums tracking-tight bg-orange-50/30 dark:bg-orange-950/20 text-orange-950 dark:text-orange-200">
                          <div className="font-bold">{item.ht_ok_pcs > 0 ? `${fmt(item.ht_ok_pcs)} Nos` : '—'}</div>
                          <div className="text-[10px] text-orange-700 dark:text-orange-400">{fmt(item.ht_ok_mt, ' MT')}</div>
                        </td>
                        <td className="py-3 px-3 text-right font-mono tabular-nums tracking-tight text-slate-600 dark:text-slate-400">
                          {item.already_inspected_pcs > 0 ? `${fmt(item.already_inspected_pcs)} Nos` : '—'}
                        </td>
                        <td className="py-3 px-3 text-right font-mono tabular-nums tracking-tight bg-blue-50/40 dark:bg-blue-950/30 text-blue-950 dark:text-blue-200">
                          <div className="font-black text-sm text-blue-900 dark:text-blue-300">{fmt(item.available_ht_ok_pcs)} Nos</div>
                          <div className="text-[10px] text-blue-700 dark:text-blue-400 font-semibold">{fmt(item.available_ht_ok_mt, ' MT')} · {fmt(item.available_ht_ok_mtr, 'm')}</div>
                        </td>
                        <td className="py-3 px-3.5 text-center">
                          <button
                            type="button"
                            onClick={() => openRecordModal(item)}
                            disabled={!canModify}
                            className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-3 py-1.5 min-h-[34px] sm:min-h-[32px] text-xs font-bold text-white shadow hover:bg-blue-700 active:scale-95 disabled:opacity-40 disabled:cursor-not-allowed transition-all touch-manipulation cursor-pointer"
                          >
                            <ClipboardCheck size={13} />
                            Inspect
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
            )}
          </div>
        </div>
      )}

      {/* TAB 2: VDI SALVAGE & REWORK QUEUE */}
      {activeTab === 'salvage' && (
        <div className="space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 bg-white dark:bg-slate-900 p-3 rounded-xl border border-slate-200 dark:border-slate-800 shadow-sm">
            <div className="relative flex-1 max-w-md">
              <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 dark:text-slate-500" />
              <input
                type="text"
                aria-label="Search salvage queue by work order number, customer, or defect"
                value={salvageSearch}
                onChange={(e) => setSalvageSearch(e.target.value)}
                placeholder="Search salvage by WO#, customer, defect..."
                className="w-full pl-9 pr-3 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-amber-500 focus:border-amber-500"
              />
            </div>
            <div className="text-xs text-slate-500 dark:text-slate-400 font-medium">
              Showing <span className="font-bold text-amber-900 dark:text-amber-300">{filteredSalvageQueue.length}</span> orders with active VDI Salvage
            </div>
          </div>

          <div className="rounded-xl border border-amber-200/90 dark:border-amber-900/50 bg-white dark:bg-slate-900 shadow-sm overflow-hidden">
            {filteredSalvageQueue.length === 0 ? (
              <div className="p-12 text-center text-sm text-slate-500 dark:text-slate-400 space-y-1">
                <CheckCircle2 size={32} className="mx-auto text-emerald-500 mb-1" />
                <div className="font-bold text-slate-800 dark:text-slate-200">No VDI Salvage Material Pending Rework</div>
                <div className="text-xs text-slate-400 dark:text-slate-500">
                  {salvageSearch ? 'No orders match your search criteria.' : 'All inspected tubes have been released as VDI OK, diverted, or scrapped.'}
                </div>
              </div>
            ) : (
              <div className="overflow-auto max-h-[70vh] relative">
                <table className="min-w-full text-left text-xs">
                  <thead className="sticky top-0 z-20 bg-amber-100 dark:bg-amber-950/70 border-b border-amber-200 dark:border-amber-800 text-amber-950 dark:text-amber-200 font-semibold shadow-2xs">
                    <tr>
                      <th className="py-3 px-3.5">Work Order #</th>
                      <th className="py-3 px-3">Customer</th>
                      <th className="py-3 px-3">Specification</th>
                      <th className="py-3 px-3 text-right">OD x WT</th>
                      <th className="py-3 px-3 text-right">Length</th>
                      <th className="py-3 px-3 text-right bg-amber-100/60 dark:bg-amber-900/40 font-black text-amber-950 dark:text-amber-200">
                        Pending Salvage
                      </th>
                      <th className="py-3 px-3">Defects Requiring Rework</th>
                      <th className="py-3 px-3">Inspections</th>
                      <th className="py-3 px-3.5 text-center">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {filteredSalvageQueue.map((item) => (
                      <tr key={item.work_order_id} className="hover:bg-amber-50/40 dark:hover:bg-amber-950/20 transition-colors">
                        <td className="py-3 px-3.5 font-bold font-mono text-slate-900 dark:text-slate-100 text-sm">
                          {item.work_order_no}
                        </td>
                        <td className="py-3 px-3 text-slate-700 dark:text-slate-300 font-medium">
                          {item.customer_name || '—'}
                        </td>
                        <td className="py-3 px-3 text-slate-600 dark:text-slate-400">
                          {item.specification || '—'}
                        </td>
                        <td className="py-3 px-3 text-right font-mono text-slate-700 dark:text-slate-300">
                          {item.size_od} × {item.size_wt} mm
                        </td>
                        <td className="py-3 px-3 text-right font-mono text-slate-600 dark:text-slate-400">
                          {item.avg_length} m
                        </td>
                        <td className="py-3 px-3 text-right font-mono bg-amber-50/50 dark:bg-amber-950/30 text-amber-950 dark:text-amber-200">
                          <div className="font-black text-sm text-amber-900 dark:text-amber-300">{fmt(item.total_salvage_pcs)} Nos</div>
                          <div className="text-[10px] text-amber-700 dark:text-amber-400 font-semibold">{fmt(item.total_salvage_mt, ' MT')} · {fmt(item.total_salvage_mtr, 'm')}</div>
                        </td>
                        <td className="py-3 px-3 max-w-[220px]">
                          {item.salvage_reasons && item.salvage_reasons.length > 0 ? (
                            <div className="flex flex-wrap gap-1">
                              {item.salvage_reasons.map((r, i) => (
                                <span
                                  key={i}
                                  className="inline-flex items-center rounded bg-amber-100/90 dark:bg-amber-950/80 border border-amber-300 dark:border-amber-800 px-1.5 py-0.5 text-[10px] text-amber-950 dark:text-amber-200 font-medium font-mono"
                                  title={`${r.reason}: ${r.pcs} Nos ${r.remarks ? `(${r.remarks})` : ''}`}
                                >
                                  {r.reason}: {r.pcs} Nos
                                </span>
                              ))}
                            </div>
                          ) : (
                            <span className="text-slate-400 dark:text-slate-500 italic">Salvage recorded without specific lines</span>
                          )}
                        </td>
                        <td className="py-3 px-3 text-slate-600 dark:text-slate-400 text-[11px] font-mono">
                          {item.inspections.length} log(s) · latest {item.inspections[0]?.inspection_date}
                        </td>
                        <td className="py-3 px-3.5 text-center">
                          <button
                            type="button"
                            onClick={() => openReworkModal(item)}
                            disabled={!canModify}
                            className="inline-flex items-center gap-1.5 rounded-lg bg-amber-600 px-3 py-1.5 text-xs font-bold text-white shadow hover:bg-amber-700 active:scale-95 disabled:opacity-40 disabled:cursor-not-allowed transition-all cursor-pointer"
                            title="Process Rework for this order"
                          >
                            <Wrench size={13} />
                            Process Rework
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 3: INSPECTION HISTORY LOGS */}
      {activeTab === 'history' && (
        <div className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-2 md:grid-cols-4 bg-white dark:bg-slate-900 p-3 rounded-xl border border-slate-200 dark:border-slate-800 shadow-sm text-xs">
            <div className="relative md:col-span-2">
              <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 dark:text-slate-500" />
              <input
                type="text"
                value={historySearch}
                onChange={(e) => setHistorySearch(e.target.value)}
                placeholder="Search history by WO#, customer, remarks..."
                className="w-full pl-9 pr-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
              />
            </div>
            <div>
              <input
                type="date"
                value={historyFromDate}
                onChange={(e) => setHistoryFromDate(e.target.value)}
                className="w-full px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100"
                title="From Date"
              />
            </div>
            <div>
              <input
                type="date"
                value={historyToDate}
                onChange={(e) => setHistoryToDate(e.target.value)}
                className="w-full px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100"
                title="To Date"
              />
            </div>
          </div>

          <div className="rounded-xl border border-slate-200/90 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-sm overflow-hidden">
            {filteredHistory.length === 0 ? (
              <div className="p-12 text-center text-sm text-slate-500 dark:text-slate-400">
                No QC inspections logged matching your search filters.
              </div>
            ) : (
              <div className="overflow-auto max-h-[70vh] relative">
                <table className="min-w-full text-left text-xs">
                  <thead className="sticky top-0 z-20 bg-slate-100 dark:bg-slate-800 border-b border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 font-semibold shadow-2xs">
                    <tr>
                      <th className="py-3 px-3.5">Date</th>
                      <th className="py-3 px-3">Work Order #</th>
                      <th className="py-3 px-3">HT / Lot No</th>
                      <th className="py-3 px-3">Customer / Specs</th>
                      <th className="py-3 px-3 text-right">Inspected</th>
                      <th className="py-3 px-3 text-right text-emerald-700 dark:text-emerald-400 bg-emerald-50/40 dark:bg-emerald-950/40">VDI OK</th>
                      <th className="py-3 px-3 text-right text-amber-700 dark:text-amber-400 bg-amber-50/40 dark:bg-amber-950/40">VDI Salvage</th>
                      <th className="py-3 px-3 text-right text-rose-700 dark:text-rose-400 bg-rose-50/40 dark:bg-rose-950/40">VDI Rejection</th>
                      <th className="py-3 px-3">Salvage Reasons</th>
                      <th className="py-3 px-3">Inspector</th>
                      <th className="py-3 px-3.5 text-center">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {filteredHistory.map((item) => {
                      const reasons = Array.isArray(item.salvage_reasons) ? item.salvage_reasons : [];

                      return (
                        <tr key={item.id} className="hover:bg-slate-50/60 dark:hover:bg-slate-800/50 transition-colors">
                          <td className="py-3 px-3.5 font-mono text-slate-700 dark:text-slate-300 whitespace-nowrap">
                            {item.inspection_date}
                          </td>
                          <td className="py-3 px-3 font-bold font-mono text-slate-900 dark:text-slate-100 text-sm">
                            {item.work_order_no}
                          </td>
                          <td className="py-3 px-3 font-mono">
                            {item.heat_lot_no ? (
                              <span className="inline-flex items-center px-2 py-0.5 rounded text-[11px] font-mono font-bold bg-amber-50 dark:bg-amber-950/60 text-amber-900 dark:text-amber-200 border border-amber-300 dark:border-amber-800 shadow-2xs">
                                {item.heat_lot_no}
                              </span>
                            ) : (
                              <span className="text-slate-400 dark:text-slate-500 text-xs">—</span>
                            )}
                          </td>
                          <td className="py-3 px-3 text-slate-700 dark:text-slate-300 max-w-[160px] truncate">
                            <div className="font-medium text-slate-900 dark:text-slate-100 truncate">{item.customer_name || '—'}</div>
                            <div className="text-[10px] text-slate-500 dark:text-slate-400 truncate">{item.specification || '—'}</div>
                          </td>
                          <td className="py-3 px-3 text-right font-mono font-bold text-slate-900 dark:text-slate-100">
                            <div>{fmt(item.inspected_pcs)} Nos</div>
                            <div className="text-[10px] text-slate-500 dark:text-slate-400 font-normal">{fmt(item.inspected_mt, ' MT')}</div>
                          </td>
                          <td className="py-3 px-3 text-right font-mono font-bold text-emerald-800 dark:text-emerald-300 bg-emerald-50/30 dark:bg-emerald-950/20">
                            <div>{fmt(item.vdi_ok_pcs)} Nos</div>
                            <div className="text-[10px] text-emerald-600 dark:text-emerald-400 font-normal">{fmt(item.vdi_ok_mt, ' MT')}</div>
                          </td>
                          <td className="py-3 px-3 text-right font-mono font-bold text-amber-800 dark:text-amber-300 bg-amber-50/30 dark:bg-amber-950/20">
                            <div>{fmt(item.vdi_salvage_pcs)} Nos</div>
                            <div className="text-[10px] text-amber-600 dark:text-amber-400 font-normal">{fmt(item.vdi_salvage_mt, ' MT')}</div>
                          </td>
                          <td className="py-3 px-3 text-right font-mono font-bold text-rose-800 dark:text-rose-300 bg-rose-50/30 dark:bg-rose-950/20">
                            <div>{fmt(item.vdi_rejection_pcs)} Nos</div>
                            <div className="text-[10px] text-rose-600 dark:text-rose-400 font-normal">{fmt(item.vdi_rejection_mt, ' MT')}</div>
                          </td>
                          <td className="py-3 px-3 max-w-[200px]">
                            {reasons.length > 0 ? (
                              <div className="flex flex-wrap gap-1">
                                {reasons.map((r, i) => (
                                  <span
                                    key={i}
                                    className="inline-flex items-center rounded bg-amber-100/80 dark:bg-amber-950/80 border border-amber-200 dark:border-amber-800 px-1.5 py-0.5 text-[10px] text-amber-900 dark:text-amber-200 font-medium font-mono"
                                    title={`${r.reason}: ${r.pcs} Nos ${r.remarks ? `(${r.remarks})` : ''}`}
                                  >
                                    {r.reason}: {r.pcs} Nos
                                  </span>
                                ))}
                              </div>
                            ) : (
                              <span className="text-slate-400 dark:text-slate-500">—</span>
                            )}
                          </td>
                          <td className="py-3 px-3 text-slate-600 dark:text-slate-400 truncate max-w-[120px]">
                            {item.created_by || '—'}
                          </td>
                          <td className="py-3 px-3.5 text-center">
                            <div className="flex items-center justify-center gap-1">
                              {Number(item.vdi_salvage_pcs || 0) > 0 && (
                                <button
                                  type="button"
                                  disabled={!canModify}
                                  onClick={() => {
                                    const matchedWo = workOrders.find((w) => w.id === item.work_order_id);
                                    const avgLen = matchedWo?.l1 && matchedWo?.l2 ? (Number(matchedWo.l1) + Number(matchedWo.l2)) / 2 : 6.0;
                                    const sqItem: QcSalvageQueueItem = {
                                      work_order_id: item.work_order_id,
                                      work_order_no: item.work_order_no || matchedWo?.work_order_no || '—',
                                      customer_name: item.customer_name || matchedWo?.customer_name || null,
                                      specification: item.specification || matchedWo?.specification || null,
                                      size_od: Number(item.size_od || matchedWo?.size_od || 0),
                                      size_wt: Number(item.size_wt || matchedWo?.size_wt || 0),
                                      avg_length: avgLen,
                                      process_route_id: item.process_route_id || matchedWo?.process_route_id || null,
                                      total_salvage_pcs: Number(item.vdi_salvage_pcs || 0),
                                      total_salvage_mtr: Number(item.vdi_salvage_mtr || 0),
                                      total_salvage_mt: Number(item.vdi_salvage_mt || 0),
                                      salvage_reasons: Array.isArray(item.salvage_reasons) ? item.salvage_reasons : [],
                                      inspections: [item],
                                    };
                                    openReworkModal(sqItem, item);
                                  }}
                                  className="inline-flex items-center rounded border border-amber-300 dark:border-amber-700 bg-amber-50 dark:bg-amber-950/50 p-1.5 text-amber-800 dark:text-amber-200 hover:bg-amber-100 dark:hover:bg-amber-900/60 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
                                  title="Process Rework for this inspection"
                                >
                                  <Wrench size={12} />
                                </button>
                              )}
                              <button
                                type="button"
                                disabled={!canModify}
                                onClick={() => openEditModal(item)}
                                className="inline-flex items-center rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 p-1.5 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
                                title="Edit Inspection"
                              >
                                <Edit2 size={12} />
                              </button>
                              <button
                                type="button"
                                disabled={!canModify}
                                onClick={() => setDeleteTarget(item)}
                                className="inline-flex items-center rounded border border-red-200 dark:border-red-800/80 bg-red-50 dark:bg-red-950/50 p-1.5 text-red-700 dark:text-red-300 hover:bg-red-100 dark:hover:bg-red-900/60 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
                                title="Delete Inspection Record"
                              >
                                <Trash2 size={12} />
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {/* RECORD / EDIT QC INSPECTION MODAL */}
      {modalOpen && selectedQueueItem && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4 backdrop-blur-sm overflow-y-auto">
          <div className="relative w-full max-w-2xl rounded-2xl bg-white dark:bg-slate-900 shadow-2xl border border-slate-200 dark:border-slate-800 overflow-hidden my-8 animate-in fade-in zoom-in-95 duration-150 text-slate-900 dark:text-slate-100">
            {/* Modal Header */}
            <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-950/80 px-6 py-4">
              <div className="flex items-center gap-2.5">
                <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-blue-600 text-white shadow">
                  <ClipboardCheck size={20} />
                </div>
                <div>
                  <div className="flex items-center gap-2">
                    <h3 className="font-bold text-slate-900 dark:text-white text-base">
                      {editingInspection ? 'Edit QC / VDI Inspection' : 'Record QC / VDI Inspection'}
                    </h3>
                    {selectedQueueItem.is_master && (
                      <span className="rounded bg-indigo-50 dark:bg-indigo-950/70 border border-indigo-200 dark:border-indigo-800 px-2 py-0.5 text-[10px] font-bold text-indigo-700 dark:text-indigo-300">
                        Master Campaign
                      </span>
                    )}
                    {selectedQueueItem.is_child && (
                      <span className="rounded bg-teal-50 dark:bg-teal-950/70 border border-teal-200 dark:border-teal-800 px-2 py-0.5 text-[10px] font-bold text-teal-700 dark:text-teal-300">
                        Child WO {selectedQueueItem.master_wo_no ? `(Master: ${selectedQueueItem.master_wo_no})` : ''}
                      </span>
                    )}
                  </div>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Work Order #{selectedQueueItem.work_order_no} · {selectedQueueItem.customer_name || 'Commercial Tube'}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="rounded-lg p-1.5 text-slate-400 dark:text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-600 dark:hover:text-slate-200 transition-colors cursor-pointer"
              >
                <X size={18} />
              </button>
            </div>

            {/* Form */}
            <form onSubmit={handleSave} className="p-6 space-y-5">
              {/* Campaign Work Order Selection */}
              {selectedQueueItem.is_master && Array.isArray(selectedQueueItem.child_work_orders) && selectedQueueItem.child_work_orders.length > 0 && !editingInspection && (
                <div className="rounded-xl border border-indigo-200 dark:border-indigo-800/80 bg-indigo-50/60 dark:bg-indigo-950/40 p-3.5 space-y-1.5">
                  <label className="block text-xs font-bold text-indigo-950 dark:text-indigo-200">
                    Assign Inspection to Work Order *
                  </label>
                  <SearchableSelect
                    value={targetWorkOrderId}
                    onChange={(val) => setTargetWorkOrderId(val)}
                    placeholder="Select Work Order..."
                    searchPlaceholder="Search campaign work order..."
                    buttonClassName="text-xs font-bold text-indigo-900 dark:text-indigo-200 border-indigo-300 dark:border-indigo-700 min-h-[40px]"
                    options={[
                      {
                        value: selectedQueueItem.work_order_id,
                        label: `Master WO #${selectedQueueItem.work_order_no}`,
                        sublabel: selectedQueueItem.customer_name || 'Commercial Tube',
                        badge: 'Master Order',
                      },
                      ...selectedQueueItem.child_work_orders.map((c: any) => {
                        const cId = c.work_order_id || c.id;
                        const matchedWo = workOrders.find((w) => w.id === cId);
                        return {
                          value: cId,
                          label: `Child WO #${c.work_order_no || matchedWo?.work_order_no}`,
                          sublabel: c.customer_name || matchedWo?.customer_name || 'Commercial Tube',
                          badge: 'Child Order',
                        };
                      }),
                    ]}
                  />
                  <p className="text-[11px] text-indigo-700 dark:text-indigo-300 font-medium">
                    This rolling campaign includes {selectedQueueItem.child_work_orders.length} child orders. Select which order these inspected cut pieces belong to.
                  </p>
                </div>
              )}

              {/* Order Info Badge */}
              {(() => {
                const effectiveWoId = targetWorkOrderId || selectedQueueItem.work_order_id;
                const targetChild = selectedQueueItem.child_work_orders?.find((c: any) => (c.work_order_id || c.id) === effectiveWoId);
                const targetWo = workOrders.find((w) => w.id === effectiveWoId);
                const dispSpec = targetChild?.grade || targetWo?.specification || targetWo?.grade || selectedQueueItem.specification || '—';
                const dispOd = targetChild?.size_od || targetWo?.size_od || selectedQueueItem.size_od;
                const dispWt = targetChild?.size_wt || targetWo?.size_wt || selectedQueueItem.size_wt;
                const dispAvg = targetChild?.l1 && targetChild?.l2 ? (Number(targetChild.l1) + Number(targetChild.l2)) / 2 : Number(targetChild?.l1 || targetWo?.l1 || selectedQueueItem.avg_length || 6.0);

                return (
                  <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5 rounded-xl bg-blue-50/50 dark:bg-blue-950/30 border border-blue-100 dark:border-blue-900/60 p-3 text-xs">
                    <div>
                      <span className="text-slate-500 dark:text-slate-400 block">Specification:</span>
                      <span className="font-bold text-slate-800 dark:text-slate-200">{dispSpec}</span>
                    </div>
                    <div>
                      <span className="text-slate-500 dark:text-slate-400 block">HT / Lot No:</span>
                      <span className="font-bold font-mono text-amber-900 dark:text-amber-200 bg-amber-100/70 dark:bg-amber-950/60 border border-amber-300 dark:border-amber-800 px-1.5 py-0.5 rounded text-[11px] truncate max-w-[140px] inline-block" title={selectedQueueItem.heat_lot_no || '—'}>
                        {selectedQueueItem.heat_lot_no || '—'}
                      </span>
                    </div>
                    <div>
                      <span className="text-slate-500 dark:text-slate-400 block">Dimensions:</span>
                      <span className="font-bold font-mono text-slate-800 dark:text-slate-200">
                        {dispOd} × {dispWt} mm
                      </span>
                    </div>
                    <div>
                      <span className="text-slate-500 dark:text-slate-400 block">Length:</span>
                      <span className="font-bold font-mono text-slate-800 dark:text-slate-200">{dispAvg} m</span>
                    </div>
                    <div>
                      <span className="text-slate-500 dark:text-slate-400 block">Available {selectedQueueItem.feeder_source_label || 'Feeder OK'}:</span>
                      <span className="font-black font-mono text-blue-900 dark:text-blue-300 text-sm">
                        {selectedQueueItem.available_ht_ok_pcs} Nos
                      </span>
                    </div>
                  </div>
                );
              })()}

              {/* Date & Heat Lot Inputs */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">Inspection Date *</label>
                  <input
                    type="date"
                    required
                    value={formDate}
                    onChange={(e) => setFormDate(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-xs font-medium text-slate-900 dark:text-slate-100 focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
                  />
                </div>
                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">Heat / Lot No.</label>
                    {selectedQueueItem.heat_lots && selectedQueueItem.heat_lots.length > 1 && (
                      <span className="text-[10px] text-amber-700 dark:text-amber-400 font-bold">
                        {selectedQueueItem.heat_lots.length} Lots Available
                      </span>
                    )}
                  </div>
                  {selectedQueueItem.heat_lots && selectedQueueItem.heat_lots.length > 0 ? (
                    <div className="space-y-1.5">
                      <div className="flex flex-wrap gap-1">
                        {selectedQueueItem.heat_lots.map((hl, i) => (
                          <button
                            key={i}
                            type="button"
                            onClick={() => setFormHeatLotNo(hl.lot_no)}
                            className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10.5px] font-mono font-bold transition-all border cursor-pointer ${
                              formHeatLotNo === hl.lot_no
                                ? 'bg-amber-600 text-white border-amber-700 shadow-xs'
                                : 'bg-amber-50 dark:bg-amber-950/40 text-amber-900 dark:text-amber-200 border-amber-300 dark:border-amber-800 hover:bg-amber-100 dark:hover:bg-amber-900/50'
                            }`}
                            title={`Select lot ${hl.lot_no} (${hl.pcs || 0} pcs)`}
                          >
                            <span>{hl.lot_no}</span>
                            {hl.pcs ? <span className="text-[9.5px] opacity-85">({hl.pcs} pcs)</span> : null}
                          </button>
                        ))}
                      </div>
                      <input
                        type="text"
                        value={formHeatLotNo}
                        onChange={(e) => setFormHeatLotNo(e.target.value)}
                        placeholder="e.g. HT-9821 or click pill above"
                        className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-1.5 text-xs font-mono font-semibold text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
                      />
                    </div>
                  ) : (
                    <input
                      type="text"
                      value={formHeatLotNo}
                      onChange={(e) => setFormHeatLotNo(e.target.value)}
                      placeholder="e.g. HT-9821"
                      className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-xs font-medium text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
                    />
                  )}
                </div>
              </div>

              {/* Inspection Breakdown Inputs */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                {/* 1. Inspected Nos */}
                <div className="rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50/50 dark:bg-slate-800/40 p-3 space-y-1">
                  <label className="block text-xs font-bold text-slate-800 dark:text-slate-200">1. Inspected Nos *</label>
                  <input
                    type="number"
                    min="1"
                    required
                    value={inspectedPcs}
                    onChange={(e) => handleInspectedPcsChange(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 px-3 py-1.5 font-mono text-sm font-black text-slate-900 dark:text-slate-100 focus:ring-2 focus:ring-blue-500"
                  />
                  <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                    {formMetrics.inspMt} MT · {fmt(formMetrics.inspMtr, 'm')}
                  </div>
                </div>

                {/* 2. VDI OK Nos */}
                <div className="rounded-xl border border-emerald-300 dark:border-emerald-800/70 bg-emerald-50/40 dark:bg-emerald-950/30 p-3 space-y-1">
                  <label className="block text-xs font-bold text-emerald-900 dark:text-emerald-300">2. VDI OK Nos *</label>
                  <input
                    type="number"
                    min="0"
                    required
                    value={vdiOkPcs}
                    onChange={(e) => setVdiOkPcs(e.target.value)}
                    className="w-full rounded-lg border border-emerald-300 dark:border-emerald-700 bg-white dark:bg-slate-900 px-3 py-1.5 font-mono text-sm font-black text-emerald-900 dark:text-emerald-300 focus:ring-2 focus:ring-emerald-500"
                  />
                  <div className="text-[11px] font-mono text-emerald-700 dark:text-emerald-400">
                    {formMetrics.okMt} MT · {fmt(formMetrics.okMtr, 'm')}
                  </div>
                </div>

                {/* 3. VDI Salvage Nos */}
                <div className="rounded-xl border border-amber-300 dark:border-amber-800/70 bg-amber-50/40 dark:bg-amber-950/30 p-3 space-y-1">
                  <label className="block text-xs font-bold text-amber-900 dark:text-amber-300">3. VDI Salvage Nos</label>
                  <input
                    type="number"
                    min="0"
                    value={vdiSalvagePcs}
                    onChange={(e) => handleSalvagePcsChange(e.target.value)}
                    className="w-full rounded-lg border border-amber-300 dark:border-amber-700 bg-white dark:bg-slate-900 px-3 py-1.5 font-mono text-sm font-black text-amber-900 dark:text-amber-300 focus:ring-2 focus:ring-amber-500"
                  />
                  <div className="text-[11px] font-mono text-amber-700 dark:text-amber-400">
                    {formMetrics.salMt} MT · {fmt(formMetrics.salMtr, 'm')}
                  </div>
                </div>

                {/* 4. VDI Rejection Nos */}
                <div className="rounded-xl border border-rose-300 dark:border-rose-800/70 bg-rose-50/40 dark:bg-rose-950/30 p-3 space-y-1">
                  <label className="block text-xs font-bold text-rose-900 dark:text-rose-300">4. VDI Rejection Nos</label>
                  <input
                    type="number"
                    min="0"
                    value={vdiRejectionPcs}
                    onChange={(e) => handleRejectionPcsChange(e.target.value)}
                    className="w-full rounded-lg border border-rose-300 dark:border-rose-700 bg-white dark:bg-slate-900 px-3 py-1.5 font-mono text-sm font-black text-rose-900 dark:text-rose-300 focus:ring-2 focus:ring-rose-500"
                  />
                  <div className="text-[11px] font-mono text-rose-700 dark:text-rose-400">
                    {formMetrics.rejMt} MT · {fmt(formMetrics.rejMtr, 'm')}
                  </div>
                </div>
              </div>

              {/* Live Piece Balance Verification Indicator */}
              <div className={`p-2.5 rounded-lg text-xs flex items-center justify-between font-mono font-medium ${
                formMetrics.isPcsBalanced
                  ? 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-800 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800'
                  : 'bg-rose-50 dark:bg-rose-950/40 text-rose-800 dark:text-rose-300 border border-rose-200 dark:border-rose-800 font-bold'
              }`}>
                <span>OK ({n(vdiOkPcs)}) + Salvage ({n(vdiSalvagePcs)}) + Rejection ({n(vdiRejectionPcs)}) = {n(vdiOkPcs) + n(vdiSalvagePcs) + n(vdiRejectionPcs)} Nos</span>
                <span>{formMetrics.isPcsBalanced ? '✓ Balanced with Inspected' : `⚠️ Must equal ${n(inspectedPcs)} Nos`}</span>
              </div>

              {/* Multi-Line Salvage Reasons Section (Optional) */}
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/40 dark:bg-slate-800/30 p-4 space-y-3">
                <div className="flex items-center justify-between">
                  <div>
                    <h4 className="text-xs font-bold text-slate-900 dark:text-slate-100 uppercase tracking-wide">
                      Salvage Defect Breakdown Lines <span className="text-slate-500 dark:text-slate-400 font-normal normal-case">(Optional)</span>
                    </h4>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                      Specify defect categories and pieces for salvage material (optional)
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={addSalvageReason}
                    className="inline-flex items-center gap-1 rounded-md bg-amber-100 dark:bg-amber-950/70 px-2.5 py-1 text-xs font-bold text-amber-900 dark:text-amber-300 hover:bg-amber-200 dark:hover:bg-amber-900/80 border border-amber-300 dark:border-amber-800 transition-colors cursor-pointer"
                  >
                    <Plus size={13} />
                    Add Salvage Reason
                  </button>
                </div>

                {salvageReasons.length === 0 ? (
                  <div className="text-center py-3 text-xs text-slate-400 dark:text-slate-500 border border-dashed border-slate-200 dark:border-slate-700 rounded-lg">
                    No itemized salvage defect lines added (optional).
                  </div>
                ) : (
                  <div className="space-y-2">
                    {salvageReasons.map((item) => (
                      <div key={item.id} className="flex items-center gap-2 bg-white dark:bg-slate-900 p-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs">
                        <select
                          value={item.reason}
                          onChange={(e) => updateSalvageReason(item.id, 'reason', e.target.value)}
                          className="flex-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-2 py-1 text-xs text-slate-900 dark:text-slate-100 font-medium cursor-pointer"
                        >
                          {DEFAULT_SALVAGE_REASONS.map((r) => (
                            <option key={r} value={r}>
                              {r}
                            </option>
                          ))}
                        </select>

                        <div className="flex items-center gap-1 w-24">
                          <input
                            type="number"
                            min="1"
                            value={item.pcs || ''}
                            placeholder="Pieces"
                            onChange={(e) => updateSalvageReason(item.id, 'pcs', n(e.target.value))}
                            className="w-full rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-2 py-1 text-xs font-mono font-bold text-amber-900 dark:text-amber-300"
                          />
                          <span className="text-slate-400 dark:text-slate-500 text-[10px]">Nos</span>
                        </div>

                        <input
                          type="text"
                          value={item.remarks || ''}
                          placeholder="Notes (optional)"
                          onChange={(e) => updateSalvageReason(item.id, 'remarks', e.target.value)}
                          className="w-36 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-2 py-1 text-xs text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500"
                        />

                        <button
                          type="button"
                          onClick={() => removeSalvageReason(item.id)}
                          className="p-1 text-rose-500 hover:text-rose-700 dark:hover:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 rounded cursor-pointer"
                          title="Remove reason line"
                        >
                          <Trash2 size={13} />
                        </button>
                      </div>
                    ))}

                    <div className="flex items-center justify-between text-xs font-mono pt-1 text-slate-600 dark:text-slate-400">
                      <span>Reason lines allocated: <strong>{formMetrics.totalSalvageReasonPcs} Nos</strong></span>
                      <span className="text-slate-500 dark:text-slate-400 font-medium">
                        (Optional breakdown for {n(vdiSalvagePcs)} Salvage Nos)
                      </span>
                    </div>
                  </div>
                )}
              </div>

              {/* Remarks */}
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">Remarks / QA Clearance Notes</label>
                <input
                  type="text"
                  value={remarks}
                  onChange={(e) => setRemarks(e.target.value)}
                  placeholder="e.g. Cleared for Finishing line, surface visual pass"
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-xs text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:ring-2 focus:ring-blue-500"
                />
              </div>

              {/* Modal Footer */}
              <div className="flex items-center justify-end gap-3 pt-4 border-t border-slate-100 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/60 px-6 py-4 -mx-6 -mb-6 rounded-b-2xl">
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-4 py-2 text-xs font-semibold text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-700 transition-colors cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving || !formMetrics.isPcsBalanced || !formMetrics.isSalvageBalanced}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-5 py-2 text-xs font-bold text-white shadow-md hover:bg-blue-700 active:scale-95 disabled:opacity-40 disabled:cursor-not-allowed transition-all cursor-pointer"
                >
                  {saving ? (
                    <>
                      <RefreshCw size={13} className="animate-spin" /> Saving...
                    </>
                  ) : (
                    <>
                      <Check size={14} /> Save QC Inspection
                    </>
                  )}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* DELETE CONFIRMATION MODAL */}
      {deleteTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4 backdrop-blur-sm">
          <div className="w-full max-w-md rounded-2xl bg-white dark:bg-slate-900 p-6 shadow-2xl border border-slate-200 dark:border-slate-800 space-y-4">
            <div className="flex items-center gap-3 text-rose-600 dark:text-rose-400">
              <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-rose-100 dark:bg-rose-950/50">
                <Trash2 size={20} />
              </div>
              <div>
                <h3 className="font-bold text-slate-900 dark:text-slate-100 text-base">Delete QC Inspection</h3>
                <p className="text-xs text-slate-500 dark:text-slate-400">WO #{deleteTarget.work_order_no}</p>
              </div>
            </div>

            <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
              Are you sure you want to delete this inspection record? The inspected pieces will return to the available Heat Treatment WIP pool, and downstream Finishing Line WIP will be recalculated.
            </p>

            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                disabled={deleting}
                onClick={() => setDeleteTarget(null)}
                className="rounded-lg border border-slate-300 dark:border-slate-700 px-4 py-2 text-xs font-semibold text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={deleting}
                onClick={handleDelete}
                className="inline-flex items-center gap-1.5 rounded-lg bg-rose-600 px-4 py-2 text-xs font-bold text-white hover:bg-rose-700 active:scale-95"
              >
                {deleting ? 'Deleting...' : 'Confirm Delete'}
              </button>
            </div>
          </div>
        </div>
      )}
      {/* POST-REWORK DISPOSITION MODAL */}
      {reworkModalOpen && reworkTargetWo && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4 backdrop-blur-sm overflow-y-auto">
          <div className="relative w-full max-w-2xl rounded-2xl bg-white dark:bg-slate-900 shadow-2xl border border-slate-200 dark:border-slate-800 overflow-hidden my-8 animate-in fade-in zoom-in-95 duration-150">
            {/* Modal Header */}
            <div className="flex items-center justify-between border-b border-amber-100 dark:border-amber-900/40 bg-amber-50/70 dark:bg-amber-950/30 px-6 py-4">
              <div className="flex items-center gap-2.5">
                <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-amber-600 text-white shadow">
                  <Wrench size={20} />
                </div>
                <div>
                  <h3 className="font-bold text-slate-900 dark:text-slate-100 text-base">
                    Process VDI Salvage Rework
                  </h3>
                  <p className="text-xs text-slate-600 dark:text-slate-400">
                    Work Order #{reworkTargetWo.work_order_no} · {reworkTargetWo.customer_name || 'Commercial Tube'}
                    {reworkTargetInspection ? ` (Inspection from ${reworkTargetInspection.inspection_date})` : ''}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setReworkModalOpen(false)}
                className="rounded-lg p-1.5 text-slate-400 dark:text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-600 dark:hover:text-slate-300 transition-colors"
              >
                <X size={18} />
              </button>
            </div>

            {/* Form */}
            <form onSubmit={handleReworkSubmit} className="p-6 space-y-5">
              {/* Order & Salvage Info Badge */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 rounded-xl bg-amber-50/50 dark:bg-amber-950/20 border border-amber-200 dark:border-amber-800/60 p-3 text-xs">
                <div>
                  <span className="text-slate-500 dark:text-slate-400 block">Specification:</span>
                  <span className="font-bold text-slate-800 dark:text-slate-200">{reworkTargetWo.specification || '—'}</span>
                </div>
                <div>
                  <span className="text-slate-500 dark:text-slate-400 block">Dimensions:</span>
                  <span className="font-bold font-mono text-slate-800 dark:text-slate-200">
                    {reworkTargetWo.size_od} × {reworkTargetWo.size_wt} mm
                  </span>
                </div>
                <div>
                  <span className="text-slate-500 dark:text-slate-400 block">Avg Length:</span>
                  <span className="font-bold font-mono text-slate-800 dark:text-slate-200">{reworkTargetWo.avg_length} m</span>
                </div>
                <div>
                  <span className="text-amber-800 dark:text-amber-300 font-semibold block">Available Salvage:</span>
                  <span className="font-black font-mono text-amber-950 dark:text-amber-100 text-sm">
                    {reworkFormMetrics.availPcs} Nos
                  </span>
                  <span className="text-[10px] text-amber-700 dark:text-amber-400 block font-mono">
                    {reworkFormMetrics.availMt} MT · {fmt(reworkFormMetrics.availMtr, 'm')}
                  </span>
                </div>
              </div>

              {/* Active Defects List */}
              {reworkTargetWo.salvage_reasons && reworkTargetWo.salvage_reasons.length > 0 && (
                <div className="rounded-lg bg-slate-50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-800 p-2.5 text-xs">
                  <div className="text-[11px] font-bold text-slate-600 dark:text-slate-400 uppercase tracking-wider mb-1.5">
                    Original Defects Identified at QC
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {reworkTargetWo.salvage_reasons.map((r, idx) => (
                      <span
                        key={idx}
                        className="inline-flex items-center rounded-md bg-white dark:bg-slate-800 border border-amber-200 dark:border-amber-800/70 px-2 py-0.5 text-xs font-mono font-medium text-amber-900 dark:text-amber-200 shadow-sm"
                      >
                        {r.reason}: <strong className="ml-1 text-amber-950 dark:text-amber-100">{r.pcs} Nos</strong>
                        {r.remarks && <span className="ml-1 text-slate-400 dark:text-slate-500 font-normal italic">({r.remarks})</span>}
                      </span>
                    ))}
                  </div>
                </div>
              )}

              {/* Rework Processing Date */}
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Rework Disposition Date *
                </label>
                <input
                  type="date"
                  required
                  value={reworkDate}
                  onChange={(e) => setReworkDate(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-xs font-medium text-slate-800 dark:text-slate-100 focus:ring-2 focus:ring-amber-500 focus:border-amber-500"
                />
              </div>

              {/* Disposition Breakdown Cards */}
              <div className="space-y-3">
                <div className="text-xs font-bold text-slate-800 dark:text-slate-200 uppercase tracking-wide">
                  Post-Rework Disposition Breakdown
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  {/* Option 1: VDI OK */}
                  <div className="rounded-xl border border-emerald-300 dark:border-emerald-800 bg-emerald-50/40 dark:bg-emerald-950/20 p-3.5 space-y-1.5">
                    <div className="flex items-center justify-between">
                      <label className="block text-xs font-bold text-emerald-950 dark:text-emerald-200">
                        1. Passed: VDI OK
                      </label>
                      <span className="text-[10px] font-semibold bg-emerald-200/80 dark:bg-emerald-900/60 text-emerald-900 dark:text-emerald-200 px-1.5 py-0.5 rounded">
                        Finishing WIP
                      </span>
                    </div>
                    <input
                      type="number"
                      min="0"
                      max={reworkFormMetrics.availPcs}
                      value={reworkVdiOkPcs}
                      onChange={(e) => setReworkVdiOkPcs(e.target.value)}
                      placeholder="0"
                      className="w-full rounded-lg border border-emerald-300 dark:border-emerald-700 bg-white dark:bg-slate-900 px-3 py-1.5 font-mono text-sm font-black text-emerald-900 dark:text-emerald-300 focus:ring-2 focus:ring-emerald-500"
                    />
                    <div className="text-[11px] font-mono text-emerald-700 dark:text-emerald-400">
                      {reworkFormMetrics.okMt} MT · {fmt(reworkFormMetrics.okMtr, 'm')}
                    </div>
                    <p className="text-[10px] text-emerald-800 dark:text-emerald-300/80 leading-tight">
                      Releases directly to Finishing Queue for Work Order #{reworkTargetWo.work_order_no}.
                    </p>
                  </div>

                  {/* Option 2: Diverted */}
                  <div className="rounded-xl border border-blue-300 dark:border-blue-800 bg-blue-50/40 dark:bg-blue-950/20 p-3.5 space-y-1.5">
                    <div className="flex items-center justify-between">
                      <label className="block text-xs font-bold text-blue-950 dark:text-blue-200">
                        2. Diverted
                      </label>
                      <span className="text-[10px] font-semibold bg-blue-200/80 dark:bg-blue-900/60 text-blue-900 dark:text-blue-200 px-1.5 py-0.5 rounded">
                        Other WO
                      </span>
                    </div>
                    <input
                      type="number"
                      min="0"
                      max={reworkFormMetrics.availPcs}
                      value={reworkDivertedPcs}
                      onChange={(e) => handleReworkDivertedChange(e.target.value)}
                      placeholder="0"
                      className="w-full rounded-lg border border-blue-300 dark:border-blue-700 bg-white dark:bg-slate-900 px-3 py-1.5 font-mono text-sm font-black text-blue-900 dark:text-blue-300 focus:ring-2 focus:ring-blue-500"
                    />
                    <div className="text-[11px] font-mono text-blue-700 dark:text-blue-400">
                      {reworkFormMetrics.divMt} MT · {fmt(reworkFormMetrics.divMtr, 'm')}
                    </div>
                    <p className="text-[10px] text-blue-800 dark:text-blue-300/80 leading-tight">
                      Diverts reworked tubes to another Work Order.
                    </p>
                  </div>

                  {/* Option 3: Scrapped */}
                  <div className="rounded-xl border border-rose-300 dark:border-rose-800 bg-rose-50/40 dark:bg-rose-950/20 p-3.5 space-y-1.5">
                    <div className="flex items-center justify-between">
                      <label className="block text-xs font-bold text-rose-950 dark:text-rose-200">
                        3. Rejection / Scrap
                      </label>
                      <span className="text-[10px] font-semibold bg-rose-200/80 dark:bg-rose-900/60 text-rose-900 dark:text-rose-200 px-1.5 py-0.5 rounded">
                        Scrapped
                      </span>
                    </div>
                    <input
                      type="number"
                      min="0"
                      max={reworkFormMetrics.availPcs}
                      value={reworkRejectionPcs}
                      onChange={(e) => handleReworkRejectionChange(e.target.value)}
                      placeholder="0"
                      className="w-full rounded-lg border border-rose-300 dark:border-rose-700 bg-white dark:bg-slate-900 px-3 py-1.5 font-mono text-sm font-black text-rose-900 dark:text-rose-300 focus:ring-2 focus:ring-rose-500"
                    />
                    <div className="text-[11px] font-mono text-rose-700 dark:text-rose-400">
                      {reworkFormMetrics.rejMt} MT · {fmt(reworkFormMetrics.rejMtr, 'm')}
                    </div>
                    <p className="text-[10px] text-rose-800 dark:text-rose-300/80 leading-tight">
                      Material unrecoverable after rework attempt.
                    </p>
                  </div>
                </div>
              </div>

              {/* Conditional Target Work Order Selection if Diverted > 0 */}
              {reworkFormMetrics.divPcs > 0 && (
                <div className="rounded-xl border border-blue-200 dark:border-blue-800/70 bg-blue-50/50 dark:bg-blue-950/20 p-4 space-y-3 animate-in fade-in duration-150">
                  <div className="flex items-center gap-2 text-blue-900 dark:text-blue-200 font-bold text-xs">
                    <GitFork size={15} />
                    Target Work Order for Diversion ({reworkFormMetrics.divPcs} Nos / {fmt(reworkFormMetrics.divMtr, 'm')})
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                        Select Target Work Order *
                      </label>
                      <WorkOrderSelect
                        required
                        value={reworkTargetWoId}
                        onChange={(val) => setReworkTargetWoId(val)}
                        workOrders={availableTargetWos}
                        placeholder="-- Choose Target WO --"
                        searchPlaceholder="Search target order by WO#, customer, size..."
                        buttonClassName="text-xs min-h-[40px]"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                        Diversion Reason / Justification
                      </label>
                      <input
                        type="text"
                        value={reworkDiversionReason}
                        onChange={(e) => setReworkDiversionReason(e.target.value)}
                        placeholder="e.g. Diverted after straightening/cutting to size"
                        className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-xs text-slate-800 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:ring-2 focus:ring-blue-500"
                      />
                    </div>
                  </div>
                </div>
              )}

              {/* Live Processing Balance Bar */}
              <div
                className={`p-3 rounded-xl text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-1 font-mono font-medium ${
                  reworkFormMetrics.isValid
                    ? 'bg-emerald-50 dark:bg-emerald-950/30 text-emerald-900 dark:text-emerald-200 border border-emerald-300 dark:border-emerald-800'
                    : 'bg-rose-50 dark:bg-rose-950/30 text-rose-900 dark:text-rose-200 border border-rose-300 dark:border-rose-800 font-bold'
                }`}
              >
                <span>
                  Processed: <strong>{reworkFormMetrics.totalProcessed}</strong> / {reworkFormMetrics.availPcs} Nos
                  (OK: {reworkFormMetrics.okPcs}, Diverted: {reworkFormMetrics.divPcs}, Scrap: {reworkFormMetrics.rejPcs})
                </span>
                <span>
                  {reworkFormMetrics.totalProcessed === 0 ? (
                    '⚠️ Enter at least 1 Nos to process'
                  ) : reworkFormMetrics.totalProcessed > reworkFormMetrics.availPcs ? (
                    `⚠️ Exceeds available salvage by ${reworkFormMetrics.totalProcessed - reworkFormMetrics.availPcs} Nos`
                  ) : reworkFormMetrics.divPcs > 0 && !reworkTargetWoId ? (
                    '⚠️ Select a Target Work Order for diversion'
                  ) : (
                    `✓ Valid (${reworkFormMetrics.remainingSalvage} Nos salvage will remain)`
                  )}
                </span>
              </div>

              {/* Remarks */}
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Rework Clearance Remarks / Notes
                </label>
                <input
                  type="text"
                  value={reworkRemarks}
                  onChange={(e) => setReworkRemarks(e.target.value)}
                  placeholder="e.g. Straightened on Bigwood machine, surface re-inspected 100% OK"
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-xs text-slate-800 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:ring-2 focus:ring-amber-500"
                />
              </div>

              {/* Modal Footer */}
              <div className="flex items-center justify-end gap-3 pt-4 border-t border-slate-100 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => setReworkModalOpen(false)}
                  className="rounded-lg border border-slate-300 dark:border-slate-700 px-4 py-2 text-xs font-semibold text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={reworkSaving || !reworkFormMetrics.isValid}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-amber-600 px-5 py-2 text-xs font-bold text-white shadow-md hover:bg-amber-700 active:scale-95 disabled:opacity-40 disabled:cursor-not-allowed transition-all"
                >
                  {reworkSaving ? (
                    <>
                      <RefreshCw size={13} className="animate-spin" /> Processing Rework...
                    </>
                  ) : (
                    <>
                      <Check size={14} /> Confirm & Process Rework
                    </>
                  )}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
