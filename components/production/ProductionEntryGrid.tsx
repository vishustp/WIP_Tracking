'use client';

import { useMemo, useState, useCallback, useEffect } from 'react';
import { AlertTriangle, CheckCircle2 } from 'lucide-react';
import { createClient } from '@/lib/supabase/client';
import { useQueue } from '@/hooks/useQueue';
import { useHistory } from '@/hooks/useHistory';
import { validateProductionEntry } from '@/lib/productionValidation';
import {
  calc,
  calcElongationFactor,
  fmt,
  n,
  mtrFromPcs,
  mtFromMtr,
  attachPcsToRemarks,
  extractPcsFromRemarks,
  attachCustomLengthToRemarks,
  extractCustomLengthFromRemarks,
  attachBundleTypeToRemarks,
  extractBundleTypeFromRemarks,
  isHollowBankOrder,
} from '@/lib/productionUtils';
import { StageCode, STAGES, PRODUCTION_ENTRY_STAGES, Row, ProductionEntry } from '@/types';
import { usePermissions, getFormAccess } from '@/lib/permissions';
import FormAccessBanner from '@/components/common/FormAccessBanner';
import { WipSummaryCards } from '@/components/production/WipSummaryCards';
import { showErrorDialog } from '@/lib/errorDialog';

// Modular Subcomponents
import dynamic from 'next/dynamic';
import ProductionToolbar from '@/components/production/ProductionToolbar';
import ProductionQueueTable from '@/components/production/ProductionQueueTable';
import ProductionHistoryTable from '@/components/production/ProductionHistoryTable';
import type { CampaignBundle } from '@/components/production/modals/BundlingCampaignModal';

const EditEntryModal = dynamic(() => import('@/components/production/modals/EditEntryModal'), { ssr: false });
const DeleteEntryModal = dynamic(() => import('@/components/production/modals/DeleteEntryModal'), { ssr: false });
const BundlingCampaignModal = dynamic(() => import('@/components/production/modals/BundlingCampaignModal'), { ssr: false });
const BandSawCuttingModal = dynamic(() => import('@/components/production/modals/BandSawCuttingModal'), { ssr: false });
const DeclareRejectionModal = dynamic(() => import('@/components/rejections/DeclareRejectionModal'), { ssr: false });
const CloseRollingModal = dynamic(() => import('@/components/production/modals/CloseRollingModal'), { ssr: false });

function getCurrentDateStr(): string {
  const d = new Date();
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export interface ProductionEntryGridProps {
  initialStage?: string;
}

export default function ProductionEntryGrid({ initialStage }: ProductionEntryGridProps = {}) {
  const supabase = useMemo(() => createClient(), []);
  const {
    user,
    groupConfig,
    roleTitle,
    workCenter,
    workCenterLabel,
    isStageAllowed,
    canDeleteForStage,
    canEditForStage,
    canCloseRollingPlan,
    isAdmin,
    isSuperUser,
  } = usePermissions();

  const validInitial = useMemo<StageCode>(() => {
    if (initialStage && PRODUCTION_ENTRY_STAGES.some((s) => s.code === initialStage)) {
      return initialStage as StageCode;
    }
    if (workCenter && PRODUCTION_ENTRY_STAGES.some((s) => s.code === workCenter)) {
      return workCenter as StageCode;
    }
    return 'HOT_ROLLING';
  }, [initialStage, workCenter]);

  // --- State ---
  const [stage, setStage] = useState<StageCode>(validInitial);

  useEffect(() => {
    if (initialStage && PRODUCTION_ENTRY_STAGES.some((s) => s.code === initialStage)) {
      setStage(initialStage as StageCode);
    }
  }, [initialStage]);

  useEffect(() => {
    if ((stage as string) === 'BAND_SAW' || (stage as string) === 'VDI') {
      setStage('HOT_ROLLING');
    }
  }, [stage]);

  const [date, setDate] = useState(() => getCurrentDateStr());

  const [search, setSearch] = useState('');
  const [woFilter, setWoFilter] = useState('');
  const [entryStage, setEntryStage] = useState('');
  const [entryRoute, setEntryRoute] = useState('');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');

  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [validationErrors, setValidationErrors] = useState<Array<{ workOrder: string; message: string; rowKey?: string }>>([]);

  // Expandable work center WIP breakdown per row
  const [expandedRows, setExpandedRows] = useState<Record<string, boolean>>({});

  // Modals state
  const [editing, setEditing] = useState<ProductionEntry | null>(null);
  const [deleteId, setDeleteId] = useState<string | null>(null);
  const [deleteBusy, setDeleteBusy] = useState(false);

  // Campaign multi-work order bundling modal state (Rule 2)
  const [bundlingCampaign, setBundlingCampaign] = useState<Row | null>(null);
  const [campaignBundles, setCampaignBundles] = useState<CampaignBundle[]>([]);
  const [bundlingSaving, setBundlingSaving] = useState(false);

  // Band Saw cutting modal state
  const [bandSawRow, setBandSawRow] = useState<Row | null>(null);

  // Line rejection modal state
  const [rejectRow, setRejectRow] = useState<Row | null>(null);

  // Close Rolling Plan modal state
  const [closeRollingRow, setCloseRollingRow] = useState<Row | null>(null);

  // --- Data fetching ---
  const { rows, setRows, loading: queueLoading, reload: reloadQueue } = useQueue(stage);
  const { entries, loading: historyLoading, reload: reloadHistory } = useHistory(
    search,
    entryStage,
    entryRoute,
    fromDate,
    toDate
  );

  const [factoryWip, setFactoryWip] = useState<any[]>([]);
  const [serverSummary, setServerSummary] = useState<any[] | null>(null);
  const [childWoIds, setChildWoIds] = useState<Set<string>>(new Set());
  const [planMhMap, setPlanMhMap] = useState<Map<string, { mh_od?: number | null; mh_wt?: number | null; mh_l1?: number | null; mh_l2?: number | null; mh_avg_length?: number | null }>>(new Map());
  const [campaignChildOrdersMap, setCampaignChildOrdersMap] = useState<Map<string, any[]>>(new Map());

  // Factory-wide WIP and child order tracking
  const loadFactoryWip = useCallback(async () => {
    try {
      let queueOk = false;
      try {
        const qRes = await fetch(`/api/production/queue?stage=${stage}&_t=${Date.now()}`, {
          cache: 'no-store',
          headers: { Pragma: 'no-cache', 'Cache-Control': 'no-cache' },
        });
        if (qRes.ok) {
          const json = await qRes.json();
          if (Array.isArray(json?.summary)) {
            setServerSummary(json.summary);
            queueOk = true;
          }
          if (Array.isArray(json?.data)) {
            const mhMap = new Map<string, { mh_od?: number | null; mh_wt?: number | null; mh_l1?: number | null; mh_l2?: number | null; mh_avg_length?: number | null }>();
            const campaignChildMap = new Map<string, any[]>();
            const cIds = new Set<string>();
            for (const r of json.data) {
              const mhEntry = {
                mh_od: r.mh_od ?? null,
                mh_wt: r.mh_wt ?? null,
                mh_l1: r.mh_l1 ?? null,
                mh_l2: r.mh_l2 ?? null,
                mh_avg_length: r.mh_avg_length ?? null,
              };
              if (r.work_order_id) mhMap.set(r.work_order_id, mhEntry);
              if (r.work_order_no) mhMap.set(String(r.work_order_no).trim(), mhEntry);
              if (Array.isArray(r.child_work_orders) && r.child_work_orders.length > 0) {
                if (r.work_order_id) campaignChildMap.set(r.work_order_id, r.child_work_orders);
                if (r.work_order_no) campaignChildMap.set(String(r.work_order_no).trim(), r.child_work_orders);
                if (r.plan_id) campaignChildMap.set(r.plan_id, r.child_work_orders);
                if (r.plan_no) campaignChildMap.set(String(r.plan_no).trim(), r.child_work_orders);
                for (const c of r.child_work_orders) {
                  const cId = c.work_order_id || c.id;
                  if (cId) cIds.add(cId);
                }
              }
            }
            setPlanMhMap(mhMap);
            setCampaignChildOrdersMap(campaignChildMap);
            setChildWoIds(cIds);
          }
        }
      } catch {
        // ignore
      }

      if (queueOk) {
        return;
      }

      const [wipRes, plansRes] = await Promise.all([
        supabase.from('vw_route_stage_wip').select('*'),
        supabase.from('rolling_plans').select('id, plan_no, status, work_order_id, mh_od, mh_wt, mh_l1, mh_l2, work_orders(work_order_no)').not('status', 'is', null),
      ]);
      if (wipRes.data) {
        setFactoryWip(
          wipRes.data.filter(
            (w: any) =>
              w.work_order_id !== '00000000-0000-0000-0000-00000000000b' &&
              String(w.work_order_no || '').trim().toUpperCase() !== 'HB-BUFFER' &&
              String(w.work_order_no || '').trim().toUpperCase() !== 'HOLLOW BANK'
          )
        );
      }
      if (plansRes.data) {
        const cIds = new Set<string>();
        const mhMap = new Map<string, { mh_od?: number | null; mh_wt?: number | null; mh_l1?: number | null; mh_l2?: number | null; mh_avg_length?: number | null }>();
        const campaignChildMap = new Map<string, any[]>();

        for (const p of plansRes.data) {
          try {
            const parsed = typeof p.status === 'string' ? JSON.parse(p.status) : p.status;
            const mhOd = Number(p.mh_od || parsed?.mh_od || parsed?.cust_od || parsed?.sm?.cust_od || parsed?.sizing_mill?.cust_od || 0) || null;
            const mhWt = Number(p.mh_wt || parsed?.mh_wt || parsed?.cust_wt || parsed?.sm?.rolling_wt || parsed?.sm?.cust_wt || parsed?.sizing_mill?.rolling_wt || 0) || null;
            const mhL1 = Number(p.mh_l1 || parsed?.mh_l1 || parsed?.sm?.sm_len || 0) || null;
            const mhL2 = Number(p.mh_l2 || parsed?.mh_l2 || parsed?.sm?.sm_len || 0) || null;
            const mhAvg = mhL1 && mhL2 ? (mhL1 + mhL2) / 2 : mhL1 || mhL2 || null;

            if (p.work_order_id) {
              mhMap.set(p.work_order_id, { mh_od: mhOd, mh_wt: mhWt, mh_l1: mhL1, mh_l2: mhL2, mh_avg_length: mhAvg });
            }
            if ((p as any).work_orders?.work_order_no) {
              mhMap.set(String((p as any).work_orders.work_order_no).trim(), { mh_od: mhOd, mh_wt: mhWt, mh_l1: mhL1, mh_l2: mhL2, mh_avg_length: mhAvg });
            }

            if (parsed?.is_master && Array.isArray(parsed?.child_work_orders)) {
              const children = parsed.child_work_orders;
              if (p.work_order_id) campaignChildMap.set(p.work_order_id, children);
              if (parsed.master_wo_id) campaignChildMap.set(parsed.master_wo_id, children);
              if (parsed.master_wo_no) campaignChildMap.set(String(parsed.master_wo_no).trim(), children);
              if ((p as any).work_orders?.work_order_no) campaignChildMap.set(String((p as any).work_orders.work_order_no).trim(), children);
              if (p.id) campaignChildMap.set(p.id, children);
              if ((p as any).plan_no) campaignChildMap.set(String((p as any).plan_no).trim(), children);
              if (parsed.plan_no) campaignChildMap.set(String(parsed.plan_no).trim(), children);

              for (const c of children) {
                const cId = c.work_order_id || c.id;
                if (cId) {
                  cIds.add(cId);
                  mhMap.set(cId, { mh_od: mhOd, mh_wt: mhWt, mh_l1: mhL1, mh_l2: mhL2, mh_avg_length: mhAvg });
                }
                if (c.work_order_no) {
                  mhMap.set(String(c.work_order_no).trim(), { mh_od: mhOd, mh_wt: mhWt, mh_l1: mhL1, mh_l2: mhL2, mh_avg_length: mhAvg });
                }
              }
            } else if (parsed?.is_child && p.work_order_id) {
              cIds.add(p.work_order_id);
            }
          } catch {
            // ignore JSON parse error
          }
        }
        setChildWoIds(cIds);
        setPlanMhMap(mhMap);
        setCampaignChildOrdersMap(campaignChildMap);
      }
    } catch {
      // ignore
    }
  }, [supabase, stage]);

  useEffect(() => {
    void loadFactoryWip();
  }, [loadFactoryWip, stage]);

  const routes = useMemo(
    () => Array.from(new Set(entries.map((e) => e.route_code))).sort(),
    [entries]
  );

  const stageFormAccess = useMemo(() => {
    return getFormAccess(user, 'production_entry', stage);
  }, [user, stage]);
  const isAllowed = stageFormAccess.isAllowed;

  // Toggle single row expansion
  const toggleRowExpansion = (key: string) => {
    setExpandedRows((prev) => ({
      ...prev,
      [key]: !prev[key],
    }));
  };

  // Filter queue rows by Work Order No, Customer, Grade, Master Plan No, or Child Work Orders
  const filteredRows = useMemo(() => {
    const isRollingStage = stage === 'HOT_ROLLING' || stage === 'ROLLING';
    const nonHollowRows = rows
      .filter((r) => !isHollowBankOrder(r))
      .filter((r) => {
        // In Rolling production entry, 104% tolerance is not mandatory to enter.
        // Do not show 0 pcs in Rolling production entry:
        if (isRollingStage) {
          const balPcs = Number(r.balance_to_make_pcs ?? 0);
          return balPcs >= 1;
        }
        return true;
      });
    if (!woFilter.trim()) return nonHollowRows;
    const q = woFilter.toLowerCase().trim();
    const cleanQ = q.replace(/[^a-z0-9]/g, '');

    const textMatches = (val?: string | null) => {
      if (!val) return false;
      const str = String(val).toLowerCase();
      if (str.includes(q)) return true;
      if (cleanQ.length > 0 && str.replace(/[^a-z0-9]/g, '').includes(cleanQ)) return true;
      return false;
    };

    return nonHollowRows.filter((r) => {

      // 1. Check direct row fields
      if (
        textMatches(r.work_order_no) ||
        textMatches(r.customer_name) ||
        textMatches(r.specification) ||
        textMatches(r.master_plan_no) ||
        textMatches(r.plan_no) ||
        textMatches(r.master_wo_no)
      ) {
        return true;
      }

      // 2. Check child work orders (attached on row or loaded from campaign plan map)
      const children: any[] =
        r.child_work_orders && r.child_work_orders.length > 0
          ? r.child_work_orders
          : campaignChildOrdersMap.get(r.work_order_id) ||
            (r.work_order_no ? campaignChildOrdersMap.get(r.work_order_no) : null) ||
            (r.plan_id ? campaignChildOrdersMap.get(r.plan_id) : null) ||
            [];

      if (
        children.some((c: any) =>
          textMatches(c.work_order_no) ||
          textMatches(c.wo_no) ||
          textMatches(c.order_no) ||
          textMatches(c.customer_name) ||
          textMatches(c.grade) ||
          textMatches(c.specification) ||
          textMatches(c.finish_size)
        )
      ) {
        return true;
      }

      return false;
    });
  }, [rows, woFilter, campaignChildOrdersMap, stage]);

  // Toggle all rows expansion
  // Toggle all rows expansion
  const toggleAllRows = () => {
    const targetRows = filteredRows.length > 0 ? filteredRows : rows;
    const allExpanded = targetRows.every((r) => expandedRows[r.plan_id ? `${r.work_order_id}|${r.route_id}|${r.plan_id}` : `${r.work_order_id}|${r.route_id}`]);
    const newState: Record<string, boolean> = { ...expandedRows };
    targetRows.forEach((r) => {
      newState[r.plan_id ? `${r.work_order_id}|${r.route_id}|${r.plan_id}` : `${r.work_order_id}|${r.route_id}`] = !allExpanded;
    });
    setExpandedRows(newState);
  };

  // Row update helper with bidirectional PCS <-> MTR conversion
  const updateRow = (
    key: string,
    field: keyof Pick<
      Row,
      'pcs' | 'mtr' | 'rejection_pcs' | 'rejection_mtr' | 'htc_ok_pcs' | 'htc_ok_mtr' | 'heat_lot_no' | 'remarks' | 'input_l1' | 'input_l2'
    >,
    value: string
  ) => {
    setRows((current) =>
      current.map((r) => {
        const rKey = r.plan_id ? `${r.work_order_id}|${r.route_id}|${r.plan_id}` : `${r.work_order_id}|${r.route_id}`;
        if (rKey !== key) return r;

        // Rolling Mtr and MT calculated based on MH dimensions if applicable
        const mhL1 = Number(r.mh_l1 || 0);
        const mhL2 = Number(r.mh_l2 || 0);
        const computedMhAvg = mhL1 > 0 && mhL2 > 0 ? (mhL1 + mhL2) / 2 : mhL1 || mhL2 || 0;
        const effectiveMhAvg = Number(r.mh_avg_length || 0) > 0 ? Number(r.mh_avg_length) : computedMhAvg;

        const dynL1 = Number(field === 'input_l1' ? value : (r.input_l1 || r.mh_l1 || r.l1 || 0));
        const dynL2 = Number(field === 'input_l2' ? value : (r.input_l2 || r.mh_l2 || r.l2 || 0));
        const customAvg = dynL1 > 0 && dynL2 > 0 ? (dynL1 + dynL2) / 2 : dynL1 || dynL2 || 0;

        const isMhStage = stage === 'HOT_ROLLING' || stage === 'ROLLING' || stage === 'HOLLOW_HEAT_TREATMENT';
        const isDrawStage = stage === 'DRAW' || stage === 'PILGER';
        const planMh = planMhMap.get(r.work_order_id) || (r.work_order_no ? planMhMap.get(String(r.work_order_no).trim()) : undefined);
        const mhOd = Number(r.mh_od || planMh?.mh_od || 0);
        const mhWt = Number(r.mh_wt || planMh?.mh_wt || 0);
        const finOd = Number(r.od || 0);
        const finWt = Number(r.wl || 0);
        const elongationFactor = calcElongationFactor(mhOd, mhWt, finOd, finWt);
        const mhBaseLen = effectiveMhAvg > 0 ? effectiveMhAvg : 4.49;
        const elongatedAvg = elongationFactor > 1 ? Number((mhBaseLen * elongationFactor).toFixed(3)) : 0;

        const effectiveAvg =
          customAvg > 0
            ? customAvg
            : isMhStage
            ? (effectiveMhAvg > 0
                ? effectiveMhAvg
                : n(r.avg_length) > 0
                ? n(r.avg_length)
                : 6.0)
            : isDrawStage && elongatedAvg > 0
            ? elongatedAvg
            : (n(r.avg_length) > 0
                ? n(r.avg_length)
                : 6.0);

        const isRollingStage = stage === 'HOT_ROLLING' || stage === 'ROLLING';
        const isHtcStage = stage === 'HTC' || stage === 'ROLLING';

        if (field === 'input_l1' || field === 'input_l2') {
          const currentPcs = n(r.pcs);
          const mtrVal = currentPcs > 0 ? String(Number(mtrFromPcs(currentPcs, effectiveAvg).toFixed(2))) : r.mtr;
          return {
            ...r,
            [field]: value,
            mtr: mtrVal,
          };
        }

        if (field === 'pcs') {
          const mtrVal = value === '' ? '' : String(Number(mtrFromPcs(n(value), effectiveAvg).toFixed(2)));
          const currentPcs = n(value);
          const currentRejPcs = n(r.rejection_pcs);
          const autoHtcPcs = Math.max(0, currentPcs - currentRejPcs);
          const autoHtcMtr = autoHtcPcs > 0 ? String(Number(mtrFromPcs(autoHtcPcs, effectiveAvg).toFixed(2))) : '0';

          return {
            ...r,
            pcs: value,
            mtr: mtrVal,
            htc_ok_pcs: isHtcStage ? (value === '' ? '' : String(autoHtcPcs)) : r.htc_ok_pcs,
            htc_ok_mtr: isHtcStage ? (value === '' ? '' : autoHtcMtr) : r.htc_ok_mtr,
          };
        }

        if (field === 'mtr') {
          // Allow user to manually correct/type MTR directly without overwriting their PCS
          return {
            ...r,
            mtr: value,
          };
        }

        if (field === 'rejection_pcs') {
          const rejMtrVal = value === '' ? '' : String(Number(mtrFromPcs(n(value), effectiveAvg).toFixed(2)));
          const currentPcs = n(r.pcs);
          const currentRejPcs = n(value);
          const autoHtcPcs = Math.max(0, currentPcs - currentRejPcs);
          const autoHtcMtr = autoHtcPcs > 0 ? String(Number(mtrFromPcs(autoHtcPcs, effectiveAvg).toFixed(2))) : '0';

          return {
            ...r,
            rejection_pcs: value,
            rejection_mtr: rejMtrVal,
            htc_ok_pcs: isHtcStage ? (r.pcs === '' ? '' : String(autoHtcPcs)) : r.htc_ok_pcs,
            htc_ok_mtr: isHtcStage ? (r.pcs === '' ? '' : autoHtcMtr) : r.htc_ok_mtr,
          };
        }

        if (field === 'rejection_mtr') {
          return {
            ...r,
            rejection_mtr: value,
          };
        }

        if (field === 'htc_ok_pcs') {
          const htcMtrVal = value === '' ? '' : String(Number(mtrFromPcs(n(value), effectiveAvg).toFixed(2)));
          return {
            ...r,
            htc_ok_pcs: value,
            htc_ok_mtr: htcMtrVal,
          };
        }

        if (field === 'htc_ok_mtr') {
          return {
            ...r,
            htc_ok_mtr: value,
          };
        }

        return { ...r, [field]: value };
      })
    );
  };

  // Aggregate WIP across all work orders in current queue & factory-wide
  const workCenterSummary = useMemo(() => {
    if (serverSummary && serverSummary.length > 0) {
      const baseList = serverSummary.map((s) => ({ ...s }));
      const activeItem = baseList.find((x) => x.stage_code === stage);
      if (activeItem) {
        const isRolling = stage === 'HOT_ROLLING' || stage === 'ROLLING';
        const activeRows = isRolling
          ? rows.filter((r) => Number(r.balance_to_make_pcs ?? 0) >= 1)
          : rows;
        activeItem.availMtr = activeRows.reduce(
          (sum, r) => sum + Number(r.balance_to_make_mtr ?? (isRolling ? 0 : r.max_allowed_mtr) ?? 0),
          0
        );
        activeItem.availPcs = activeRows.reduce(
          (sum, r) => sum + Number(r.balance_to_make_pcs ?? (isRolling ? 0 : r.max_allowed_pcs) ?? 0),
          0
        );
        activeItem.availMt = activeRows.reduce((sum, r) => {
          const isMhStage = stage === 'ROLLING' || stage === 'HOLLOW_HEAT_TREATMENT' || stage === 'DRAW';
          const planMh = planMhMap.get(r.work_order_id) || (r.work_order_no ? planMhMap.get(String(r.work_order_no).trim()) : undefined);
          const od = isMhStage ? Number(r.mh_od || planMh?.mh_od || r.od || 0) : Number(r.od || 0);
          const wt = isMhStage ? Number(r.mh_wt || planMh?.mh_wt || r.wl || 0) : Number(r.wl || 0);
          const mtrVal = Number(r.balance_to_make_mtr ?? (isRolling ? 0 : r.max_allowed_mtr) ?? 0);
          return sum + mtFromMtr(mtrVal, od, wt);
        }, 0);
        activeItem.count = activeRows.length;
      }
      return baseList;
    }

    const summary: Record<
      StageCode,
      { label: string; stage_code: StageCode; availMtr: number; availPcs: number; availMt: number; count: number }
    > = {
      HOT_ROLLING: { label: 'Hot Rolling Mill', stage_code: 'HOT_ROLLING', availMtr: 0, availPcs: 0, availMt: 0, count: 0 },
      HTC: { label: 'HTC', stage_code: 'HTC', availMtr: 0, availPcs: 0, availMt: 0, count: 0 },
      ROLLING: { label: 'Rolling Mill', stage_code: 'ROLLING', availMtr: 0, availPcs: 0, availMt: 0, count: 0 },
      HOLLOW_HEAT_TREATMENT: {
        label: 'Hollow Heat Treatment',
        stage_code: 'HOLLOW_HEAT_TREATMENT',
        availMtr: 0,
        availPcs: 0,
        availMt: 0,
        count: 0,
      },
      IP_CUTTING: { label: 'IP Cutting (Band Saw)', stage_code: 'IP_CUTTING', availMtr: 0, availPcs: 0, availMt: 0, count: 0 },
      DRAW: { label: 'Draw Bench', stage_code: 'DRAW', availMtr: 0, availPcs: 0, availMt: 0, count: 0 },
      PILGER: { label: 'Cold Pilger Mill', stage_code: 'PILGER', availMtr: 0, availPcs: 0, availMt: 0, count: 0 },
      HEAT_TREATMENT: { label: 'Heat Treatment', stage_code: 'HEAT_TREATMENT', availMtr: 0, availPcs: 0, availMt: 0, count: 0 },
      BAND_SAW: { label: 'Band Saw', stage_code: 'BAND_SAW', availMtr: 0, availPcs: 0, availMt: 0, count: 0 },
      VDI: { label: 'VDI / QC Inspection', stage_code: 'VDI', availMtr: 0, availPcs: 0, availMt: 0, count: 0 },
      VDI_SALVAGE: { label: 'VDI Salvage', stage_code: 'VDI_SALVAGE', availMtr: 0, availPcs: 0, availMt: 0, count: 0 },
      FINISHING: { label: 'Finishing Line', stage_code: 'FINISHING', availMtr: 0, availPcs: 0, availMt: 0, count: 0 },
    };

    const resolveStageCode = (w: any): StageCode | null => {
      if (!w) return null;
      const raw = String(w.stage_code || w.stage_name || w.stage_id || '').toUpperCase().trim();
      if (raw === 'HOT_ROLLING' || raw === 'HOT ROLLING' || raw === 'HOT_ROLL') return 'HOT_ROLLING';
      if (raw === 'HTC' || raw.includes('HTC') || raw.includes('HOT TEST')) return 'HTC';
      if (raw === 'HOLLOW_HEAT_TREATMENT' || raw.includes('HOLLOW')) return 'HOLLOW_HEAT_TREATMENT';
      if (raw === 'ROLLING' || raw.includes('ROLL')) return 'HOT_ROLLING';
      if (raw === 'IP_CUTTING' || raw.includes('IP_CUT') || raw.includes('IP CUT')) return 'IP_CUTTING';
      if (raw === 'DRAW' || raw.includes('DRAW')) return 'DRAW';
      if (raw === 'PILGER' || raw.includes('PILGER')) return 'PILGER';
      if (raw === 'HEAT_TREATMENT' || raw.includes('HEAT')) return 'HEAT_TREATMENT';
      if (raw === 'BAND_SAW' || raw.includes('BAND') || raw.includes('SAW') || raw.includes('CUT')) return 'BAND_SAW';
      if (raw === 'VDI_SALVAGE' || raw.includes('SALVAGE')) return 'VDI_SALVAGE';
      if (raw === 'VDI' || raw.includes('VDI') || raw.includes('INSPECT')) return 'VDI';
      if (raw === 'FINISHING' || raw.includes('FINISH')) return 'FINISHING';
      return null;
    };

    // 1. Primary Source of Truth: serverSummary returned by /api/production/queue
    // (guarantees 100% mathematical parity with Dashboard and Size-Grade WIP Matrix)
    if (serverSummary && serverSummary.length > 0) {
      serverSummary.forEach((s: any) => {
        const sc = resolveStageCode({ stage_code: s.stage_code });
        if (sc && summary[sc]) {
          summary[sc].availMtr = Number(s.availMtr || 0);
          summary[sc].availPcs = Number(s.availPcs || 0);
          summary[sc].availMt = Number(s.availMt || 0);
          summary[sc].count = Number(s.count || 0);
        }
      });

      const activeSc = resolveStageCode({ stage_code: stage });
      if (activeSc && summary[activeSc] && rows && rows.length > 0) {
        const queueTotalMtr = rows.reduce((sum, r) => {
          if (r.is_child && r.master_wo_id) return sum;
          return sum + Number(r.ready_mtr ?? r.balance_to_make_mtr ?? r.max_allowed_mtr ?? 0);
        }, 0);
        const queueTotalPcs = rows.reduce((sum, r) => {
          if (r.is_child && r.master_wo_id) return sum;
          return sum + Number(r.ready_pcs ?? r.balance_to_make_pcs ?? r.max_allowed_pcs ?? 0);
        }, 0);
        const queueTotalMt = rows.reduce((sum, r) => {
          if (r.is_child && r.master_wo_id) return sum;
          const isMhStage = activeSc === 'HOT_ROLLING' || activeSc === 'ROLLING' || activeSc === 'HOLLOW_HEAT_TREATMENT' || activeSc === 'DRAW';
          const planMh = planMhMap.get(r.work_order_id) || (r.work_order_no ? planMhMap.get(String(r.work_order_no).trim()) : undefined);
          const od = isMhStage ? Number(r.mh_od || planMh?.mh_od || r.od || 0) : Number(r.od || 0);
          const wt = isMhStage ? Number(r.mh_wt || planMh?.mh_wt || r.wl || 0) : Number(r.wl || 0);
          const mtrVal = Number(r.ready_mtr ?? r.balance_to_make_mtr ?? r.max_allowed_mtr ?? 0);
          return sum + mtFromMtr(mtrVal, od, wt);
        }, 0);

        summary[activeSc].availMtr = queueTotalMtr;
        summary[activeSc].availPcs = queueTotalPcs;
        summary[activeSc].availMt = queueTotalMt;
        summary[activeSc].count = rows.filter((r) => !(r.is_child && r.master_wo_id)).length;
      }

      return Object.values(summary);
    }

    // 2. Fallback: Local calculation if serverSummary has not yet loaded
    let hasFactoryData = false;
    if (factoryWip && factoryWip.length > 0) {
      factoryWip.forEach((w) => {
        const sc = resolveStageCode(w);
        if (sc && summary[sc]) {
          if (sc !== 'FINISHING' && childWoIds.has(w.work_order_id)) {
            return;
          }

          const mtr = Number(w.current_wip ?? w.available_mtr ?? 0);
          let pcs = Number(w.current_wip_pcs ?? w.available_pcs ?? 0);
          const isMhStage = sc === 'HOT_ROLLING' || sc === 'ROLLING' || sc === 'HOLLOW_HEAT_TREATMENT' || sc === 'DRAW' || sc === 'PILGER';
          const planMh = planMhMap.get(w.work_order_id) || (w.work_order_no ? planMhMap.get(String(w.work_order_no).trim()) : undefined);
          const mhAvgLen = Number(w.mh_avg_length || w.mh_l1 || planMh?.mh_avg_length || planMh?.mh_l1 || 0);
          const avgLen = isMhStage && mhAvgLen > 0 ? mhAvgLen : Number(w.avg_length || 6.0);
          if (pcs === 0 && mtr > 0 && avgLen > 0) {
            pcs = Number((mtr / avgLen).toFixed(2));
          }
          const od = isMhStage ? Number(planMh?.mh_od || w.mh_od || w.od || w.size_od || 0) : Number(w.od || w.size_od || 0);
          const wt = isMhStage ? Number(planMh?.mh_wt || w.mh_wt || w.wl || w.wt || w.size_wt || 0) : Number(w.wl || w.wt || w.size_wt || 0);
          const mt = isMhStage
            ? mtFromMtr(mtr, od, wt)
            : Number(w.available_mt ?? w.current_wip_mt ?? mtFromMtr(mtr, od, wt));

          if (mtr > 0 || pcs > 0) {
            summary[sc].availMtr += mtr;
            summary[sc].availPcs += pcs;
            summary[sc].availMt += mt;
            summary[sc].count += 1;
            hasFactoryData = true;
          }
        }
      });
    }

    if (rows && rows.length > 0) {
      rows.forEach((r) => {
        if (r.work_centers_wip && r.work_centers_wip.length > 0) {
          r.work_centers_wip.forEach((w) => {
            const sc = resolveStageCode(w);
            if (sc && summary[sc]) {
              if (sc !== 'FINISHING' && childWoIds.has(r.work_order_id)) {
                return;
              }
              const mtr = Number(w.available_mtr || 0);
              const pcs = Number(w.available_pcs || 0);
              const isMhStage = sc === 'HOT_ROLLING' || sc === 'ROLLING' || sc === 'HOLLOW_HEAT_TREATMENT' || sc === 'DRAW';
              const planMh = planMhMap.get(r.work_order_id) || (r.work_order_no ? planMhMap.get(String(r.work_order_no).trim()) : undefined);
              const od = isMhStage ? Number(r.mh_od || planMh?.mh_od || r.od || 0) : Number(r.od || 0);
              const wt = isMhStage ? Number(r.mh_wt || planMh?.mh_wt || r.wl || 0) : Number(r.wl || 0);
              const mt = isMhStage
                ? mtFromMtr(mtr, od, wt)
                : Number(w.available_mt ?? mtFromMtr(mtr, od, wt));
              if (!hasFactoryData) {
                summary[sc].availMtr += mtr;
                summary[sc].availPcs += pcs;
                summary[sc].availMt += mt;
                if (mtr > 0 || pcs > 0) summary[sc].count += 1;
              }
            }
          });
        }
      });

      const activeSc = resolveStageCode({ stage_code: stage });
      if (activeSc && summary[activeSc]) {
        const queueTotalMtr = rows.reduce((sum, r) => {
          if (r.is_child && r.master_wo_id) return sum;
          return sum + Number(r.balance_to_make_mtr ?? r.max_allowed_mtr ?? 0);
        }, 0);
        const queueTotalPcs = rows.reduce((sum, r) => {
          if (r.is_child && r.master_wo_id) return sum;
          return sum + Number(r.balance_to_make_pcs ?? r.max_allowed_pcs ?? 0);
        }, 0);
        const queueTotalMt = rows.reduce((sum, r) => {
          if (r.is_child && r.master_wo_id) return sum;
          const isMhStage = activeSc === 'HOT_ROLLING' || activeSc === 'ROLLING' || activeSc === 'HOLLOW_HEAT_TREATMENT' || activeSc === 'DRAW';
          const planMh = planMhMap.get(r.work_order_id) || (r.work_order_no ? planMhMap.get(String(r.work_order_no).trim()) : undefined);
          const od = isMhStage ? Number(r.mh_od || planMh?.mh_od || r.od || 0) : Number(r.od || 0);
          const wt = isMhStage ? Number(r.mh_wt || planMh?.mh_wt || r.wl || 0) : Number(r.wl || 0);
          const mtrVal = Number(r.balance_to_make_mtr ?? r.max_allowed_mtr ?? 0);
          return sum + mtFromMtr(mtrVal, od, wt);
        }, 0);

        summary[activeSc].availMtr = queueTotalMtr;
        summary[activeSc].availPcs = queueTotalPcs;
        summary[activeSc].availMt = queueTotalMt;
        summary[activeSc].count = rows.filter((r) => !(r.is_child && r.master_wo_id)).length;
      }
    }

    return Object.values(summary);
  }, [factoryWip, rows, stage, childWoIds, serverSummary, planMhMap]);

  // Batch save (atomic)
  async function save() {
    setMessage('');
    setError('');

    if (!isStageAllowed(stage)) {
      setError(
        `Permission Denied: Your account (${groupConfig.name}) is assigned to ${workCenterLabel}. You can only record data for your assigned work center.`
      );
      return;
    }

    setError('');
    setMessage('');
    setValidationErrors([]);

    const selected = rows.filter((r) => n(r.mtr) > 0 || n(r.pcs) > 0);
    if (!selected.length) {
      setError('Enter Production PCS/MTR for at least one row.');
      return;
    }

    const allErrors = selected.flatMap((r) => {
      const errs = validateProductionEntry(r, stage);
      const rowKey = r.plan_id ? `${r.work_order_id}|${r.route_id}|${r.plan_id}` : `${r.work_order_id}|${r.route_id}`;
      return errs.map((e) => ({
        workOrder: e.workOrder,
        message: e.message,
        rowKey,
      }));
    });

    if (allErrors.length) {
      setValidationErrors(allErrors);
      showErrorDialog(allErrors);
      return;
    }

    setSaving(true);
    try {
      const payload = selected.map((r) => {
        const d = calc(r);
        const isHtcStage = stage === 'HTC' || stage === 'ROLLING';
        return {
          work_order_id: r.work_order_id,
          route_id: r.route_id,
          stage_code: r.stage_code,
          rolling_plan_id: r.plan_id || null,
          input_qty: d.mtr,
          output_qty: d.mtr,
          rejection_qty: d.rejectionMtr,
          htc_ok: isHtcStage ? (d.htcMtr || d.net_output_mtr || d.mtr) : 0,
          output_pcs: d.pcs || null,
          rejection_pcs: d.rejectionPcs || null,
          htc_ok_pcs: isHtcStage ? (d.htcPcs || d.net_output_pcs || d.pcs || null) : null,
          heat_lot_no: r.heat_lot_no || null,
          remarks: attachPcsToRemarks(r.remarks, d.pcs, d.rejectionPcs, r.input_l1, r.input_l2) || null,
        };
      });

      let sessionToken: string | null = null;
      try {
        const { data: sessionData } = await supabase.auth.getSession();
        sessionToken = sessionData?.session?.access_token || null;
      } catch {}

      const currentUserId = user?.auth_user_id || user?.id || null;

      const res = await fetch('/api/production/record', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(sessionToken ? { Authorization: `Bearer ${sessionToken}` } : {}),
        },
        body: JSON.stringify({
          entries: payload,
          p_process_date: date,
          operator_id: currentUserId,
          created_by: currentUserId,
        }),
      });

      const resData = await res.json();
      if (!res.ok || !resData.success) {
        throw new Error(resData.error || 'Failed to save production.');
      }

      setMessage('All production entries saved successfully.');
      await Promise.all([reloadQueue(), reloadHistory(), loadFactoryWip()]);
    } catch (e: unknown) {
      console.error('Full error:', e);
      setError(e instanceof Error ? e.message : 'Failed to save production.');
    } finally {
      setSaving(false);
    }
  }

  // Multi-Work Order Campaign Bundling Handlers (Rule 2)
  const openCampaignBundling = (r: Row) => {
    let targetRow = r;
    if (r.is_child && r.master_wo_id) {
      const foundMaster = rows.find((x) => x.work_order_id === r.master_wo_id);
      if (foundMaster) targetRow = foundMaster;
    }

    setBundlingCampaign(targetRow);

    const targetWoIds = new Set<string>();
    targetWoIds.add(targetRow.work_order_id);
    if (targetRow.child_work_orders && targetRow.child_work_orders.length > 0) {
      targetRow.child_work_orders.forEach((c: any) => {
        const cId = c.work_order_id || c.id;
        if (cId) targetWoIds.add(cId);
      });
    }

    const existingForTarget = campaignBundles.filter((b) => targetWoIds.has(b.wo_id));
    if (existingForTarget.length > 0) return;

    const initial: CampaignBundle[] = [];
    initial.push({
      id: `b_${Date.now()}_m`,
      wo_id: targetRow.work_order_id,
      bundle_no: targetRow.heat_lot_no || 'BDL-01',
      pcs: targetRow.pcs || '',
      mtr: targetRow.mtr || '',
      remarks: '',
    });

    if (targetRow.child_work_orders && targetRow.child_work_orders.length > 0) {
      targetRow.child_work_orders.forEach((c: any, idx: number) => {
        const cId = c.work_order_id || c.id;
        if (cId) {
          const childInRows = rows.find((x) => x.work_order_id === cId);
          initial.push({
            id: `b_${Date.now()}_c_${idx}`,
            wo_id: cId,
            bundle_no: childInRows?.heat_lot_no || `BDL-${String(idx + 2).padStart(2, '0')}`,
            pcs: childInRows?.pcs || '',
            mtr: childInRows?.mtr || '',
            remarks: '',
          });
        }
      });
    }

    setCampaignBundles(initial);
  };

  const addBundleToWo = (woId: string, defaultPrefix?: string) => {
    setCampaignBundles((prev) => {
      const existingForWo = prev.filter((b) => b.wo_id === woId);
      const nextNum = existingForWo.length + 1;
      const proposedNo = defaultPrefix
        ? `${defaultPrefix}/${nextNum}`
        : `BDL-${String(prev.length + 1).padStart(2, '0')}`;
      return [
        ...prev,
        {
          id: `b_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
          wo_id: woId,
          bundle_no: proposedNo,
          pcs: '',
          mtr: '',
          remarks: '',
        },
      ];
    });
  };

  const removeBundle = (bundleId: string) => {
    setCampaignBundles((prev) => prev.filter((b) => b.id !== bundleId));
  };

  const updateBundleField = (
    bundleId: string,
    field: 'bundle_no' | 'pcs' | 'mtr' | 'remarks' | 'bundle_type',
    val: string,
    avgLen?: number
  ) => {
    setCampaignBundles((prev) =>
      prev.map((b) => {
        if (b.id !== bundleId) return b;
        const updated = {
          ...b,
          [field]: val,
        };
        // Auto-calculate MTR when PCS is entered (based on final length / avgLen)
        if (field === 'pcs') {
          const numPcs = Number(val);
          if (avgLen && avgLen > 0 && !isNaN(numPcs) && numPcs > 0) {
            updated.mtr = String(Number((numPcs * avgLen).toFixed(2)));
          } else if (val === '' || numPcs === 0) {
            updated.mtr = '';
          }
        }
        return updated;
      })
    );
  };

  const applyBundlesToGrid = () => {
    if (!bundlingCampaign) return;
    const validBundles = campaignBundles.filter((b) => n(b.pcs) > 0 || n(b.mtr) > 0);
    if (!validBundles.length) {
      setError('Please enter bundling PCS or MTR for at least one bundle.');
      return;
    }

    setRows((prevRows) =>
      prevRows.map((r) => {
        const bundlesForWo = validBundles.filter((b) => b.wo_id === r.work_order_id);
        if (!bundlesForWo.length) return r;
        const sumPcs = bundlesForWo.reduce((s, b) => s + n(b.pcs), 0);
        const sumMtr = bundlesForWo.reduce((s, b) => s + n(b.mtr), 0);
        const bundleNos = bundlesForWo.map((b) => b.bundle_no).filter(Boolean).join(', ');
        const hasCommercial = bundlesForWo.some((b) => b.bundle_type === 'COMMERCIAL');
        const allCommercial = bundlesForWo.every((b) => b.bundle_type === 'COMMERCIAL');
        const bundleType = allCommercial ? 'COMMERCIAL' : hasCommercial ? 'COMMERCIAL' : 'PRIME';
        let baseRemarks = r.remarks || '';
        if (bundlesForWo.length > 1) {
          const commCount = bundlesForWo.filter((b) => b.bundle_type === 'COMMERCIAL').length;
          baseRemarks = commCount > 0
            ? `Multi-Bundle (${bundlesForWo.length} bdl: ${sumPcs} PCS, ${commCount} Commercial)`
            : `Multi-Bundle (${bundlesForWo.length} bundles: ${sumPcs} PCS)`;
        }
        const remarksWithPcs = attachPcsToRemarks(baseRemarks, sumPcs, 0);
        const remarksWithBundleType = attachBundleTypeToRemarks(remarksWithPcs, bundleType);
        return {
          ...r,
          pcs: String(sumPcs),
          mtr: String(Number(sumMtr.toFixed(2))),
          heat_lot_no: bundleNos || r.heat_lot_no,
          remarks: remarksWithBundleType,
        };
      })
    );

    setMessage('Bundles applied! Finishing production for each work order is now the sum of its bundles.');
    setBundlingCampaign(null);
  };

  const saveCampaignBundling = async () => {
    if (!bundlingCampaign) return;
    const validBundles = campaignBundles.filter((b) => n(b.pcs) > 0 || n(b.mtr) > 0);
    if (!validBundles.length) {
      setError('Please enter bundling PCS or MTR for at least one bundle.');
      return;
    }

    const totalBundledPcs = validBundles.reduce((sum, b) => sum + n(b.pcs), 0);
    const maxAvailPcs =
      n(bundlingCampaign.max_allowed_pcs) > 0
        ? n(bundlingCampaign.max_allowed_pcs)
        : calc(bundlingCampaign).avg > 0
        ? Math.round(n(bundlingCampaign.balance_to_make_mtr) / calc(bundlingCampaign).avg)
        : n(bundlingCampaign.balance_to_make_pcs);

    if (maxAvailPcs > 0 && totalBundledPcs > maxAvailPcs) {
      setError(
        `Total bundled pieces (${fmt(totalBundledPcs)} PCS) exceeds available finishing WIP (${fmt(maxAvailPcs)} PCS).`
      );
      return;
    }

    setBundlingSaving(true);
    try {
      const payload = validBundles.map((b) => {
        const baseRemarks = b.remarks
          ? `Bundle ${b.bundle_no}: ${b.remarks}`
          : b.bundle_no
          ? `Bundle: ${b.bundle_no}`
          : 'Campaign Bundling';
        const bundleType = b.bundle_type || 'PRIME';
        const bundleRemarks = attachBundleTypeToRemarks(
          attachPcsToRemarks(baseRemarks, n(b.pcs), 0),
          bundleType
        );
        return {
          work_order_id: b.wo_id,
          route_id: bundlingCampaign.route_id,
          stage_code: 'FINISHING',
          input_qty: n(b.mtr),
          output_qty: n(b.mtr),
          rejection_qty: 0,
          htc_ok: 0,
          output_pcs: n(b.pcs) || null,
          heat_lot_no: b.bundle_no || null,
          remarks: bundleRemarks,
        };
      });

      const res = await fetch('/api/production/record', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          entries: payload,
          p_process_date: date,
        }),
      });

      const resData = await res.json();
      if (!res.ok || !resData.success) {
        throw new Error(resData.error || 'Failed to record campaign bundling.');
      }

      setRows((prevRows) =>
        prevRows.map((r) => {
          const bundlesForWo = validBundles.filter((b) => b.wo_id === r.work_order_id);
          if (!bundlesForWo.length) return r;
          const sumPcs = bundlesForWo.reduce((s, b) => s + n(b.pcs), 0);
          const sumMtr = bundlesForWo.reduce((s, b) => s + n(b.mtr), 0);
          const bundleNos = bundlesForWo.map((b) => b.bundle_no).filter(Boolean).join(', ');
          return {
            ...r,
            pcs: String(sumPcs),
            mtr: String(Number(sumMtr.toFixed(3))),
            heat_lot_no: bundleNos || r.heat_lot_no,
            remarks: `Bundled: ${bundlesForWo.length} bundles (${sumPcs} PCS)`,
          };
        })
      );

      setMessage(`Campaign bundling recorded successfully! ${validBundles.length} bundles saved.`);
      setBundlingCampaign(null);
      await Promise.all([reloadQueue(), reloadHistory(), loadFactoryWip()]);
    } catch (e: unknown) {
      console.error('Bundling error:', e);
      setError(e instanceof Error ? e.message : 'Failed to record campaign bundling.');
    } finally {
      setBundlingSaving(false);
    }
  };

  const jumpToRow = (rowKey?: string) => {
    if (!rowKey) return;
    const el = document.getElementById(`row-${rowKey}`);
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'center' });
      el.classList.add('ring-2', 'ring-rose-500', 'bg-rose-50/60');
      setTimeout(() => {
        el.classList.remove('ring-2', 'ring-rose-500', 'bg-rose-50/60');
      }, 3000);
      const input = el.querySelector('input:not([disabled])') as HTMLInputElement | null;
      if (input) {
        input.focus();
        input.select();
      }
    }
  };

  const getEntryAvgLength = (entry: ProductionEntry | null) => {
    if (!entry) return 6.0;
    const isMhStage = entry.stage_code === 'HOT_ROLLING' || entry.stage_code === 'ROLLING' || entry.stage_code === 'HOLLOW_HEAT_TREATMENT';
    const isDraw = entry.stage_code === 'DRAW';
    const isPilger = entry.stage_code === 'PILGER';
    const isHeatTreatment = entry.stage_code === 'HEAT_TREATMENT';
    const rowMatch = rows.find((r) => r.work_order_no === entry.work_order_no || r.work_order_id === entry.work_order_id);
    const planMh =
      (entry.work_order_id ? planMhMap.get(entry.work_order_id) : undefined) ||
      (entry.work_order_no ? planMhMap.get(String(entry.work_order_no).trim()) : undefined) ||
      (rowMatch?.work_order_id ? planMhMap.get(rowMatch.work_order_id) : undefined);

    const mhL1 = Number(entry.mh_l1 || rowMatch?.mh_l1 || planMh?.mh_l1 || 0);
    const mhL2 = Number(entry.mh_l2 || rowMatch?.mh_l2 || planMh?.mh_l2 || 0);
    const computedMhAvg = mhL1 > 0 && mhL2 > 0 ? (mhL1 + mhL2) / 2 : mhL1 || mhL2 || 0;
    const mhLen = Number(entry.mh_avg_length || rowMatch?.mh_avg_length || planMh?.mh_avg_length || computedMhAvg || 0);
    const woLen = Number(
      entry.avg_length ||
        rowMatch?.avg_length ||
        (Number(rowMatch?.total_order_mtr || 0) > 0 && Number(rowMatch?.total_order_pcs || 0) > 0
          ? Number(rowMatch?.total_order_mtr) / Number(rowMatch?.total_order_pcs)
          : 6.0)
    );

    if (isMhStage) {
      return mhLen > 0 ? mhLen : 4.4;
    }

    if (isDraw || isPilger || isHeatTreatment) {
      const mhOd = Number(entry.mh_od || rowMatch?.mh_od || planMh?.mh_od || 0);
      const mhWt = Number(entry.mh_wt || rowMatch?.mh_wt || planMh?.mh_wt || 0);
      const finOd = Number(entry.od || rowMatch?.od || 0);
      const finWt = Number(entry.wl || rowMatch?.wl || 0);
      const elongationFactor = calcElongationFactor(mhOd, mhWt, finOd, finWt);
      const mhBaseLen = mhLen > 0 ? mhLen : 4.4;
      const elongatedAvg = elongationFactor > 1 ? Number((mhBaseLen * elongationFactor).toFixed(3)) : mhBaseLen;
      return elongatedAvg > 0 ? elongatedAvg : (woLen > 0 ? woLen : 6.0);
    }

    return woLen > 0 ? woLen : 6.0;
  };

  // Edit handler execution
  async function handleUpdateEntry(payload: {
    editDate: string;
    editMtr: number;
    editPcs: string;
    editRejectionMtr: number;
    editRejectionPcs: string;
    editHtcMtr: number;
    editHtcPcs: string;
    editHeatLot: string;
    editRemarks: string;
    editL1?: string;
    editL2?: string;
  }) {
    if (!editing) return;
    let finalRemarks = attachPcsToRemarks(
      payload.editRemarks,
      n(payload.editPcs),
      n(payload.editRejectionPcs),
      payload.editL1,
      payload.editL2
    );

    // If original remarks contained commercial bundle type, preserve it
    const bundleType = extractBundleTypeFromRemarks(editing.remarks);
    if (bundleType === 'COMMERCIAL' && !finalRemarks.includes('[BUNDLE_TYPE:')) {
      finalRemarks = attachBundleTypeToRemarks(finalRemarks, 'COMMERCIAL');
    }

    // If original remarks contained cuts JSON, preserve it
    const cutsMatch = (editing.remarks || '').match(/\[CUTS:(\{[\s\S]*?\})\]/i);
    if (cutsMatch && !finalRemarks.includes('[CUTS:')) {
      finalRemarks = `${cutsMatch[0]} ${finalRemarks}`.trim();
    }

    const res = await fetch('/api/production/update', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        id: editing.id,
        process_date: payload.editDate,
        output_qty: payload.editMtr,
        output_pcs: n(payload.editPcs) || null,
        rejection_qty: payload.editRejectionMtr,
        rejection_pcs: n(payload.editRejectionPcs) || null,
        htc_ok: (editing.stage_code === 'HTC' || editing.stage_code === 'ROLLING') ? payload.editHtcMtr : 0,
        heat_lot_no: payload.editHeatLot.trim() || null,
        remarks: finalRemarks.trim() || null,
      }),
    });

    const data = await res.json();
    if (!res.ok || data.error) {
      throw new Error(data.error || 'Failed to update entry.');
    }

    setMessage('Production entry updated successfully.');
    setEditing(null);
    await Promise.all([reloadQueue(), reloadHistory(), loadFactoryWip()]);
  }

  // Delete handler execution
  async function handleDeleteEntry() {
    if (!deleteId) return;
    setDeleteBusy(true);
    setError('');
    setMessage('');

    const targetEntry = entries.find((e) => e.id === deleteId);
    if (targetEntry) {
      const delCheck = canDeleteForStage(targetEntry.stage_code);
      if (!delCheck.allowed && !isAdmin && !isSuperUser) {
        setError(delCheck.reason || 'Permission Denied: Unauthorized to delete this entry.');
        setDeleteBusy(false);
        return;
      }
    }

    try {
      const res = await fetch('/api/production/delete', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: deleteId }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Failed to delete entry.');
      }

      setDeleteId(null);
      setMessage(data.message || 'Production entry deleted successfully.');
      await Promise.all([reloadQueue(), reloadHistory(), loadFactoryWip()]);
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : 'Failed to delete.');
    } finally {
      setDeleteBusy(false);
    }
  }

  const targetDeleteEntry = deleteId ? entries.find((e) => e.id === deleteId) || null : null;
  const targetDeleteCheck = targetDeleteEntry
    ? canDeleteForStage(targetDeleteEntry.stage_code)
    : { allowed: false, reason: 'Entry not found' };

  return (
    <div className="space-y-4">
      {/* Top Toolbar */}
      <ProductionToolbar
        stage={stage}
        setStage={setStage}
        date={date}
        setDate={setDate}
        isAllowed={isAllowed}
        ordersCount={filteredRows.length}
        loading={queueLoading || historyLoading}
        onRefresh={() => void Promise.all([reloadQueue(), reloadHistory(), loadFactoryWip()])}
        allExpanded={rows.length > 0 && rows.every((r) => expandedRows[`${r.work_order_id}|${r.route_id}`])}
        onToggleAllRows={toggleAllRows}
      />

      {/* Messages */}
      {message && (
        <div className="flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50/80 px-4 py-3 text-xs sm:text-sm font-medium text-emerald-800 shadow-2xs animate-in fade-in">
          <CheckCircle2 size={16} className="text-emerald-600 shrink-0" />
          <span>{message}</span>
        </div>
      )}
      {error && (
        <div className="flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50/80 px-4 py-3 text-xs sm:text-sm font-medium text-rose-800 shadow-2xs animate-in fade-in">
          <AlertTriangle size={16} className="mt-0.5 text-rose-600 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {/* Validation Errors Card List */}
      {validationErrors.length > 0 && (
        <div className="rounded-xl border border-rose-300 dark:border-rose-900/60 bg-rose-50/90 dark:bg-rose-950/40 p-4 shadow-sm animate-in fade-in">
          <div className="flex items-center justify-between pb-2 mb-2 border-b border-rose-200 dark:border-rose-900/50">
            <div className="flex items-center gap-2">
              <AlertTriangle size={18} className="text-rose-600 dark:text-rose-400 shrink-0" />
              <h4 className="text-xs sm:text-sm font-bold text-rose-900 dark:text-rose-200">
                Validation Issues ({validationErrors.length}) — Please resolve before saving
              </h4>
            </div>
            <button
              type="button"
              onClick={() => setValidationErrors([])}
              className="text-xs font-semibold text-rose-600 dark:text-rose-400 hover:underline"
            >
              Dismiss
            </button>
          </div>
          <div className="space-y-1.5 max-h-60 overflow-y-auto">
            {validationErrors.map((err, i) => (
              <div
                key={`${err.workOrder}-${i}`}
                className="flex items-center justify-between gap-3 bg-white/80 dark:bg-slate-900/80 rounded-lg p-2 border border-rose-200/60 dark:border-rose-900/40 text-xs text-rose-900 dark:text-rose-200"
              >
                <div className="flex items-center gap-2 min-w-0">
                  <span className="font-mono font-bold px-1.5 py-0.5 rounded bg-rose-100 dark:bg-rose-950 text-rose-950 dark:text-rose-200 border border-rose-300 dark:border-rose-800 shrink-0">
                    {err.workOrder}
                  </span>
                  <span className="truncate">{err.message}</span>
                </div>
                {err.rowKey && (
                  <button
                    type="button"
                    onClick={() => jumpToRow(err.rowKey)}
                    className="shrink-0 inline-flex items-center gap-1 px-2.5 py-1 rounded bg-rose-100 hover:bg-rose-200 dark:bg-rose-900/60 dark:hover:bg-rose-900 text-rose-900 dark:text-rose-100 font-bold text-[11px] transition-colors"
                  >
                    <span>Fix Row</span>
                    <span>→</span>
                  </button>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Work Center WIP Summary Strip */}
      <WipSummaryCards workCenterSummary={workCenterSummary} stage={stage} setStage={setStage} />

      {/* Form Access & Permissions Banner */}
      <FormAccessBanner access={stageFormAccess} className="mb-2" />

      {/* Main Queue Entry Grid */}
      <ProductionQueueTable
        stage={stage}
        rows={rows}
        filteredRows={filteredRows}
        woFilter={woFilter}
        setWoFilter={setWoFilter}
        expandedRows={expandedRows}
        onToggleRowExpansion={toggleRowExpansion}
        onUpdateRow={updateRow}
        onOpenBundling={openCampaignBundling}
        onOpenBandSawCutting={(r) => setBandSawRow(r)}
        onOpenReject={(r) => setRejectRow(r)}
        onOpenCloseRolling={(r) => setCloseRollingRow(r)}
        canCloseRollingPlan={canCloseRollingPlan}
        isAllowed={isAllowed}
        roleTitle={roleTitle || 'Operator'}
        isAuditor={user?.role === 'auditor'}
        saving={saving}
        queueLoading={queueLoading}
        onSave={save}
      />

      {/* Production History Table */}
      <ProductionHistoryTable
        entries={entries}
        rows={rows}
        search={search}
        setSearch={setSearch}
        entryStage={entryStage}
        setEntryStage={setEntryStage}
        entryRoute={entryRoute}
        setEntryRoute={setEntryRoute}
        routes={routes}
        fromDate={fromDate}
        setFromDate={setFromDate}
        toDate={toDate}
        setToDate={setToDate}
        historyLoading={historyLoading}
        canEditForStage={canEditForStage}
        canDeleteForStage={canDeleteForStage}
        onOpenEdit={(entry) => setEditing(entry)}
        onOpenDelete={(id) => setDeleteId(id)}
        isAdmin={isAdmin}
        isSuperUser={isSuperUser}
        workCenter={workCenter}
      />

      {/* Edit Entry Modal */}
      {editing && (
        <EditEntryModal
          editing={editing}
          onClose={() => setEditing(null)}
          onSave={handleUpdateEntry}
          avgLength={getEntryAvgLength(editing)}
        />
      )}

      {/* Delete Confirmation Modal */}
      {deleteId && targetDeleteEntry && (
        <DeleteEntryModal
          targetEntry={targetDeleteEntry}
          onClose={() => setDeleteId(null)}
          onConfirm={handleDeleteEntry}
          delCheck={targetDeleteCheck}
          isAdmin={isAdmin}
          isSuperUser={isSuperUser}
          workCenter={workCenter}
          busy={deleteBusy}
        />
      )}

      {/* Campaign Multi-Work Order Bundling Modal (Rule 2) */}
      {bundlingCampaign && (
        <BundlingCampaignModal
          bundlingCampaign={bundlingCampaign}
          campaignBundles={campaignBundles}
          onClose={() => setBundlingCampaign(null)}
          onAddBundle={addBundleToWo}
          onRemoveBundle={removeBundle}
          onUpdateBundleField={updateBundleField}
          onApplyToGrid={applyBundlesToGrid}
          onSaveBundles={saveCampaignBundling}
          saving={bundlingSaving}
        />
      )}

      {/* Band Saw Multi-Length Cutting Modal */}
      {bandSawRow && (
        <BandSawCuttingModal
          row={bandSawRow}
          isOpen={!!bandSawRow}
          onClose={() => setBandSawRow(null)}
          onSuccess={() => {
            reloadQueue();
            reloadHistory();
            loadFactoryWip();
          }}
          processDate={date}
        />
      )}

      {/* Declare Rejection Modal for Line Scrap/Balance Rejection */}
      {rejectRow && (
        <DeclareRejectionModal
          isOpen={Boolean(rejectRow)}
          onClose={() => setRejectRow(null)}
          onSuccess={async () => {
            const woNo = rejectRow.work_order_no;
            setRejectRow(null);
            setMessage(`Rejection declaration submitted successfully for ${woNo}. WIP balance updated.`);
            await Promise.all([reloadQueue(), reloadHistory(), loadFactoryWip()]);
          }}
          currentUser={user}
          defaultWorkCenter={stage}
          preselectedWorkOrderId={rejectRow.work_order_id}
          initialRejectedPcs={
            n(rejectRow.balance_to_make_pcs) > 0
              ? Math.round(n(rejectRow.balance_to_make_pcs))
              : calc(rejectRow).avg > 0 && n(rejectRow.balance_to_make_mtr) > 0
              ? Math.round(n(rejectRow.balance_to_make_mtr) / calc(rejectRow).avg)
              : ''
          }
          initialRejectedMtr={
            n(rejectRow.balance_to_make_mtr) > 0
              ? Number(n(rejectRow.balance_to_make_mtr).toFixed(2))
              : ''
          }
          initialReasonCategory="SMALL_QTY_NO_REPROCESS"
          initialRemarks={`Remaining balance rejected (${
            n(rejectRow.balance_to_make_pcs) > 0
              ? `${Math.round(n(rejectRow.balance_to_make_pcs))} PCS`
              : `${fmt(rejectRow.balance_to_make_mtr, 'm')}`
          }) - Small quantity no reprocess`}
          lockWorkOrder={true}
          lockWorkCenter={true}
          workOrderDetails={{
            work_order_no: rejectRow.work_order_no,
            customer_name: rejectRow.customer_name,
            grade: rejectRow.specification,
            size_od: Number(rejectRow.od || 0),
            size_wt: Number(rejectRow.wl || 0),
            avg_length: calc(rejectRow).avg,
          }}
        />
      )}

      {/* Close Rolling Plan Modal */}
      {closeRollingRow && (
        <CloseRollingModal
          row={closeRollingRow}
          onClose={() => setCloseRollingRow(null)}
          onSuccess={async () => {
            setCloseRollingRow(null);
            await Promise.all([reloadQueue(), reloadHistory(), loadFactoryWip()]);
          }}
        />
      )}
    </div>
  );
}
