'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { createClient } from '@/lib/supabase/client';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Select } from '@/components/ui/select';
import { toast } from 'sonner';
import { exportJsonToExcel } from '@/lib/excelUtils';
import Link from 'next/link';
import { mtFromMtr, fmt, normalizeSpecification, buildWorkOrderPayload, type WorkOrderFormData } from '@/lib/productionUtils';
import { usePermissions, getFormAccess } from '@/lib/permissions';
import FormAccessBanner from '@/components/common/FormAccessBanner';
import RouteAccessGuard from '@/components/common/RouteAccessGuard';
import { TableRowSkeleton } from '@/components/ui/Skeleton';
import {
  Calendar,
  Layers,
  PlusCircle,
  FileSpreadsheet,
  ArrowRight,
  TrendingUp,
  GitFork,
  MoreVertical,
  CheckCircle2,
  Clock,
  Search,
  Filter,
  Lock,
  Trash2,
  RotateCcw,
  Calculator,
  Pencil,
  X,
  SlidersHorizontal,
  ArrowUpDown,
  ArrowUp,
  ArrowDown,
  RefreshCw,
} from 'lucide-react';
import AdjustCappingModal from '@/components/work-orders/AdjustCappingModal';

type WO = {
  id: string;
  work_order_no: string;
  customer_name: string | null;
  size_od: number | null;
  size_wt: number | null;
  l1?: number | null;
  l2?: number | null;
  grade: string | null;
  specification?: string | null;
  ordered_qty: number;
  uom: string;
  ordered_qty_pcs?: number | null;
  ordered_qty_mtr?: number | null;
  ordered_qty_mt?: number | null;
  balance_qty_pcs?: number | null;
  balance_qty_mtr?: number | null;
  balance_qty_mt?: number | null;
  target_date: string | null;
  status: string;
  created_at?: string | null;
  po_no?: string | null;
  po_date?: string | null;
  purchase_order_no?: string | null;
  purchase_order_date?: string | null;
  material_code?: string | null;
  destination?: string | null;
};

type WipStage = {
  work_order_id?: string;
  work_order_no: string;
  route_code: string;
  stage_code?: string;
  stage_name: string;
  sequence_no: number;
  input_qty: number;
  input_pcs?: number;
  input_mt?: number;
  output_qty: number;
  output_pcs?: number;
  output_mt?: number;
  rejection_qty: number;
  rejection_pcs?: number;
  rejection_mt?: number;
  net_output_qty?: number;
  net_output_pcs?: number;
  net_output_mt?: number;
  htc_ok_qty?: number;
  htc_ok_pcs?: number;
  htc_ok_mt?: number;
  current_wip: number;
  current_wip_pcs?: number;
  available_mt?: number;
};

export default function WorkOrders() {
  const { user } = usePermissions();
  const formAccess = useMemo(() => getFormAccess(user, 'work_order'), [user]);
  const canCreateWO = formAccess.isAllowed;

  const [rows, setRows] = useState<WO[]>([]);
  const [wipMap, setWipMap] = useState<Record<string, WipStage[]>>({});
  const [expandedWip, setExpandedWip] = useState<Record<string, boolean>>({});
  const [loading, setLoading] = useState(true);
  const [q, setQ] = useState('');
  const [status, setStatus] = useState('');
  const [showClosed, setShowClosed] = useState(false);
  const [closedIds, setClosedIds] = useState<Set<string>>(new Set());
  const [closingEligible, setClosingEligible] = useState(false);
  const [showCreate, setShowCreate] = useState(false);
  const [editingWO, setEditingWO] = useState<WO | null>(null);
  const [activeActionMenu, setActiveActionMenu] = useState<string | null>(null);
  const [cappingWo, setCappingWo] = useState<{ id: string; work_order_no: string } | null>(null);

  const [form, setForm] = useState({
    work_order_no: '',
    customer_name: '',
    specification: '',
    grade: '',
    size_od: '',
    size_wt: '',
    l1: '6.0',
    l2: '6.5',
    ordered_qty_pcs: '',
    ordered_qty_mtr: '',
    ordered_qty_mt: '',
    balance_qty_pcs: '',
    balance_qty_mtr: '',
    balance_qty_mt: '',
    target_date: '',
    status: 'Pending Plan',
    po_no: '',
    material_code: '',
    destination: '',
  });

  type SortField =
    | 'work_order_no'
    | 'customer_name'
    | 'specification'
    | 'size_od'
    | 'size_wt'
    | 'l1'
    | 'ordered_qty_pcs'
    | 'ordered_qty_mtr'
    | 'ordered_qty_mt'
    | 'balance_qty_mtr'
    | 'target_date'
    | 'status'
    | 'created_at';

  const [sortField, setSortField] = useState<SortField>('work_order_no');
  const [sortAsc, setSortAsc] = useState<boolean>(false);

  const toggleSort = (field: SortField) => {
    if (sortField === field) {
      setSortAsc((prev) => !prev);
    } else {
      setSortField(field);
      setSortAsc(field === 'work_order_no' || field === 'customer_name' || field === 'specification');
    }
  };

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const s = createClient();
      const { data: closedLogData } = await s
        .from('audit_log')
        .select('record_id')
        .eq('entity', 'work_orders_archive')
        .eq('action', 'CLOSED');
      const archivedIds = new Set<string>((closedLogData || []).map((c: any) => c.record_id).filter(Boolean));
      setClosedIds(archivedIds);

      // Fetch work orders (exclude archived/closed orders by default to save egress unless explicitly requested)
      let woQuery = s.from('work_orders').select('*').order('created_at', { ascending: false }).limit(5000);
      if (!showClosed && archivedIds.size > 0 && archivedIds.size <= 150) {
        woQuery = woQuery.not('id', 'in', `(${Array.from(archivedIds).join(',')})`);
      }
      const [{ data, error }, queueRes] = await Promise.all([
        woQuery,
        fetch('/api/production/queue?all_stages=true').then((r) => (r.ok ? r.json() : null)).catch(() => null),
      ]);

      if (error) throw new Error(error.message);
      const rawRows = (data ?? []) as WO[];
      setRows(!showClosed && archivedIds.size > 0 ? rawRows.filter((r) => !archivedIds.has(r.id)) : rawRows);

      let activeWip: WipStage[] = [];
      if (queueRes?.success && Array.isArray(queueRes.data)) {
        activeWip = queueRes.data.map((r: any) => ({
          work_order_id: r.work_order_id || r.id,
          work_order_no: r.work_order_no,
          stage_code: (r.stage_code || '').toUpperCase(),
          stage_name: r.stage_name || r.stage_code,
          sequence_no: Number(r.sequence_no || 0),
          route_code: r.route_code || 'CDS',
          route_name: r.route_name || 'Standard CDS',
          current_wip: Number(r.ready_mtr ?? r.current_wip ?? 0),
          current_wip_pcs: Math.round(Number(r.ready_pcs ?? r.current_wip_pcs ?? 0)),
        }));
      } else {
        const { data: wipData } = await s
          .from('vw_route_stage_wip')
          .select('work_order_id,work_order_no,stage_code,stage_name,sequence_no,route_code,route_name,current_wip,current_wip_pcs')
          .gt('current_wip', 0)
          .limit(5000);
        activeWip = (wipData ?? []) as WipStage[];
      }
      if (activeWip.length > 0) {
        const map: Record<string, WipStage[]> = {};
        activeWip.forEach((item) => {
          if (item.work_order_no) {
            if (!map[item.work_order_no]) map[item.work_order_no] = [];
            map[item.work_order_no].push(item);
          }
          if (item.work_order_id && item.work_order_id !== item.work_order_no) {
            if (!map[item.work_order_id]) map[item.work_order_id] = [];
            map[item.work_order_id].push(item);
          }
        });
        setWipMap(map);
      } else {
        setWipMap({});
      }
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Failed to load work orders.');
      setRows([]);
      setWipMap({});
    }
    setLoading(false);
  }, [showClosed]);

  const handleCloseEligibleOrders = async () => {
    try {
      setClosingEligible(true);
      const previewRes = await fetch('/api/work-orders/close');
      const preview = await previewRes.json();
      if (!previewRes.ok) {
        toast.error(preview.error || 'Failed to check eligible orders.');
        return;
      }
      if (preview.eligibleCount === 0) {
        toast.info(
          preview.blockedCount > 0
            ? `No Completed orders can be closed right now (${preview.blockedCount} still have active WIP, Rolling Plan balance, or VDI Salvage).`
            : 'No eligible zero-WIP Completed orders found.'
        );
        return;
      }
      const ok = window.confirm(
        `Close ${preview.eligibleCount} Completed work order(s) with ZERO active WIP, ZERO VDI Salvage, and ZERO open Rolling Plan WIP?\n` +
        (preview.blockedCount > 0
          ? `\n(${preview.blockedCount} Completed order(s) will remain open because active WIP, QC/Salvage, or Rolling Plan balance still exists.)`
          : '') +
        '\n\nClosed orders are hidden from default queries to save database egress (you can view them anytime via "Show Closed").'
      );
      if (!ok) return;

      const closeRes = await fetch('/api/work-orders/close', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ closeAllEligible: true }),
      });
      const closeJson = await closeRes.json();
      if (!closeRes.ok) {
        toast.error(closeJson.error || 'Failed to close work orders.');
        return;
      }
      toast.success(`Closed ${closeJson.closedCount} zero-WIP work order(s).`);
      void load();
    } catch (err: any) {
      toast.error(err?.message || 'Failed to close eligible orders.');
    } finally {
      setClosingEligible(false);
    }
  };

  useEffect(() => {
    void load();
  }, [load]);

  const filtered = useMemo(() => {
    const list = rows.filter((r: WO) => {
      // 1. Status Filter
      if (status && status !== 'ALL') {
        const s = (r.status || '').trim().toLowerCase();
        if (status === 'ACTIVE') {
          if (s === 'completed' || s === 'diverted') return false;
        } else if (s !== status.trim().toLowerCase()) {
          return false;
        }
      }

      // 2. Search query (multi-term matching)
      if (q.trim()) {
        const queryTerms = q.trim().toLowerCase().split(/\s+/);
        const searchableText = [
          r.work_order_no,
          r.customer_name,
          r.grade,
          r.specification,
          r.po_no,
          r.purchase_order_no,
          r.material_code,
          r.destination,
          r.size_od != null ? String(r.size_od) : '',
          r.size_wt != null ? String(r.size_wt) : '',
          r.l1 != null ? String(r.l1) : '',
          r.l2 != null ? String(r.l2) : '',
          r.status,
        ]
          .filter(Boolean)
          .join(' ')
          .toLowerCase();

        const matchesAll = queryTerms.every((term) => searchableText.includes(term));
        if (!matchesAll) return false;
      }

      return true;
    });

    // 3. Sorting
    list.sort((a, b) => {
      let valA: any = (a as Record<string, any>)[sortField];
      let valB: any = (b as Record<string, any>)[sortField];

      if (sortField === 'work_order_no') {
        const numA = Number(a.work_order_no);
        const numB = Number(b.work_order_no);
        if (!isNaN(numA) && !isNaN(numB)) {
          return sortAsc ? numA - numB : numB - numA;
        }
        return sortAsc
          ? String(a.work_order_no || '').localeCompare(String(b.work_order_no || ''), undefined, { numeric: true })
          : String(b.work_order_no || '').localeCompare(String(a.work_order_no || ''), undefined, { numeric: true });
      }

      if (sortField === 'ordered_qty_mtr') {
        const avgA = a.l1 && a.l2 ? (a.l1 + a.l2) / 2 : a.l1 || a.l2 || 6.0;
        const avgB = b.l1 && b.l2 ? (b.l1 + b.l2) / 2 : b.l1 || b.l2 || 6.0;
        valA = a.ordered_qty_mtr != null && a.ordered_qty_mtr > 0 ? a.ordered_qty_mtr : (a.uom === 'Mtrs' ? a.ordered_qty : (avgA > 0 ? a.ordered_qty * avgA : 0));
        valB = b.ordered_qty_mtr != null && b.ordered_qty_mtr > 0 ? b.ordered_qty_mtr : (b.uom === 'Mtrs' ? b.ordered_qty : (avgB > 0 ? b.ordered_qty * avgB : 0));
      }

      if (sortField === 'balance_qty_mtr') {
        const avgA = a.l1 && a.l2 ? (a.l1 + a.l2) / 2 : a.l1 || a.l2 || 6.0;
        const avgB = b.l1 && b.l2 ? (b.l1 + b.l2) / 2 : b.l1 || b.l2 || 6.0;
        const ordMtrA = a.ordered_qty_mtr != null && a.ordered_qty_mtr > 0 ? a.ordered_qty_mtr : (a.uom === 'Mtrs' ? a.ordered_qty : (avgA > 0 ? a.ordered_qty * avgA : 0));
        const ordMtrB = b.ordered_qty_mtr != null && b.ordered_qty_mtr > 0 ? b.ordered_qty_mtr : (b.uom === 'Mtrs' ? b.ordered_qty : (avgB > 0 ? b.ordered_qty * avgB : 0));
        valA = a.balance_qty_mtr != null ? a.balance_qty_mtr : (a.status === 'Completed' ? 0 : ordMtrA);
        valB = b.balance_qty_mtr != null ? b.balance_qty_mtr : (b.status === 'Completed' ? 0 : ordMtrB);
      }

      if (valA == null && valB == null) return 0;
      if (valA == null) return 1;
      if (valB == null) return -1;

      if (typeof valA === 'number' && typeof valB === 'number') {
        return sortAsc ? valA - valB : valB - valA;
      }

      const strA = String(valA).toLowerCase();
      const strB = String(valB).toLowerCase();
      return sortAsc ? strA.localeCompare(strB) : strB.localeCompare(strA);
    });

    return list;
  }, [rows, status, q, sortField, sortAsc]);

  const subtotals = useMemo(() => {
    let totalPcs = 0, totalMtr = 0, totalMt = 0, totalBalMtr = 0;
    for (const w of filtered) {
      const avg = w.l1 && w.l2 ? (w.l1 + w.l2) / 2 : w.l1 || w.l2 || 6.0;
      const od = w.size_od || 0;
      const wt = w.size_wt || 0;
      const orderMtr = w.ordered_qty_mtr != null && w.ordered_qty_mtr > 0
        ? w.ordered_qty_mtr
        : (w.uom === 'Mtrs' ? w.ordered_qty : (avg > 0 ? Number((w.ordered_qty * avg).toFixed(1)) : 0));
      const orderPcs = Math.round(Number(w.ordered_qty_pcs != null && w.ordered_qty_pcs > 0
        ? w.ordered_qty_pcs
        : (w.uom === 'Pcs' ? w.ordered_qty : (avg > 0 && orderMtr > 0 ? Math.round(orderMtr / avg) : 0))));
      const orderMt = w.ordered_qty_mt != null && w.ordered_qty_mt > 0
        ? w.ordered_qty_mt
        : (orderMtr > 0 && od > 0 && wt > 0 ? Number(mtFromMtr(orderMtr, od, wt).toFixed(3)) : 0);
      const balMtr = w.balance_qty_mtr != null
        ? w.balance_qty_mtr
        : (w.status === 'Completed' ? 0 : orderMtr);
      totalPcs  += orderPcs;
      totalMtr  += orderMtr;
      totalMt   += orderMt;
      totalBalMtr += balMtr;
    }
    return { totalPcs, totalMtr: Number(totalMtr.toFixed(2)), totalMt: Number(totalMt.toFixed(3)), totalBalMtr: Number(totalBalMtr.toFixed(2)) };
  }, [filtered]);

  // Auto-calculation helper: dynamically calculate PCS and MT when MTR, OD, WT, L1, L2 change
  const handleMtrChange = (mtrVal: string) => {
    const mtr = parseFloat(mtrVal) || 0;
    const od = parseFloat(form.size_od) || 0;
    const wt = parseFloat(form.size_wt) || 0;
    const l1 = parseFloat(form.l1) || 6.0;
    const l2 = parseFloat(form.l2) || 6.5;
    const avg = (l1 + l2) / 2 || 6.0;

    const calcPcs = mtr > 0 && avg > 0 ? Math.round(mtr / avg) : 0;
    const calcMt = mtr > 0 && od > 0 && wt > 0 ? Number(mtFromMtr(mtr, od, wt).toFixed(3)) : 0;

    setForm((prev) => ({
      ...prev,
      ordered_qty_mtr: mtrVal,
      ordered_qty_pcs: calcPcs > 0 ? String(calcPcs) : prev.ordered_qty_pcs,
      ordered_qty_mt: calcMt > 0 ? String(calcMt) : prev.ordered_qty_mt,
      balance_qty_mtr: prev.balance_qty_mtr === '' || prev.balance_qty_mtr === prev.ordered_qty_mtr ? mtrVal : prev.balance_qty_mtr,
      balance_qty_pcs: prev.balance_qty_pcs === '' || prev.balance_qty_pcs === prev.ordered_qty_pcs ? (calcPcs > 0 ? String(calcPcs) : '') : prev.balance_qty_pcs,
      balance_qty_mt: prev.balance_qty_mt === '' || prev.balance_qty_mt === prev.ordered_qty_mt ? (calcMt > 0 ? String(calcMt) : '') : prev.balance_qty_mt,
    }));
  };

  const handlePcsChange = (pcsVal: string) => {
    const pcs = parseFloat(pcsVal) || 0;
    const od = parseFloat(form.size_od) || 0;
    const wt = parseFloat(form.size_wt) || 0;
    const l1 = parseFloat(form.l1) || 6.0;
    const l2 = parseFloat(form.l2) || 6.5;
    const avg = (l1 + l2) / 2 || 6.0;

    const calcMtr = pcs > 0 && avg > 0 ? Number((pcs * avg).toFixed(2)) : 0;
    const calcMt = calcMtr > 0 && od > 0 && wt > 0 ? Number(mtFromMtr(calcMtr, od, wt).toFixed(3)) : 0;

    setForm((prev) => ({
      ...prev,
      ordered_qty_pcs: pcsVal,
      ordered_qty_mtr: calcMtr > 0 ? String(calcMtr) : prev.ordered_qty_mtr,
      ordered_qty_mt: calcMt > 0 ? String(calcMt) : prev.ordered_qty_mt,
      balance_qty_pcs: prev.balance_qty_pcs === '' || prev.balance_qty_pcs === prev.ordered_qty_pcs ? pcsVal : prev.balance_qty_pcs,
      balance_qty_mtr: prev.balance_qty_mtr === '' || prev.balance_qty_mtr === prev.ordered_qty_mtr ? (calcMtr > 0 ? String(calcMtr) : '') : prev.balance_qty_mtr,
      balance_qty_mt: prev.balance_qty_mt === '' || prev.balance_qty_mt === prev.ordered_qty_mt ? (calcMt > 0 ? String(calcMt) : '') : prev.balance_qty_mt,
    }));
  };

  const recalculateQuantities = () => {
    const od = parseFloat(form.size_od) || 0;
    const wt = parseFloat(form.size_wt) || 0;
    const l1 = parseFloat(form.l1) || 6.0;
    const l2 = parseFloat(form.l2) || 6.5;
    const avg = (l1 + l2) / 2 || 6.0;

    let mtr = parseFloat(form.ordered_qty_mtr) || 0;
    let pcs = parseFloat(form.ordered_qty_pcs) || 0;

    if (mtr > 0 && (!pcs || pcs === 0)) {
      pcs = avg > 0 ? Math.round(mtr / avg) : 0;
    } else if (pcs > 0 && (!mtr || mtr === 0)) {
      mtr = Number((pcs * avg).toFixed(2));
    }

    const mt = mtr > 0 && od > 0 && wt > 0 ? Number(mtFromMtr(mtr, od, wt).toFixed(3)) : parseFloat(form.ordered_qty_mt) || 0;

    setForm((prev) => ({
      ...prev,
      ordered_qty_mtr: mtr > 0 ? String(mtr) : prev.ordered_qty_mtr,
      ordered_qty_pcs: pcs > 0 ? String(pcs) : prev.ordered_qty_pcs,
      ordered_qty_mt: mt > 0 ? String(mt) : prev.ordered_qty_mt,
      balance_qty_mtr: prev.balance_qty_mtr || (mtr > 0 ? String(mtr) : ''),
      balance_qty_pcs: prev.balance_qty_pcs || (pcs > 0 ? String(pcs) : ''),
      balance_qty_mt: prev.balance_qty_mt || (mt > 0 ? String(mt) : ''),
    }));
    toast.success('PCS and MT units recalculated from dimensions & length');
  };

  const resetForm = () => {
    setForm({
      work_order_no: '',
      customer_name: '',
      specification: '',
      grade: '',
      size_od: '',
      size_wt: '',
      l1: '6.0',
      l2: '6.5',
      ordered_qty_pcs: '',
      ordered_qty_mtr: '',
      ordered_qty_mt: '',
      balance_qty_pcs: '',
      balance_qty_mtr: '',
      balance_qty_mt: '',
      target_date: '',
      status: 'Pending Plan',
      po_no: '',
      material_code: '',
      destination: '',
    });
    setEditingWO(null);
  };

  const handleStartEdit = (wo: WO) => {
    setEditingWO(wo);
    setForm({
      work_order_no: wo.work_order_no || '',
      customer_name: wo.customer_name || '',
      specification: wo.specification || wo.grade || '',
      grade: wo.grade || wo.specification || '',
      size_od: wo.size_od != null ? String(wo.size_od) : '',
      size_wt: wo.size_wt != null ? String(wo.size_wt) : '',
      l1: wo.l1 != null ? String(wo.l1) : '6.0',
      l2: wo.l2 != null ? String(wo.l2) : '6.5',
      ordered_qty_pcs: wo.ordered_qty_pcs != null ? String(wo.ordered_qty_pcs) : '',
      ordered_qty_mtr: wo.ordered_qty_mtr != null ? String(wo.ordered_qty_mtr) : '',
      ordered_qty_mt: wo.ordered_qty_mt != null ? String(wo.ordered_qty_mt) : '',
      balance_qty_pcs: wo.balance_qty_pcs != null ? String(wo.balance_qty_pcs) : '',
      balance_qty_mtr: wo.balance_qty_mtr != null ? String(wo.balance_qty_mtr) : '',
      balance_qty_mt: wo.balance_qty_mt != null ? String(wo.balance_qty_mt) : '',
      target_date: wo.target_date || '',
      status: wo.status || 'Pending Plan',
      po_no: wo.po_no || wo.purchase_order_no || '',
      material_code: wo.material_code || '',
      destination: wo.destination || '',
    });
    setShowCreate(true);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const saveWO = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canCreateWO) {
      toast.error('Permission denied: Only Admin or authorized users can create or edit work orders');
      return;
    }

    const payload = buildWorkOrderPayload(form);

    try {
      const s = createClient();
      if (editingWO) {
        const { error } = await s
          .from('work_orders')
          .update(payload)
          .eq('id', editingWO.id);
        if (error) throw new Error(error.message);
        toast.success(`Work Order ${editingWO.work_order_no} updated successfully`);
      } else {
        const { error } = await s
          .from('work_orders')
          .insert({ ...payload, created_at: new Date().toISOString() });
        if (error) throw new Error(error.message);
        toast.success('Work Order created successfully');
      }
    } catch (error) {
      toast.error(error instanceof Error ? error.message : `Failed to ${editingWO ? 'update' : 'create'} work order.`);
      return;
    }

    resetForm();
    setShowCreate(false);
    load();
  };

  const exportExcel = async () => {
    const data = filtered.map((w: WO) => {
      const avg = w.l1 && w.l2 ? (w.l1 + w.l2) / 2 : w.l1 || w.l2 || 6.0;
      const od = w.size_od || 0;
      const wt = w.size_wt || 0;
      const orderMtr = w.ordered_qty_mtr != null && w.ordered_qty_mtr > 0 ? w.ordered_qty_mtr : (w.uom === 'Mtrs' ? w.ordered_qty : (avg > 0 ? Number((w.ordered_qty * avg).toFixed(2)) : 0));
      const orderPcs = w.ordered_qty_pcs != null && w.ordered_qty_pcs > 0 ? w.ordered_qty_pcs : (w.uom === 'Pcs' ? w.ordered_qty : (avg > 0 && orderMtr > 0 ? Math.round(orderMtr / avg) : 0));
      const orderMt = w.ordered_qty_mt != null && w.ordered_qty_mt > 0 ? w.ordered_qty_mt : (orderMtr > 0 && od > 0 && wt > 0 ? Number(mtFromMtr(orderMtr, od, wt).toFixed(3)) : 0);
      const balMtr = w.balance_qty_mtr != null ? w.balance_qty_mtr : (w.status === 'Completed' ? 0 : orderMtr);
      const balPcs = w.balance_qty_pcs != null ? w.balance_qty_pcs : (w.status === 'Completed' ? 0 : (avg > 0 && balMtr > 0 ? Math.round(balMtr / avg) : 0));
      const balMt = w.balance_qty_mt != null ? w.balance_qty_mt : (w.status === 'Completed' ? 0 : (balMtr > 0 && od > 0 && wt > 0 ? Number(mtFromMtr(balMtr, od, wt).toFixed(3)) : 0));

      return {
        'W.no': w.work_order_no,
        'Customer': w.customer_name || '',
        'SPECIFICATION': w.specification || w.grade || '',
        'OD': w.size_od ?? '',
        'WL': w.size_wt ?? '',
        'L1': w.l1 != null ? w.l1 : '',
        'L2': w.l2 != null ? w.l2 : '',
        'Order Pcs': orderPcs,
        'Order Metre': orderMtr,
        'Order MT': orderMt,
        'Balance Qty (Pcs) FOR BUNDLING': balPcs,
        'Balance Qty (Mtr) FOR BUNDLING': balMtr,
        'Balance Qty (MT) FOR BUNDLING': balMt,
        'Bal to Make Mtr.': balMtr,
        'Target Date': w.target_date || '',
        'Current Status': w.status,
      };
    });

    await exportJsonToExcel(data, 'Work Orders', 'work-orders.xlsx');
  };

  const handleDeleteWO = async (wo: WO) => {
    if (!canCreateWO) {
      toast.error('Permission denied: Only Admin or Super User can delete work orders');
      return;
    }
    if (!confirm(`Are you sure you want to delete work order ${wo.work_order_no}?`)) return;

    try {
      const s = createClient();
      const { error } = await s.from('work_orders').delete().eq('id', wo.id);
      if (error) throw new Error(error.message);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Failed to delete work order.');
      return;
    }
    toast.success(`Work Order ${wo.work_order_no} deleted`);
    load();
  };

  const handleClearAll = async () => {
    if (!canCreateWO) {
      toast.error('Permission denied: Only Admin or Super User can clear work orders');
      return;
    }
    if (!confirm('Are you sure you want to remove ALL sample/imported work orders and start fresh with an empty directory?')) return;

    try {
      const s = createClient();
      for (const r of rows) {
        const { error } = await s.from('work_orders').delete().eq('id', r.id);
        if (error) throw new Error(error.message);
      }
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Failed to clear work orders.');
      return;
    }
    toast.success('All work orders cleared. You can now import your real Excel file.');
    load();
  };

  const getSLA = (targetDate?: string | null) => {
    if (!targetDate) return { label: 'No Target', cls: 'bg-slate-100 text-slate-600' };
    const now = new Date();
    now.setHours(0, 0, 0, 0);
    const target = new Date(targetDate);
    const diff = Math.ceil((target.getTime() - now.getTime()) / (1000 * 60 * 60 * 24));
    if (diff < 0) return { label: `Overdue ${Math.abs(diff)}d`, cls: 'bg-red-50 text-red-700 border-red-200' };
    if (diff <= 7) return { label: `Due in ${diff}d`, cls: 'bg-amber-50 text-amber-800 border-amber-200' };
    return { label: `Target: ${targetDate}`, cls: 'bg-slate-50 text-slate-600 border-slate-200' };
  };

  const getStatusBadge = (st: string) => {
    switch (st) {
      case 'Pending Plan':
        return 'bg-amber-50 text-amber-800 border-amber-200';
      case 'Scheduled':
        return 'bg-blue-50 text-blue-800 border-blue-200';
      case 'In Progress':
        return 'bg-indigo-50 text-indigo-800 border-indigo-200';
      case 'Completed':
        return 'bg-emerald-50 text-emerald-800 border-emerald-200';
      case 'Diverted':
        return 'bg-purple-50 text-purple-800 border-purple-200';
      default:
        return 'bg-slate-100 text-slate-700 border-slate-200';
    }
  };

  return (
    <RouteAccessGuard allowedGroups={['admin', 'super_user', 'user']} formTitle="Work Orders Directory">
      <div className="space-y-5">
      {/* Top Header */}
      <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-slate-900">Work Orders Directory</h1>
          <p className="text-xs text-slate-500 mt-0.5">
            Directory fields and columns matched with Excel Import schedule (W.no, Specs, Dimensions, Pcs, Mtr, MT, Bal to Make)
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {canCreateWO && (
            <button
              type="button"
              onClick={() => void handleCloseEligibleOrders()}
              disabled={closingEligible}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200/90 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 shadow-2xs hover:bg-slate-50 transition cursor-pointer disabled:opacity-50"
              title="Close Completed work orders that have 0 active WIP, 0 Rolling Plan WIP, and 0 VDI Salvage"
            >
              <Lock className="h-3.5 w-3.5 text-slate-500" /> {closingEligible ? 'Checking WIP...' : 'Close Zero-WIP Completed'}
            </button>
          )}
          <Link
            href="/excel-import"
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200/90 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 shadow-2xs hover:bg-slate-50 transition cursor-pointer"
          >
            <FileSpreadsheet className="h-4 w-4 text-emerald-600" /> Import Excel
          </Link>
          <button
            type="button"
            onClick={() => {
              if (showCreate) {
                resetForm();
                setShowCreate(false);
              } else {
                resetForm();
                setShowCreate(true);
              }
            }}
            className="inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-blue-600 to-indigo-600 px-3.5 py-1.5 text-xs font-semibold text-white shadow-xs hover:from-blue-700 hover:to-indigo-700 transition cursor-pointer"
          >
            <PlusCircle className="h-4 w-4" /> {showCreate ? (editingWO ? 'Close Edit Form' : 'Close Form') : canCreateWO ? 'Create Work Order' : 'Create WO Form (View-Only)'}
          </button>
        </div>
      </div>

      {/* Form Access Banner */}
      <FormAccessBanner access={formAccess} />

      {/* Collapsible Create / Edit Work Order Form */}
      {showCreate && (
        <form onSubmit={saveWO} className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs space-y-5">
          <div className="flex items-center justify-between border-b border-slate-100 pb-3">
            <div className="flex items-center gap-2">
              <div>
                <h2 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                  {editingWO ? (
                    <>
                      <Pencil className="h-4 w-4 text-blue-600" />
                      Edit Work Order: <span className="font-mono text-blue-700">{editingWO.work_order_no}</span>
                    </>
                  ) : (
                    'New Work Order (Manual Form Entry)'
                  )}
                </h2>
                <p className="text-xs text-slate-500">
                  {editingWO ? 'Update work order geometry, quantities, delivery SLA, or metadata' : 'Fields and calculated units match Excel Import format'}
                </p>
              </div>
              {!canCreateWO && (
                <span className="inline-flex items-center gap-1 text-xs font-bold text-amber-800 bg-amber-100 border border-amber-300 rounded px-2.5 py-1">
                  <Lock size={10} /> View-Only Access
                </span>
              )}
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={recalculateQuantities}
                className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-100 cursor-pointer"
                title="Recalculate PCS and MT using OD, WT, and Length"
              >
                <Calculator className="h-3.5 w-3.5 text-blue-600" /> Recalculate Units
              </button>
              <button
                type="button"
                onClick={() => {
                  resetForm();
                  setShowCreate(false);
                }}
                className="text-sm font-medium text-slate-500 hover:text-slate-900 cursor-pointer"
              >
                Cancel
              </button>
            </div>
          </div>

          {/* Section 1: Order Identification & Customer */}
          <div>
            <div className="text-xs font-bold uppercase tracking-wider text-slate-400 mb-2">Order & Customer</div>
            <div className="grid gap-3 sm:grid-cols-2 md:grid-cols-4 text-sm">
              <div>
                <label className="font-semibold text-slate-700">Work Order No. (W.no) *</label>
                <Input
                  className="mt-1"
                  placeholder="e.g. WO-2026-101"
                  disabled={!canCreateWO}
                  value={form.work_order_no}
                  onChange={(e: React.ChangeEvent<HTMLInputElement>) => setForm({ ...form, work_order_no: e.target.value })}
                  required
                />
              </div>
              <div>
                <label className="font-semibold text-slate-700">Customer Name</label>
                <Input
                  className="mt-1"
                  placeholder="e.g. Bharat Heavy Electricals"
                  disabled={!canCreateWO}
                  value={form.customer_name}
                  onChange={(e: React.ChangeEvent<HTMLInputElement>) => setForm({ ...form, customer_name: e.target.value })}
                />
              </div>
              <div>
                <label className="font-semibold text-slate-700">Specification / Grade</label>
                <Input
                  className="mt-1"
                  placeholder="e.g. ASTM A335 P11 / Alloy Steel"
                  disabled={!canCreateWO}
                  value={form.specification}
                  onChange={(e: React.ChangeEvent<HTMLInputElement>) => setForm({ ...form, specification: e.target.value, grade: e.target.value })}
                />
              </div>
              <div>
                <label className="font-semibold text-slate-700">Status</label>
                <Select
                  className="mt-1"
                  disabled={!canCreateWO}
                  value={form.status}
                  onChange={(e: React.ChangeEvent<HTMLSelectElement>) => setForm({ ...form, status: e.target.value })}
                >
                  <option value="Pending Plan">Pending Plan</option>
                  <option value="Scheduled">Scheduled</option>
                  <option value="In Progress">In Progress</option>
                  <option value="Completed">Completed</option>
                  <option value="Diverted">Diverted</option>
                </Select>
              </div>
            </div>
            {/* Extended Metadata Sub-row: PO, Material Code, Destination */}
            <div className="grid gap-3 sm:grid-cols-3 text-sm mt-3 pt-3 border-t border-slate-100">
              <div>
                <label className="font-semibold text-slate-700">Purchase Order (PO No.)</label>
                <Input
                  className="mt-1 font-mono"
                  placeholder="e.g. PO-89021"
                  disabled={!canCreateWO}
                  value={form.po_no}
                  onChange={(e: React.ChangeEvent<HTMLInputElement>) => setForm({ ...form, po_no: e.target.value })}
                />
              </div>
              <div>
                <label className="font-semibold text-slate-700">Material Code</label>
                <Input
                  className="mt-1 font-mono"
                  placeholder="e.g. MAT-PIPE-73"
                  disabled={!canCreateWO}
                  value={form.material_code}
                  onChange={(e: React.ChangeEvent<HTMLInputElement>) => setForm({ ...form, material_code: e.target.value })}
                />
              </div>
              <div>
                <label className="font-semibold text-slate-700">Destination Yard / Plant</label>
                <Input
                  className="mt-1"
                  placeholder="e.g. Dispatch Yard A"
                  disabled={!canCreateWO}
                  value={form.destination}
                  onChange={(e: React.ChangeEvent<HTMLInputElement>) => setForm({ ...form, destination: e.target.value })}
                />
              </div>
            </div>
          </div>

          {/* Section 2: Pipe Dimensions & Cut Length Range */}
          <div>
            <div className="text-xs font-bold uppercase tracking-wider text-slate-400 mb-2">Pipe Geometry & Length</div>
            <div className="grid gap-3 sm:grid-cols-2 md:grid-cols-4 text-sm">
              <div>
                <label className="font-semibold text-slate-700">Finished OD (mm) *</label>
                <Input
                  type="number"
                  step="0.001"
                  className="mt-1 font-mono"
                  placeholder="e.g. 73.0"
                  disabled={!canCreateWO}
                  value={form.size_od}
                  onChange={(e: React.ChangeEvent<HTMLInputElement>) => setForm({ ...form, size_od: e.target.value })}
                  required
                />
              </div>
              <div>
                <label className="font-semibold text-slate-700">Finished WT / WL (mm) *</label>
                <Input
                  type="number"
                  step="0.001"
                  className="mt-1 font-mono"
                  placeholder="e.g. 5.16"
                  disabled={!canCreateWO}
                  value={form.size_wt}
                  onChange={(e: React.ChangeEvent<HTMLInputElement>) => setForm({ ...form, size_wt: e.target.value })}
                  required
                />
              </div>
              <div>
                <label className="font-semibold text-slate-700">Min Length L1 (m)</label>
                <Input
                  type="number"
                  step="0.1"
                  className="mt-1 font-mono"
                  placeholder="6.0"
                  disabled={!canCreateWO}
                  value={form.l1}
                  onChange={(e: React.ChangeEvent<HTMLInputElement>) => setForm({ ...form, l1: e.target.value })}
                />
              </div>
              <div>
                <label className="font-semibold text-slate-700">Max Length L2 (m)</label>
                <Input
                  type="number"
                  step="0.1"
                  className="mt-1 font-mono"
                  placeholder="6.5"
                  disabled={!canCreateWO}
                  value={form.l2}
                  onChange={(e: React.ChangeEvent<HTMLInputElement>) => setForm({ ...form, l2: e.target.value })}
                />
              </div>
            </div>
          </div>

          {/* Section 3: Ordered Quantities (PCS, MTR, MT) */}
          <div className="rounded-lg bg-slate-50/70 border border-slate-200/80 p-3.5 space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold uppercase tracking-wider text-slate-700">
                Ordered Quantities (Excel Format: Order Pcs · Order Metre · Order MT)
              </span>
              <span className="text-xs text-slate-500">
                Typing Metres auto-calculates Pieces & MT using pipe formula
              </span>
            </div>
            <div className="grid gap-3 sm:grid-cols-3 text-sm">
              <div>
                <label className="font-semibold text-slate-700">Order Metres (MTR) *</label>
                <Input
                  type="number"
                  step="0.001"
                  min="0.001"
                  className="mt-1 font-mono font-bold"
                  placeholder="e.g. 1200"
                  disabled={!canCreateWO}
                  value={form.ordered_qty_mtr}
                  onChange={(e: React.ChangeEvent<HTMLInputElement>) => handleMtrChange(e.target.value)}
                  required
                />
              </div>
              <div>
                <label className="font-semibold text-slate-700">Order Pieces (PCS)</label>
                <Input
                  type="number"
                  step="1"
                  min="0"
                  className="mt-1 font-mono"
                  placeholder="e.g. 192"
                  disabled={!canCreateWO}
                  value={form.ordered_qty_pcs}
                  onChange={(e: React.ChangeEvent<HTMLInputElement>) => handlePcsChange(e.target.value)}
                />
              </div>
              <div>
                <label className="font-semibold text-slate-700">Order Weight (MT)</label>
                <Input
                  type="number"
                  step="0.001"
                  min="0"
                  className="mt-1 font-mono"
                  placeholder="Auto-computed MT"
                  disabled={!canCreateWO}
                  value={form.ordered_qty_mt}
                  onChange={(e: React.ChangeEvent<HTMLInputElement>) => setForm({ ...form, ordered_qty_mt: e.target.value })}
                />
              </div>
            </div>
          </div>

          {/* Section 4: Balance Quantities (For Bundling / Balance to Make) */}
          <div className="rounded-lg bg-slate-50/70 border border-slate-200/80 p-3.5 space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold uppercase tracking-wider text-slate-700">
                Balance Quantities (Excel: Bal to Make Mtr. · Balance Pcs · Balance MT)
              </span>
              <span className="text-xs text-slate-500">Initializes to order quantities</span>
            </div>
            <div className="grid gap-3 sm:grid-cols-3 text-sm">
              <div>
                <label className="font-semibold text-slate-700">Bal to Make (MTR)</label>
                <Input
                  type="number"
                  step="0.001"
                  min="0"
                  className="mt-1 font-mono"
                  placeholder="Balance Mtr"
                  disabled={!canCreateWO}
                  value={form.balance_qty_mtr}
                  onChange={(e: React.ChangeEvent<HTMLInputElement>) => setForm({ ...form, balance_qty_mtr: e.target.value })}
                />
              </div>
              <div>
                <label className="font-semibold text-slate-700">Balance Qty (PCS)</label>
                <Input
                  type="number"
                  step="1"
                  min="0"
                  className="mt-1 font-mono"
                  placeholder="Balance Pcs"
                  disabled={!canCreateWO}
                  value={form.balance_qty_pcs}
                  onChange={(e: React.ChangeEvent<HTMLInputElement>) => setForm({ ...form, balance_qty_pcs: e.target.value })}
                />
              </div>
              <div>
                <label className="font-semibold text-slate-700">Balance Qty (MT)</label>
                <Input
                  type="number"
                  step="0.001"
                  min="0"
                  className="mt-1 font-mono"
                  placeholder="Balance MT"
                  disabled={!canCreateWO}
                  value={form.balance_qty_mt}
                  onChange={(e: React.ChangeEvent<HTMLInputElement>) => setForm({ ...form, balance_qty_mt: e.target.value })}
                />
              </div>
            </div>
          </div>

          {/* Section 5: Delivery SLA */}
          <div className="grid gap-3 sm:grid-cols-2 md:grid-cols-4 text-sm">
            <div>
              <label className="font-semibold text-slate-700">Target Delivery Date</label>
              <Input
                type="date"
                className="mt-1"
                disabled={!canCreateWO}
                value={form.target_date}
                onChange={(e: React.ChangeEvent<HTMLInputElement>) => setForm({ ...form, target_date: e.target.value })}
              />
            </div>
          </div>

          <div className="flex items-center justify-between gap-2 pt-2 border-t border-slate-100">
            {!canCreateWO ? (
              <span className="text-sm text-amber-700 font-medium flex items-center gap-1.5">
                <Lock size={13} />
                Work order creation is restricted to Admin and Super User groups.
              </span>
            ) : <div />}
            <Button
              type="submit"
              variant={canCreateWO ? 'primary' : 'secondary'}
              disabled={!canCreateWO}
            >
              {editingWO ? (canCreateWO ? 'Update Work Order' : 'Update Work Order (View-Only)') : (canCreateWO ? 'Save Work Order' : 'Save Work Order (View-Only)')}
            </Button>
          </div>
        </form>
      )}

      {/* Main Table with Columns Matched to Excel Import */}
      <div className="rounded-xl border border-slate-200/90 bg-white shadow-sm overflow-hidden">
        <div className="flex flex-col gap-3 border-b border-slate-100 p-4 sm:flex-row sm:items-center justify-between">
          <div className="flex flex-1 flex-wrap items-center gap-2.5">
            <div className="relative max-w-sm w-full">
              <Search className="absolute left-3 top-2.5 h-3.5 w-3.5 text-slate-400" />
              <Input
                className="pl-8 pr-8 text-sm h-9"
                placeholder="Search WO No (e.g. 6448), Customer, Spec, PO..."
                aria-label="Search work orders"
                value={q}
                onChange={(e: React.ChangeEvent<HTMLInputElement>) => setQ(e.target.value)}
              />
              {q && (
                <button
                  type="button"
                  onClick={() => setQ('')}
                  className="absolute right-2.5 top-2.5 text-slate-400 hover:text-slate-600 cursor-pointer"
                  title="Clear search"
                >
                  <X className="h-4 w-4" />
                </button>
              )}
            </div>
            <Select
              className="max-w-[190px] text-sm h-9 font-medium"
              value={status}
              onChange={(e: React.ChangeEvent<HTMLSelectElement>) => setStatus(e.target.value)}
            >
              <option value="">All Statuses ({rows.length})</option>
              <option value="ACTIVE">Active Only</option>
              <option value="Pending Plan">Pending Plan</option>
              <option value="Scheduled">Scheduled</option>
              <option value="In Progress">In Progress</option>
              <option value="Completed">Completed</option>
              <option value="Diverted">Diverted</option>
            </Select>

            <label className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-600 cursor-pointer select-none px-2 py-1 rounded-lg border border-slate-200 bg-slate-50 hover:bg-slate-100">
              <input
                type="checkbox"
                checked={showClosed}
                onChange={(e) => setShowClosed(e.target.checked)}
                className="rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
              />
              Show Closed{closedIds.size > 0 ? ` (${closedIds.size})` : ''}
            </label>

            {(q || status) && (
              <button
                type="button"
                onClick={() => {
                  setQ('');
                  setStatus('');
                }}
                className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs font-semibold text-slate-600 hover:bg-slate-100 cursor-pointer transition-colors"
                title="Reset all filters"
              >
                <RotateCcw className="h-3 w-3" /> Reset
              </button>
            )}

            <button
              type="button"
              onClick={() => void load()}
              disabled={loading}
              className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer shadow-xs disabled:opacity-50 transition-colors"
              title="Refresh Work Order list from database"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            </button>

            {/* Subtotals strip — live aggregate of the filtered list */}
            {filtered.length > 0 && (
              <div className="flex flex-wrap items-center gap-0 rounded-lg border border-slate-200 bg-slate-50 overflow-hidden text-xs font-mono divide-x divide-slate-200">
                <span className="px-2.5 py-1.5 text-slate-500 font-sans font-semibold">
                  {filtered.length} of {rows.length} WO
                </span>
                <span className="px-2.5 py-1.5 text-slate-700" title="Total Order Pieces">
                  <span className="text-slate-400 font-sans">PCS </span>
                  <span className="font-bold text-slate-900">{subtotals.totalPcs.toLocaleString()}</span>
                </span>
                <span className="px-2.5 py-1.5 text-slate-700" title="Total Order Metres">
                  <span className="text-slate-400 font-sans">MTR </span>
                  <span className="font-bold text-slate-900">{subtotals.totalMtr.toLocaleString()}</span>
                </span>
                <span className="px-2.5 py-1.5 text-slate-700" title="Total Order MT">
                  <span className="text-slate-400 font-sans">MT </span>
                  <span className="font-bold text-slate-900">{subtotals.totalMt.toLocaleString()}</span>
                </span>
                <span className="px-2.5 py-1.5 bg-amber-50 text-amber-800 border-l border-amber-200" title="Total Balance to Make (MTR)">
                  <span className="font-sans font-semibold">Bal </span>
                  <span className="font-bold">{subtotals.totalBalMtr.toLocaleString()} m</span>
                </span>
              </div>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleClearAll}
              disabled={!canCreateWO}
              className="inline-flex items-center gap-1 rounded-lg border border-rose-200 bg-rose-50/50 px-2.5 py-1.5 text-sm font-semibold text-rose-700 hover:bg-rose-100 hover:text-rose-900 transition-colors disabled:opacity-50"
              title="Clear all sample/mock work orders to start fresh"
            >
              <Trash2 className="h-3.5 w-3.5 text-rose-600" /> Clear Directory
            </button>
            <Button type="button" variant="outline" onClick={exportExcel} className="text-sm h-8">
              Export Excel
            </Button>
          </div>
        </div>

        <div className="overflow-auto max-h-[70vh] relative">
            <table className="min-w-[1400px] w-full text-sm">
              <thead className="sticky top-0 z-20 bg-slate-100 border-b border-slate-200 text-slate-700 shadow-2xs">
                <tr>
                  <th
                    onClick={() => toggleSort('work_order_no')}
                    className="py-2.5 px-3 text-left font-semibold sticky left-0 z-10 bg-slate-100 shadow-[1px_0_0_0_#e2e8f0] cursor-pointer hover:bg-slate-200/70 transition-colors select-none group"
                    title="Sort by Work Order No"
                  >
                    <div className="inline-flex items-center gap-1.5">
                      <span>Work Order</span>
                      <span className="text-slate-400 group-hover:text-slate-700 transition-colors">
                        {sortField === 'work_order_no' ? (
                          sortAsc ? <ArrowUp className="w-3.5 h-3.5 text-blue-600" /> : <ArrowDown className="w-3.5 h-3.5 text-blue-600" />
                        ) : (
                          <ArrowUpDown className="w-3 h-3 opacity-40 group-hover:opacity-100" />
                        )}
                      </span>
                    </div>
                  </th>
                  <th
                    onClick={() => toggleSort('customer_name')}
                    className="py-2.5 px-3 text-left font-semibold cursor-pointer hover:bg-slate-200/70 transition-colors select-none group"
                    title="Sort by Customer Name"
                  >
                    <div className="inline-flex items-center gap-1.5">
                      <span>Customer</span>
                      <span className="text-slate-400 group-hover:text-slate-700 transition-colors">
                        {sortField === 'customer_name' ? (
                          sortAsc ? <ArrowUp className="w-3.5 h-3.5 text-blue-600" /> : <ArrowDown className="w-3.5 h-3.5 text-blue-600" />
                        ) : (
                          <ArrowUpDown className="w-3 h-3 opacity-40 group-hover:opacity-100" />
                        )}
                      </span>
                    </div>
                  </th>
                  <th
                    onClick={() => toggleSort('specification')}
                    className="py-2.5 px-3 text-left font-semibold cursor-pointer hover:bg-slate-200/70 transition-colors select-none group"
                    title="Sort by Specification"
                  >
                    <div className="inline-flex items-center gap-1.5">
                      <span>Specification</span>
                      <span className="text-slate-400 group-hover:text-slate-700 transition-colors">
                        {sortField === 'specification' ? (
                          sortAsc ? <ArrowUp className="w-3.5 h-3.5 text-blue-600" /> : <ArrowDown className="w-3.5 h-3.5 text-blue-600" />
                        ) : (
                          <ArrowUpDown className="w-3 h-3 opacity-40 group-hover:opacity-100" />
                        )}
                      </span>
                    </div>
                  </th>
                  <th
                    onClick={() => toggleSort('size_od')}
                    className="py-2.5 px-3 text-right font-semibold cursor-pointer hover:bg-slate-200/70 transition-colors select-none group"
                    title="Sort by Finished OD"
                  >
                    <div className="inline-flex items-center justify-end w-full gap-1.5">
                      <span>OD (mm)</span>
                      <span className="text-slate-400 group-hover:text-slate-700 transition-colors">
                        {sortField === 'size_od' ? (
                          sortAsc ? <ArrowUp className="w-3.5 h-3.5 text-blue-600" /> : <ArrowDown className="w-3.5 h-3.5 text-blue-600" />
                        ) : (
                          <ArrowUpDown className="w-3 h-3 opacity-40 group-hover:opacity-100" />
                        )}
                      </span>
                    </div>
                  </th>
                  <th
                    onClick={() => toggleSort('size_wt')}
                    className="py-2.5 px-3 text-right font-semibold cursor-pointer hover:bg-slate-200/70 transition-colors select-none group"
                    title="Sort by Finished WT"
                  >
                    <div className="inline-flex items-center justify-end w-full gap-1.5">
                      <span>WT (mm)</span>
                      <span className="text-slate-400 group-hover:text-slate-700 transition-colors">
                        {sortField === 'size_wt' ? (
                          sortAsc ? <ArrowUp className="w-3.5 h-3.5 text-blue-600" /> : <ArrowDown className="w-3.5 h-3.5 text-blue-600" />
                        ) : (
                          <ArrowUpDown className="w-3 h-3 opacity-40 group-hover:opacity-100" />
                        )}
                      </span>
                    </div>
                  </th>
                  <th
                    onClick={() => toggleSort('l1')}
                    className="py-2.5 px-3 text-right font-semibold cursor-pointer hover:bg-slate-200/70 transition-colors select-none group"
                    title="Sort by Min Length L1"
                  >
                    <div className="inline-flex items-center justify-end w-full gap-1.5">
                      <span>L1 - L2 (m)</span>
                      <span className="text-slate-400 group-hover:text-slate-700 transition-colors">
                        {sortField === 'l1' ? (
                          sortAsc ? <ArrowUp className="w-3.5 h-3.5 text-blue-600" /> : <ArrowDown className="w-3.5 h-3.5 text-blue-600" />
                        ) : (
                          <ArrowUpDown className="w-3 h-3 opacity-40 group-hover:opacity-100" />
                        )}
                      </span>
                    </div>
                  </th>
                  <th
                    onClick={() => toggleSort('ordered_qty_pcs')}
                    className="py-2.5 px-3 text-right font-semibold cursor-pointer hover:bg-slate-200/70 transition-colors select-none group"
                    title="Sort by Ordered Pieces"
                  >
                    <div className="inline-flex items-center justify-end w-full gap-1.5">
                      <span>Order PCS</span>
                      <span className="text-slate-400 group-hover:text-slate-700 transition-colors">
                        {sortField === 'ordered_qty_pcs' ? (
                          sortAsc ? <ArrowUp className="w-3.5 h-3.5 text-blue-600" /> : <ArrowDown className="w-3.5 h-3.5 text-blue-600" />
                        ) : (
                          <ArrowUpDown className="w-3 h-3 opacity-40 group-hover:opacity-100" />
                        )}
                      </span>
                    </div>
                  </th>
                  <th
                    onClick={() => toggleSort('ordered_qty_mtr')}
                    className="py-2.5 px-3 text-right font-semibold cursor-pointer hover:bg-slate-200/70 transition-colors select-none group"
                    title="Sort by Ordered Metres"
                  >
                    <div className="inline-flex items-center justify-end w-full gap-1.5">
                      <span>Order MTR</span>
                      <span className="text-slate-400 group-hover:text-slate-700 transition-colors">
                        {sortField === 'ordered_qty_mtr' ? (
                          sortAsc ? <ArrowUp className="w-3.5 h-3.5 text-blue-600" /> : <ArrowDown className="w-3.5 h-3.5 text-blue-600" />
                        ) : (
                          <ArrowUpDown className="w-3 h-3 opacity-40 group-hover:opacity-100" />
                        )}
                      </span>
                    </div>
                  </th>
                  <th
                    onClick={() => toggleSort('ordered_qty_mt')}
                    className="py-2.5 px-3 text-right font-semibold cursor-pointer hover:bg-slate-200/70 transition-colors select-none group"
                    title="Sort by Ordered MT"
                  >
                    <div className="inline-flex items-center justify-end w-full gap-1.5">
                      <span>Order MT</span>
                      <span className="text-slate-400 group-hover:text-slate-700 transition-colors">
                        {sortField === 'ordered_qty_mt' ? (
                          sortAsc ? <ArrowUp className="w-3.5 h-3.5 text-blue-600" /> : <ArrowDown className="w-3.5 h-3.5 text-blue-600" />
                        ) : (
                          <ArrowUpDown className="w-3 h-3 opacity-40 group-hover:opacity-100" />
                        )}
                      </span>
                    </div>
                  </th>
                  <th
                    onClick={() => toggleSort('balance_qty_mtr')}
                    className="py-2.5 px-3 text-right font-semibold cursor-pointer hover:bg-slate-200/70 transition-colors select-none group"
                    title="Sort by Balance to Make"
                  >
                    <div className="inline-flex items-center justify-end w-full gap-1.5">
                      <span>Bal to Make (MTR)</span>
                      <span className="text-slate-400 group-hover:text-slate-700 transition-colors">
                        {sortField === 'balance_qty_mtr' ? (
                          sortAsc ? <ArrowUp className="w-3.5 h-3.5 text-blue-600" /> : <ArrowDown className="w-3.5 h-3.5 text-blue-600" />
                        ) : (
                          <ArrowUpDown className="w-3 h-3 opacity-40 group-hover:opacity-100" />
                        )}
                      </span>
                    </div>
                  </th>
                  <th className="py-2.5 px-3 text-left font-semibold">Work Center WIP</th>
                  <th
                    onClick={() => toggleSort('target_date')}
                    className="py-2.5 px-3 text-left font-semibold cursor-pointer hover:bg-slate-200/70 transition-colors select-none group"
                    title="Sort by Target Delivery Date"
                  >
                    <div className="inline-flex items-center gap-1.5">
                      <span>Target Date / SLA</span>
                      <span className="text-slate-400 group-hover:text-slate-700 transition-colors">
                        {sortField === 'target_date' ? (
                          sortAsc ? <ArrowUp className="w-3.5 h-3.5 text-blue-600" /> : <ArrowDown className="w-3.5 h-3.5 text-blue-600" />
                        ) : (
                          <ArrowUpDown className="w-3 h-3 opacity-40 group-hover:opacity-100" />
                        )}
                      </span>
                    </div>
                  </th>
                  <th
                    onClick={() => toggleSort('status')}
                    className="py-2.5 px-3 text-center font-semibold cursor-pointer hover:bg-slate-200/70 transition-colors select-none group"
                    title="Sort by Status"
                  >
                    <div className="inline-flex items-center justify-center w-full gap-1.5">
                      <span>Status</span>
                      <span className="text-slate-400 group-hover:text-slate-700 transition-colors">
                        {sortField === 'status' ? (
                          sortAsc ? <ArrowUp className="w-3.5 h-3.5 text-blue-600" /> : <ArrowDown className="w-3.5 h-3.5 text-blue-600" />
                        ) : (
                          <ArrowUpDown className="w-3 h-3 opacity-40 group-hover:opacity-100" />
                        )}
                      </span>
                    </div>
                  </th>
                  <th className="py-2.5 px-3 text-right font-semibold">Quick Actions</th>
                </tr>
              </thead>
              {loading ? (
                <tbody>{Array.from({ length: 8 }).map((_, i) => <TableRowSkeleton key={i} columns={14} />)}</tbody>
              ) : filtered.length === 0 ? (
                <tbody>
                  <tr>
                    <td colSpan={14} className="p-8 text-center text-sm text-slate-500">
                      <div className="flex flex-col items-center justify-center gap-2">
                        <span>No work orders match {q ? `"${q}"` : ''}{status ? ` status: ${status}` : ''}.</span>
                        {(q || status) && (
                          <button
                            type="button"
                            onClick={() => {
                              setQ('');
                              setStatus('');
                            }}
                            className="mt-1 inline-flex items-center gap-1 px-3 py-1.5 rounded-lg text-xs font-semibold bg-blue-50 text-blue-700 hover:bg-blue-100 border border-blue-200 transition-colors cursor-pointer"
                          >
                            <RotateCcw className="h-3 w-3" /> Clear All Filters
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                </tbody>
              ) : (
                <tbody className="divide-y divide-slate-100">
                {filtered.map((w: WO) => {
                  const sla = getSLA(w.target_date);
                  const wips = wipMap[w.work_order_no] || (w.id ? wipMap[w.id] : []) || [];
                  const isWipExpanded = !!expandedWip[w.id];
                  const avg = w.l1 && w.l2 ? (w.l1 + w.l2) / 2 : w.l1 || w.l2 || 6.0;
                  const activeWips = wips.filter((wp: WipStage) => Number(wp.current_wip) > 0 && (wp.stage_code || '').toUpperCase() !== 'ROLLING');
                  const od = w.size_od || 0;
                  const wt = w.size_wt || 0;

                  // Quantities with robust fallbacks
                  const orderMtr = w.ordered_qty_mtr != null && w.ordered_qty_mtr > 0
                    ? w.ordered_qty_mtr
                    : (w.uom === 'Mtrs' ? w.ordered_qty : (avg > 0 ? Number((w.ordered_qty * avg).toFixed(1)) : 0));

                  const orderPcs = Math.round(Number(w.ordered_qty_pcs != null && w.ordered_qty_pcs > 0
                    ? w.ordered_qty_pcs
                    : (w.uom === 'Pcs' ? w.ordered_qty : (avg > 0 && orderMtr > 0 ? Math.round(orderMtr / avg) : 0))));

                  const orderMt = w.ordered_qty_mt != null && w.ordered_qty_mt > 0
                    ? w.ordered_qty_mt
                    : (orderMtr > 0 && od > 0 && wt > 0 ? Number(mtFromMtr(orderMtr, od, wt).toFixed(3)) : 0);

                  const balMtr = w.balance_qty_mtr != null
                    ? w.balance_qty_mtr
                    : (w.status === 'Completed' ? 0 : orderMtr);

                  const balPcs = Math.round(Number(w.balance_qty_pcs != null
                    ? w.balance_qty_pcs
                    : (w.status === 'Completed' ? 0 : (avg > 0 && balMtr > 0 ? Math.round(balMtr / avg) : 0))));

                  const balMt = w.balance_qty_mt != null
                    ? w.balance_qty_mt
                    : (w.status === 'Completed' ? 0 : (balMtr > 0 && od > 0 && wt > 0 ? Number(mtFromMtr(balMtr, od, wt).toFixed(3)) : 0));

                  return (
                    <React.Fragment key={w.id}>
                      <tr className="hover:bg-slate-50/60 transition-colors">
                        <td className="py-2.5 px-3 font-bold text-slate-900 sticky left-0 z-10 bg-white shadow-[1px_0_0_0_#e2e8f0]">
                          <div className="flex items-center gap-1.5">
                            <span>{w.work_order_no}</span>
                            {wips.length > 0 && (
                              <button
                                type="button"
                                onClick={() => setExpandedWip((prev: Record<string, boolean>) => ({ ...prev, [w.id]: !prev[w.id] }))}
                                className="inline-flex items-center gap-0.5 rounded px-2 py-1 text-xs font-semibold border border-slate-200 bg-slate-100 text-slate-700 hover:bg-slate-200"
                                aria-label={`${isWipExpanded ? 'Collapse' : 'Expand'} WIP pipeline for ${w.work_order_no}`}
                                title="Toggle Work Center WIP Pipeline"
                              >
                                <Layers size={10} />
                                {wips.length} WC
                              </button>
                            )}
                          </div>
                          {(w.po_no || w.purchase_order_no || w.material_code || w.destination) && (
                            <div className="text-[11px] font-normal text-slate-500 font-mono mt-0.5">
                              {(w.po_no || w.purchase_order_no) && (
                                <span>PO: {w.po_no || w.purchase_order_no}</span>
                              )}
                              {(w.po_no || w.purchase_order_no) && (w.material_code || w.destination) && <span> · </span>}
                              {w.material_code && (
                                <span className="text-indigo-600 font-semibold">Mat: {w.material_code}</span>
                              )}
                              {w.material_code && w.destination && <span> · </span>}
                              {w.destination && (
                                <span className="text-emerald-700 font-semibold">Dest: {w.destination}</span>
                              )}
                            </div>
                          )}
                        </td>
                        <td className="py-2.5 px-3 text-slate-700 max-w-[150px] truncate">{w.customer_name || '—'}</td>
                        <td className="py-2.5 px-3 text-slate-600 max-w-[150px] truncate" title={normalizeSpecification(w.specification || w.grade || '') || w.specification || w.grade || '—'}>
                          {normalizeSpecification(w.specification || w.grade || '') || w.specification || w.grade || '—'}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono text-slate-800">
                          {w.size_od ?? '—'}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono text-slate-800">
                          {w.size_wt ?? '—'}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono text-slate-600">
                          {w.l1 != null && w.l2 != null
                            ? w.l1 === w.l2
                              ? `${w.l1} m`
                              : `${w.l1} - ${w.l2} m`
                            : w.l1 != null
                            ? `${w.l1} m`
                            : w.l2 != null
                            ? `${w.l2} m`
                            : '—'}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono text-slate-800">
                          {orderPcs ? fmt(orderPcs) : '—'}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono font-medium text-slate-900">
                          {orderMtr ? fmt(orderMtr) : '—'}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono text-slate-700">
                          {orderMt ? fmt(orderMt, ' MT') : '—'}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono font-bold">
                          <span className={balMtr <= 5 ? 'text-amber-700' : 'text-slate-900'}>
                            {fmt(balMtr)}
                          </span>
                          <div className="text-[11px] font-normal text-slate-400">
                            {fmt(balPcs)} pcs · {fmt(balMt, ' MT')}
                          </div>
                        </td>
                        {/* Work Center WIP summary badge */}
                        <td className="py-2.5 px-3">
                          {activeWips.length > 0 ? (
                            <div className="flex flex-wrap gap-1">
                              {activeWips.map((wp: WipStage) => {
                                const pcsVal = Math.round(Number(wp.current_wip_pcs != null ? wp.current_wip_pcs : (avg > 0 ? wp.current_wip / avg : 0)));
                                const wpMt = wp.available_mt ?? mtFromMtr(wp.current_wip, w.size_od || 0, w.size_wt || 0);
                                return (
                                  <span
                                    key={wp.stage_name}
                                    className="inline-flex items-center gap-1 rounded bg-blue-50 border border-blue-200 px-2 py-1 text-xs font-bold text-blue-800 font-mono"
                                    title={`${wp.stage_name}: ${fmt(wp.current_wip)} MTR (${fmt(pcsVal)} PCS · ${fmt(wpMt, ' MT')})`}
                                  >
                                    {wp.stage_name.replace(' Stage', '')}: {fmt(pcsVal)} PCS ({fmt(wp.current_wip)}m · {fmt(wpMt, ' MT')})
                                  </span>
                                );
                              })}
                            </div>
                          ) : wips.length > 0 ? (
                            <span className="text-sm text-slate-400">Route clear / Ready</span>
                          ) : (
                            <span className="text-sm text-slate-400">No active WIP</span>
                          )}
                        </td>
                        <td className="py-2.5 px-3">
                          <span className={`inline-flex rounded border px-2.5 py-1 text-xs font-medium ${sla.cls}`}>
                            {sla.label}
                          </span>
                        </td>
                        <td className="py-2.5 px-3 text-center">
                          <span className={`inline-flex rounded-full border px-2.5 py-1 text-xs font-semibold ${getStatusBadge(w.status)}`}>
                            {w.status}
                          </span>
                        </td>
                        {/* Row Action Trigger Menu */}
                        <td className="py-2 px-3 text-right">
                          <div className="flex items-center justify-end gap-1.5">
                            <Link
                              href={`/rolling-plans?wo=${w.id}`}
                              className="inline-flex items-center gap-1 rounded border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-sm font-medium text-slate-700 hover:bg-slate-100 hover:text-slate-900"
                              title="Issue Rolling Plan"
                            >
                              <Calendar className="h-3 w-3 text-blue-600" /> Plan
                            </Link>
                            <Link
                              href="/production"
                              className="inline-flex items-center gap-1 rounded border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-sm font-medium text-slate-700 hover:bg-slate-100 hover:text-slate-900"
                              title="Record Production"
                            >
                              <TrendingUp className="h-3 w-3 text-emerald-600" /> Prod
                            </Link>
                            <Link
                              href={`/diversions?source=${w.id}`}
                              className="inline-flex items-center gap-1 rounded border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-sm font-medium text-slate-700 hover:bg-slate-100 hover:text-slate-900"
                              title="Divert Stock"
                            >
                              <GitFork className="h-3 w-3 text-purple-600" /> Divert
                            </Link>
                            {canCreateWO && (
                              <button
                                type="button"
                                onClick={() => setCappingWo({ id: w.id, work_order_no: w.work_order_no })}
                                aria-label={`Adjust capping for ${w.work_order_no}`}
                                className="inline-flex items-center gap-1 rounded border border-indigo-200 bg-indigo-50/60 px-2.5 py-1.5 text-sm font-medium text-indigo-700 hover:bg-indigo-100 hover:text-indigo-900 hover:border-indigo-300 transition-colors shadow-2xs cursor-pointer"
                                title={`Adjust Finishing Capping for ${w.work_order_no}`}
                              >
                                <SlidersHorizontal className="h-3 w-3 text-indigo-600" /> Capping
                              </button>
                            )}
                            {canCreateWO && (
                              <button
                                type="button"
                                onClick={() => handleStartEdit(w)}
                                aria-label={`Edit work order ${w.work_order_no}`}
                                className="inline-flex items-center gap-1 rounded border border-slate-200 bg-white px-2.5 py-1.5 text-sm font-medium text-blue-700 hover:bg-blue-50 hover:text-blue-900 hover:border-blue-300 transition-colors shadow-2xs cursor-pointer"
                                title={`Edit ${w.work_order_no}`}
                              >
                                <Pencil className="h-3 w-3 text-blue-600" /> Edit
                              </button>
                            )}
                            {canCreateWO && (
                              <button
                                type="button"
                                onClick={() => handleDeleteWO(w)}
                                aria-label={`Delete work order ${w.work_order_no}`}
                                className="inline-flex h-8 w-8 items-center justify-center rounded border border-slate-200 bg-white text-rose-600 hover:bg-rose-50 hover:text-rose-800 hover:border-rose-300 transition-colors shadow-2xs focus-visible:ring-2 focus-visible:ring-rose-500 cursor-pointer"
                                title={`Delete ${w.work_order_no}`}
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>

                      {/* Expandable Work Center WIP Details */}
                      {isWipExpanded && (
                        <tr className="bg-slate-50/70 border-b border-slate-200">
                          <td colSpan={14} className="p-3">
                            <div className="rounded-lg border border-slate-200 bg-white p-3 space-y-2">
                              <div className="flex items-center justify-between border-b border-slate-100 pb-1.5">
                                <span className="text-sm font-bold text-slate-800 uppercase tracking-wider">
                                  Work Center WIP Breakdown for {w.work_order_no} (Avg Length: {avg}m)
                                </span>
                                <button
                                  type="button"
                                  onClick={() => setExpandedWip((prev: Record<string, boolean>) => ({ ...prev, [w.id]: false }))}
                                  className="text-xs font-semibold text-slate-500 hover:text-slate-900"
                                >
                                  Close
                                </button>
                              </div>
                              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-4">
                                {wips.map((wp: WipStage) => {
                                  const wipPcs = Math.round(Number(wp.current_wip_pcs != null ? wp.current_wip_pcs : (avg > 0 ? wp.current_wip / avg : 0)));
                                  const inPcs = Math.round(Number(wp.input_pcs != null ? wp.input_pcs : (avg > 0 ? wp.input_qty / avg : 0)));
                                  const outPcs = Math.round(Number(wp.output_pcs != null ? wp.output_pcs : (avg > 0 ? wp.output_qty / avg : 0)));
                                  const rejPcs = Math.round(Number(wp.rejection_pcs != null ? wp.rejection_pcs : (avg > 0 ? wp.rejection_qty / avg : 0)));

                                  const wipMt = wp.available_mt ?? mtFromMtr(wp.current_wip, w.size_od || 0, w.size_wt || 0);
                                  const inMt = wp.input_mt ?? mtFromMtr(wp.input_qty, w.size_od || 0, w.size_wt || 0);
                                  const outMt = wp.output_mt ?? mtFromMtr(wp.output_qty, w.size_od || 0, w.size_wt || 0);
                                  const rejMt = wp.rejection_mt ?? mtFromMtr(wp.rejection_qty, w.size_od || 0, w.size_wt || 0);
                                  const htcMt = wp.htc_ok_mt ?? mtFromMtr(wp.htc_ok_qty || 0, w.size_od || 0, w.size_wt || 0);

                                  return (
                                    <div key={wp.stage_name} className="rounded-md border border-slate-200 bg-slate-50/50 p-2 text-sm space-y-1">
                                      <div className="font-bold text-slate-900 flex justify-between">
                                        <span>{wp.stage_name}</span>
                                        <span className="text-xs text-blue-700 font-mono">Seq {wp.sequence_no}</span>
                                      </div>
                                      <div className="flex justify-between text-sm">
                                        <span className="text-slate-500 font-medium">Available WIP:</span>
                                        <span className="font-bold font-mono text-blue-800">{fmt(wipPcs)} PCS ({fmt(wp.current_wip)}m · {fmt(wipMt, ' MT')})</span>
                                      </div>
                                      <div className="flex justify-between text-xs text-slate-600">
                                        <span>Input / Output:</span>
                                        <span className="font-mono">{fmt(inPcs)} / {fmt(outPcs)} PCS ({fmt(wp.input_qty)} / {fmt(wp.output_qty)}m · {fmt(outMt, ' MT')})</span>
                                      </div>
                                      <div className="flex justify-between text-xs text-rose-600">
                                        <span>Rejection:</span>
                                        <span className="font-mono">{fmt(rejPcs)} PCS ({fmt(wp.rejection_qty)}m · {fmt(rejMt, ' MT')})</span>
                                      </div>
                                      {wp.htc_ok_qty != null && Number(wp.htc_ok_qty) > 0 && (
                                        <div className="flex justify-between text-xs text-emerald-700 font-bold border-t border-slate-200/60 pt-1">
                                          <span>HTC OK:</span>
                                          <span className="font-mono">{fmt(Math.round(Number(wp.htc_ok_pcs != null ? wp.htc_ok_pcs : (avg > 0 ? wp.htc_ok_qty / avg : 0))))} PCS ({fmt(wp.htc_ok_qty)}m · {fmt(htcMt, ' MT')})</span>
                                        </div>
                                      )}
                                    </div>
                                  );
                                })}
                              </div>
                            </div>
                          </td>
                        </tr>
                      )}
                    </React.Fragment>
                  );
                })}
                </tbody>
              )}
            </table>
          </div>
      </div>
    </div>

    {/* Adjust Finishing Capping Modal */}
    <AdjustCappingModal
      isOpen={!!cappingWo}
      workOrderId={cappingWo?.id}
      workOrderNo={cappingWo?.work_order_no}
      onClose={() => setCappingWo(null)}
      onSuccess={() => load()}
    />
    </RouteAccessGuard>
  );
}
