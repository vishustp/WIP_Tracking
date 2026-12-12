'use client';

import React, { useState, useEffect, useMemo, useCallback } from 'react';
import Link from 'next/link';
import { createClient } from '@/lib/supabase/client';
import { fmt, n, mtFromMtr, extractBandSawCutsFromRemarks, extractPcsFromRemarks, normalizeGrade, isHollowBankOrder } from '@/lib/productionUtils';
import { exportSheetsToExcel } from '@/lib/excelUtils';
import { getCurrentAppUser } from '@/lib/users/client';
import type { AppUserProfile } from '@/lib/users/types';
import type { Row, ProductionEntry } from '@/types';
import {
  Scissors,
  Search,
  RefreshCw,
  Layers,
  ArrowRight,
  TrendingUp,
  History,
  Calendar,
  Filter,
  CheckCircle2,
  Trash2,
  Edit2,
  AlertTriangle,
  Sparkles,
  FileSpreadsheet,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { BandSawCuttingModal } from '@/components/production/modals/BandSawCuttingModal';
import { BandSawEditModal } from '@/components/bandsaw/BandSawEditModal';
import { DeleteEntryModal } from '@/components/production/modals/DeleteEntryModal';
import { toast } from 'sonner';

export default function BandSawCuttingClient() {
  const supabase = createClient();

  const [currentUser, setCurrentUser] = useState<AppUserProfile | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [exportingExcel, setExportingExcel] = useState(false);

  const [queueRows, setQueueRows] = useState<Row[]>([]);
  const [historyEntries, setHistoryEntries] = useState<ProductionEntry[]>([]);
  const [activeTab, setActiveTab] = useState<'queue' | 'history'>('queue');

  const [searchTerm, setSearchTerm] = useState('');
  const [selectedRowForCut, setSelectedRowForCut] = useState<Row | null>(null);
  const [modalOpen, setModalOpen] = useState(false);

  // Edit & Delete modal state
  const [editingEntry, setEditingEntry] = useState<ProductionEntry | null>(null);
  const [deletingEntry, setDeletingEntry] = useState<ProductionEntry | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);

  // Load user
  useEffect(() => {
    async function loadUser() {
      try {
        const u = await getCurrentAppUser();
        setCurrentUser(u);
      } catch (e) {
        console.error('Failed to load current user', e);
      }
    }
    loadUser();
  }, []);

  const canOperateBandSaw = useMemo(() => {
    if (!currentUser) return false;
    if (currentUser.group === 'admin' || currentUser.group === 'super_user' || currentUser.role === 'admin') return true;
    if (currentUser.work_center === 'BAND_SAW' || currentUser.work_center === 'IP_CUTTING' || currentUser.work_center === 'FINISHING' || currentUser.work_center === 'ALL') return true;
    if (currentUser.allowed_stages?.includes('BAND_SAW') || currentUser.allowed_stages?.includes('IP_CUTTING') || currentUser.allowed_stages?.includes('FINISHING')) return true;
    if (currentUser.permissions?.production_band_saw === 'edit' || currentUser.permissions?.production_finishing === 'edit') return true;
    return false;
  }, [currentUser]);

  // Fetch Band Saw Queue and Production History
  const fetchData = useCallback(async () => {
    try {
      setRefreshing(true);

      // Fetch queue
      const queueRes = await fetch(`/api/production/queue?stage=BAND_SAW&include_ip_cutting=true&_t=${Date.now()}`, {
        cache: 'no-store',
      });
      const queueData = await queueRes.json();
      if (queueData?.data && Array.isArray(queueData.data)) {
        setQueueRows(queueData.data);
      }

      // Fetch Band Saw production history from /api/production/history
      const histRes = await fetch('/api/production/history?stage=BAND_SAW', {
        cache: 'no-store',
      });
      const histJson = await histRes.json();
      if (histJson?.success && Array.isArray(histJson.data)) {
        setHistoryEntries(histJson.data);
      }
    } catch (err) {
      console.error('Failed to load band saw data:', err);
      toast.error('Failed to load Band Saw queue data.');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    fetchData();
  }, [fetchData]);

  // Sub-tab for cutting queue: ALL, FINAL, or IP_CUT
  const [cutCategoryTab, setCutCategoryTab] = useState<'ALL' | 'FINAL' | 'IP_CUT'>('ALL');

  // Counts for tabs
  const { allCutCount, finalCutCount, ipCutCount } = useMemo(() => {
    const nonHollowQueue = queueRows.filter((r) => !isHollowBankOrder(r));
    const ipCount = nonHollowQueue.filter((r) => r.stage_code === 'IP_CUTTING').length;
    const finalCount = nonHollowQueue.filter((r) => r.stage_code !== 'IP_CUTTING').length;
    return {
      allCutCount: nonHollowQueue.length,
      finalCutCount: finalCount,
      ipCutCount: ipCount,
    };
  }, [queueRows]);

  // Filtered Queue Rows
  const filteredQueue = useMemo(() => {
    let list = queueRows.filter((r) => !isHollowBankOrder(r));
    if (cutCategoryTab === 'FINAL') {
      list = list.filter((r) => r.stage_code !== 'IP_CUTTING');
    } else if (cutCategoryTab === 'IP_CUT') {
      list = list.filter((r) => r.stage_code === 'IP_CUTTING');
    }
    if (!searchTerm.trim()) return list;
    const term = searchTerm.toLowerCase();
    return list.filter(
      (r) =>
        r.work_order_no.toLowerCase().includes(term) ||
        (r.customer_name || '').toLowerCase().includes(term) ||
        (r.specification || '').toLowerCase().includes(term) ||
        (r.heat_lot_no || '').toLowerCase().includes(term) ||
        (r.heat_lots && r.heat_lots.some((l) => l.lot_no.toLowerCase().includes(term)))
    );
  }, [queueRows, cutCategoryTab, searchTerm]);

  // Filtered History Entries
  const filteredHistory = useMemo(() => {
    if (!searchTerm.trim()) return historyEntries;
    const term = searchTerm.toLowerCase();
    return historyEntries.filter(
      (e) =>
        e.work_order_no.toLowerCase().includes(term) ||
        (e.customer_name || '').toLowerCase().includes(term) ||
        (e.heat_lot_no || '').toLowerCase().includes(term)
    );
  }, [historyEntries, searchTerm]);

  // KPI Metrics
  const totalAvailablePcs = useMemo(
    () => queueRows.reduce((sum, r) => sum + Number(r.balance_to_make_pcs || 0), 0),
    [queueRows]
  );
  const totalAvailableMt = useMemo(
    () => queueRows.reduce((sum, r) => sum + Number(r.balance_to_make_mt || 0), 0),
    [queueRows]
  );

  const todayCutPcs = useMemo(() => {
    const todayStr = new Date().toISOString().slice(0, 10);
    return historyEntries
      .filter((e) => e.process_date === todayStr)
      .reduce((sum, e) => {
        const { cuts } = extractBandSawCutsFromRemarks(e.remarks);
        const cutCount = cuts?.reduce((s, c) => s + Number(c.pcs || 0), 0);
        return sum + (cutCount || (e.avg_length && e.output_mtr ? Math.round(e.output_mtr / e.avg_length) : 0));
      }, 0);
  }, [historyEntries]);

  const todayCutMt = useMemo(() => {
    const todayStr = new Date().toISOString().slice(0, 10);
    return historyEntries
      .filter((e) => e.process_date === todayStr)
      .reduce((sum, e) => sum + mtFromMtr(Number(e.output_mtr || 0), Number(e.od || 0), Number(e.wl || 0)), 0);
  }, [historyEntries]);

  const todayScrapMt = useMemo(() => {
    const todayStr = new Date().toISOString().slice(0, 10);
    return historyEntries
      .filter((e) => e.process_date === todayStr)
      .reduce((sum, e) => {
        const { scrapMt } = extractBandSawCutsFromRemarks(e.remarks);
        if (scrapMt !== null && scrapMt !== undefined) {
          return sum + Number(scrapMt);
        }
        return sum + mtFromMtr(Number(e.rejection_mtr || 0), Number(e.od || 0), Number(e.wl || 0));
      }, 0);
  }, [historyEntries]);

  const totalHistoryScrapMt = useMemo(() => {
    return historyEntries.reduce((sum, e) => {
      const { scrapMt } = extractBandSawCutsFromRemarks(e.remarks);
      if (scrapMt !== null && scrapMt !== undefined) {
        return sum + Number(scrapMt);
      }
      return sum + mtFromMtr(Number(e.rejection_mtr || 0), Number(e.od || 0), Number(e.wl || 0));
    }, 0);
  }, [historyEntries]);

  const avgYieldPct = useMemo(() => {
    const validYields = historyEntries
      .map((e) => extractBandSawCutsFromRemarks(e.remarks).yieldPct)
      .filter((y): y is number => y !== null && y !== undefined && !isNaN(y));
    if (validYields.length === 0) return 96.5;
    return validYields.reduce((a, b) => a + b, 0) / validYields.length;
  }, [historyEntries]);

  // Handlers
  const handleOpenCutModal = (row: Row) => {
    setSelectedRowForCut(row);
    setModalOpen(true);
  };

  const handleDeleteEntry = async () => {
    if (!deletingEntry) return;
    setIsDeleting(true);
    try {
      const res = await fetch('/api/production/delete', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: deletingEntry.id }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Failed to delete cut entry.');
      }
      toast.success(data.message || 'Band Saw cut log deleted successfully.');
      setDeletingEntry(null);
      await fetchData();
    } catch (err: any) {
      console.error('Delete error:', err);
      toast.error(err?.message || 'Failed to delete cut entry.');
    } finally {
      setIsDeleting(false);
    }
  };

  const handleExportExcel = async () => {
    try {
      setExportingExcel(true);
      const queueExportData = filteredQueue.map((r, idx) => ({
        '#': idx + 1,
        'Work Order': r.work_order_no,
        'Customer': r.customer_name || '—',
        'Size (OD x WT)': `${r.od || '—'} × ${r.wl || '—'} mm`,
        'Grade': r.grade || '—',
        'Process Route': r.route_code || '—',
        'Cutting Type': r.stage_code === 'IP_CUTTING' ? 'Intermediate (IP Cut)' : 'Final Cut',
        'Feeder Source': r.feeder_source_label || (r.route_code?.includes('HFS') ? 'Rolling HTC OK' : 'Heat Treatment (HT) Qty'),
        'Mother Pipes Available (Pcs)': Number(r.balance_to_make_pcs || 0),
        'Mother Pipes Length (Mtr)': Number(r.balance_to_make_mtr || 0),
        'Tonnage (MT)': Number(r.balance_to_make_mt || 0),
        'Target Cut Length (L1)': Number(r.l1 || 0),
        'Multiple': Number(r.multiple || 1),
        'Heat / Lot No': r.heat_lot_no || '—',
      }));

      const historyExportData = historyEntries.map((h, idx) => {
        const { motherPcs, cuts, scrapMtr } = extractBandSawCutsFromRemarks(h.remarks);
        return {
          '#': idx + 1,
          'Date': h.process_date || (h.created_at ? new Date(h.created_at).toLocaleDateString() : '—'),
          'Shift': (h as any).shift || '—',
          'Work Order': h.work_order_no || '—',
          'Customer': h.customer_name || '—',
          'Stage': h.stage_code === 'IP_CUTTING' ? 'IP Cutting' : 'Band Saw Cutting',
          'Mother Pipes (Pcs)': motherPcs || h.input_pcs || '—',
          'Mother Pipe Length (Mtr)': Number(h.input_mtr || 0),
          'Cut Pieces (Pcs)': Number(h.output_pcs || 0) || extractPcsFromRemarks(h.remarks).pcs || '—',
          'Cut Meters (Mtr)': Number(h.output_mtr || 0),
          'Scrap Meters (Mtr)': scrapMtr || Number(h.rejection_mtr || 0),
          'Heat / Lot No': h.heat_lot_no || '—',
          'Operator': h.operator_name || h.created_by || '—',
          'Remarks': h.remarks || '',
        };
      });

      const sheets = [
        { name: 'Cutting Queue', data: queueExportData },
        { name: 'Cutting History', data: historyExportData },
      ].filter((s) => s.data.length > 0);

      if (sheets.length === 0) {
        toast.error('No data available to export.');
        return;
      }

      const dateStr = new Date().toISOString().slice(0, 10);
      const fileName = `Band_Saw_Cutting_Report_${dateStr}.xlsx`;

      await exportSheetsToExcel(sheets, fileName);
      toast.success(`Exported ${sheets.length} sheet(s) to ${fileName}`);
    } catch (err: any) {
      console.error('Failed to export Band Saw data to Excel:', err);
      toast.error('Export failed: ' + (err?.message || err));
    } finally {
      setExportingExcel(false);
    }
  };

  return (
    <div className="mx-auto max-w-7xl space-y-6 px-4 py-6 sm:px-6">
      {/* Header Banner - Light Theme */}
      <div className="rounded-2xl border border-slate-200 bg-white p-5 sm:p-6 shadow-2xs">
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-100 pb-5">
          <div className="flex items-center gap-3">
            <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-indigo-600 text-white shadow-md shadow-indigo-500/20 shrink-0">
              <Scissors size={22} className="rotate-90" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <span className="inline-flex items-center gap-1 rounded-md bg-indigo-50 border border-indigo-200 px-2 py-0.5 text-[11px] font-bold text-indigo-700">
                  Band Saw Work Center
                </span>
                <span className="text-xs font-semibold text-slate-500">Cutting &amp; Sizing Station</span>
              </div>
              <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-slate-900 mt-0.5">
                Band Saw Pipe Cutting &amp; Multi-Length Hub
              </h1>
              <p className="text-xs sm:text-sm text-slate-500 font-medium mt-0.5">
                Precision cutting of mother tubes into target order lengths. Total Cut Pieces feed directly into downstream VDI QC Inspection.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 self-start sm:self-auto">
            <button
              type="button"
              onClick={handleExportExcel}
              disabled={exportingExcel}
              className="inline-flex items-center gap-1.5 h-9 rounded-lg border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-700 shadow-2xs hover:bg-slate-50 active:scale-95 transition-all cursor-pointer disabled:opacity-50"
              title="Export Band Saw data to Excel (.xlsx)"
            >
              <FileSpreadsheet size={14} className="text-emerald-600" />
              {exportingExcel ? 'Exporting...' : 'Excel Export'}
            </button>

            <Button
              onClick={fetchData}
              variant="outline"
              size="sm"
              disabled={refreshing}
              className="h-9 gap-1.5 border-slate-300 bg-white text-xs font-semibold text-slate-700 shadow-2xs hover:bg-slate-50 active:scale-95 transition-all"
            >
              <RefreshCw size={14} className={refreshing ? 'animate-spin text-indigo-600' : 'text-slate-500'} />
              Refresh
            </Button>
          </div>
        </div>

        {/* Light KPI Metric Cards */}
        <div className="mt-5 grid grid-cols-2 sm:grid-cols-5 gap-3.5">
          {/* Mother Pipes to Cut */}
          <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-2xs">
            <div className="text-xs font-bold text-slate-700 uppercase tracking-wider">
              Mother Pipes to Cut
            </div>
            <div className="mt-2 flex items-baseline gap-1.5">
              <span className="font-mono text-2xl font-black text-slate-900">
                {totalAvailablePcs}
              </span>
              <span className="text-xs font-bold text-slate-600">PCS</span>
            </div>
            <div className="text-xs font-medium text-slate-500 mt-1">
              {fmt(totalAvailableMt, 2)} MT available
            </div>
          </div>

          {/* Cut Produced Today */}
          <div className="rounded-xl border border-sky-200 bg-gradient-to-br from-sky-50/50 to-white p-4 shadow-2xs">
            <div className="text-[11px] font-bold text-sky-800 uppercase tracking-wider">
              Cut Produced Today
            </div>
            <div className="mt-2 flex items-baseline gap-1.5">
              <span className="font-mono text-2xl font-black text-sky-950">
                {todayCutPcs}
              </span>
              <span className="text-xs font-bold text-sky-700">PCS</span>
            </div>
            <div className="text-[11px] font-medium text-sky-600 mt-1">
              {fmt(todayCutMt, 2)} MT logged today
            </div>
          </div>

          {/* Scrap Generated */}
          <div className="rounded-xl border border-amber-200 bg-gradient-to-br from-amber-50/50 to-white p-4 shadow-2xs">
            <div className="text-[11px] font-bold text-amber-800 uppercase tracking-wider">
              Scrap Generated (MT)
            </div>
            <div className="mt-2 flex items-baseline gap-1.5">
              <span className="font-mono text-2xl font-black text-amber-950">
                {fmt(todayScrapMt, 3)}
              </span>
              <span className="text-xs font-bold text-amber-700">MT</span>
            </div>
            <div className="text-[11px] font-medium text-amber-600 mt-1">
              {fmt(totalHistoryScrapMt, 2)} MT total scrap
            </div>
          </div>

          {/* Avg Cutting Yield */}
          <div className="rounded-xl border border-emerald-200 bg-gradient-to-br from-emerald-50/50 to-white p-4 shadow-2xs">
            <div className="text-[11px] font-bold text-emerald-800 uppercase tracking-wider">
              Avg Cutting Yield
            </div>
            <div className="mt-2 flex items-baseline gap-1.5">
              <span className="font-mono text-2xl font-black text-emerald-700">
                {avgYieldPct.toFixed(1)}%
              </span>
            </div>
            <div className="text-[11px] font-medium text-emerald-600 mt-1">
              High efficiency throughput
            </div>
          </div>

          {/* Next Stage Destination */}
          <div className="rounded-xl border border-purple-200 bg-gradient-to-br from-purple-50/50 to-white p-4 shadow-2xs">
            <div className="text-[11px] font-bold text-purple-800 uppercase tracking-wider">
              Next Destination
            </div>
            <div className="mt-2 flex items-center gap-1.5">
              <ArrowRight size={16} className="text-purple-600 shrink-0" />
              <span className="font-mono text-base sm:text-lg font-extrabold text-purple-950">
                VDI QC Check
              </span>
            </div>
            <div className="text-[11px] font-medium text-purple-600 mt-1">
              Gated quality inspection
            </div>
          </div>
        </div>
      </div>

      {/* Tabs & Search Controls */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex rounded-xl border border-slate-200 bg-white p-1 shadow-2xs">
          <button
            type="button"
            onClick={() => setActiveTab('queue')}
            className={`flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs font-bold transition-all ${
              activeTab === 'queue'
                ? 'bg-indigo-600 text-white shadow-2xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Scissors size={14} className="rotate-90" />
            Cutting Queue ({queueRows.length})
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('history')}
            className={`flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs font-bold transition-all ${
              activeTab === 'history'
                ? 'bg-indigo-600 text-white shadow-2xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <History size={14} />
            Cutting History ({historyEntries.length})
          </button>
        </div>

        <div className="relative w-full sm:w-72">
          <Search size={14} className="absolute left-3 top-2.5 text-slate-400" />
          <Input
            type="text"
            aria-label="Search work orders, lot numbers, customer, or grade"
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            placeholder="Search WO #, Lot No, Customer, Grade..."
            className="h-9 pl-9 text-xs"
          />
        </div>
      </div>

      {/* Tab 1: Cutting Queue */}
      {activeTab === 'queue' && (
        <div className="rounded-2xl border border-slate-200 bg-white shadow-2xs overflow-hidden">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 bg-slate-50 px-5 py-3.5">
            <div>
              <h3 className="text-xs font-bold text-slate-900 uppercase tracking-wider">
                Work Orders Ready for Cutting
              </h3>
              <p className="text-[11px] text-slate-500">
                Pipes processed from previous stage (Heat Treatment / Hollow HT / Rolling HTC OK).
              </p>
            </div>

            {/* Sub-tabs: All Cuts | Final Cuts | IP Cuts (Draw Prep) */}
            <div className="flex rounded-lg border border-slate-200 bg-white p-0.5 shadow-2xs">
              <button
                type="button"
                onClick={() => setCutCategoryTab('ALL')}
                className={`rounded-md px-2.5 py-1 text-xs font-bold transition-all ${
                  cutCategoryTab === 'ALL'
                    ? 'bg-slate-800 text-white shadow-2xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                All Cuts ({allCutCount})
              </button>
              <button
                type="button"
                onClick={() => setCutCategoryTab('FINAL')}
                className={`rounded-md px-2.5 py-1 text-xs font-bold transition-all ${
                  cutCategoryTab === 'FINAL'
                    ? 'bg-indigo-600 text-white shadow-2xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Final Cuts ({finalCutCount})
              </button>
              <button
                type="button"
                onClick={() => setCutCategoryTab('IP_CUT')}
                className={`flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-bold transition-all ${
                  cutCategoryTab === 'IP_CUT'
                    ? 'bg-amber-600 text-white shadow-2xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <span className="inline-block h-1.5 w-1.5 rounded-full bg-amber-400" />
                IP Cuts (Draw Prep) ({ipCutCount})
              </button>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-slate-100 bg-slate-50/70 text-[10px] font-bold text-slate-500 uppercase tracking-wider">
                <tr>
                  <th className="sticky left-0 top-0 z-20 bg-slate-50 py-3 px-4 border-r border-slate-200 shadow-[2px_0_4px_-2px_rgba(0,0,0,0.06)] min-w-[180px]">Work Order</th>
                  <th className="py-3 px-3">HT Lot No.</th>
                  <th className="py-3 px-3">Customer / Grade</th>
                  <th className="py-3 px-3">Pipe Size (OD × WT)</th>
                  <th className="py-3 px-3">Target Length (L1/L2)</th>
                  <th className="py-3 px-3">Feeder Source</th>
                  <th className="py-3 px-3 text-right">Available to Cut (Pcs)</th>
                  <th className="py-3 px-3 text-right">Available Meters</th>
                  <th className="py-3 px-3 text-right">Weight (MT)</th>
                  <th className="sticky right-0 top-0 z-20 bg-slate-50 py-3 px-4 text-center border-l border-slate-200 shadow-[-2px_0_4px_-2px_rgba(0,0,0,0.06)] min-w-[140px]">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 font-medium">
                {loading ? (
                  Array.from({ length: 4 }).map((_, i) => (
                    <tr key={i} className="animate-pulse border-b border-slate-100" aria-busy="true">
                      <td className="sticky left-0 z-10 bg-white py-3.5 px-4 border-r border-slate-200">
                        <div className="h-4 w-28 bg-slate-200 rounded" />
                        <div className="mt-1.5 h-3 w-16 bg-slate-100 rounded" />
                      </td>
                      <td className="py-3 px-3"><div className="h-5 w-20 bg-amber-100/70 rounded" /></td>
                      <td className="py-3 px-3"><div className="h-4 w-24 bg-slate-200 rounded" /><div className="mt-1.5 h-3 w-16 bg-slate-100 rounded" /></td>
                      <td className="py-3 px-3"><div className="h-4 w-20 bg-slate-200 rounded" /></td>
                      <td className="py-3 px-3"><div className="h-4 w-16 bg-slate-200 rounded" /></td>
                      <td className="py-3 px-3"><div className="h-4 w-24 bg-slate-100 rounded" /></td>
                      <td className="py-3 px-3 text-right"><div className="h-4 w-16 bg-indigo-100 rounded ml-auto" /></td>
                      <td className="py-3 px-3 text-right"><div className="h-4 w-14 bg-slate-200 rounded ml-auto" /></td>
                      <td className="py-3 px-3 text-right"><div className="h-4 w-14 bg-slate-200 rounded ml-auto" /></td>
                      <td className="sticky right-0 z-10 bg-white py-3 px-4 border-l border-slate-200 text-center">
                        <div className="h-8 w-24 bg-slate-200 rounded mx-auto" />
                      </td>
                    </tr>
                  ))
                ) : filteredQueue.length === 0 ? (
                  <tr>
                    <td colSpan={10} className="py-12 text-center text-slate-500">
                      <Scissors size={24} className="mx-auto mb-2 text-slate-300 rotate-90" />
                      <div className="font-semibold text-slate-700">
                        {searchTerm ? `No work orders match "${searchTerm}"` : 'No work orders currently awaiting cutting in the Band Saw queue.'}
                      </div>
                      {searchTerm && (
                        <div className="mt-3">
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => setSearchTerm('')}
                            className="text-xs h-8 border-slate-300"
                          >
                            Clear Search Filter
                          </Button>
                        </div>
                      )}
                    </td>
                  </tr>
                ) : (
                  filteredQueue.map((row) => {
                    const l1 = Number(row.l1 || 0);
                    const l2 = Number(row.l2 || 0);
                    const lenLabel = l1 > 0 && l2 > 0 ? `${l1}m - ${l2}m` : l1 > 0 ? `${l1}m` : '6.0m';

                    return (
                      <tr key={`${row.work_order_id}_${row.stage_code}`} className="group hover:bg-slate-50/70 transition-colors">
                        <td className="sticky left-0 z-10 bg-white group-hover:bg-slate-50 py-3.5 px-4 font-mono font-bold text-slate-900 border-r border-slate-200 shadow-[2px_0_4px_-2px_rgba(0,0,0,0.06)] min-w-[180px]">
                          <div className="flex items-center gap-1.5">
                            <span>WO #{row.work_order_no}</span>
                            {row.stage_code === 'IP_CUTTING' ? (
                              <span className="rounded-md bg-amber-100 border border-amber-300 px-1.5 py-0.5 text-[9.5px] font-bold text-amber-900 shadow-2xs">
                                IP CUT
                              </span>
                            ) : (
                              <span className="rounded-md bg-indigo-100 border border-indigo-300 px-1.5 py-0.5 text-[9.5px] font-bold text-indigo-900 shadow-2xs">
                                FINAL CUT
                              </span>
                            )}
                            {row.route_code && (
                              <span className="rounded-md bg-slate-100 px-1.5 py-0.5 text-[10px] font-semibold text-slate-600">
                                {row.route_code}
                              </span>
                            )}
                          </div>
                          {row.child_work_orders && row.child_work_orders.length > 0 && (
                            <div className="mt-1 inline-flex items-center gap-1 rounded bg-blue-50 border border-blue-200 px-1.5 py-0.5 text-[9.5px] font-bold text-blue-800">
                              <span>Campaign ({row.child_work_orders.length} Child WOs)</span>
                            </div>
                          )}
                        </td>
                        <td className="py-3 px-3">
                          {row.heat_lots && row.heat_lots.length > 1 ? (
                            <span className="inline-flex items-center px-2 py-0.5 rounded text-[11px] font-mono font-bold bg-amber-50 text-amber-900 border border-amber-300 shadow-2xs" title={row.heat_lots.map((l) => l.lot_no).join(', ')}>
                              {row.heat_lots.length} Lots
                            </span>
                          ) : row.heat_lot_no ? (
                            <span className="inline-flex items-center px-2 py-0.5 rounded text-[11px] font-mono font-bold bg-amber-50 text-amber-900 border border-amber-300 shadow-2xs">
                              {row.heat_lot_no}
                            </span>
                          ) : (
                            <span className="text-slate-400 font-mono text-xs">—</span>
                          )}
                        </td>
                        <td className="py-3 px-3 text-slate-700">
                          <div>{row.customer_name || 'Standard Order'}</div>
                          <div className="text-[11px] font-semibold text-slate-500">{row.specification || 'SAE-1018'}</div>
                        </td>
                        <td className="py-3 px-3 font-mono font-semibold text-slate-800">
                          {row.od} × {row.wl} mm
                        </td>
                        <td className="py-3 px-3 font-mono text-slate-700">
                          <div className="font-semibold">{lenLabel}</div>
                          {row.child_work_orders && row.child_work_orders.length > 0 && (
                            <div className="mt-0.5 space-y-0.5">
                              {row.child_work_orders.map((c: any, i: number) => {
                                const cL1 = Number(c.l1 || 0);
                                const cL2 = Number(c.l2 || 0);
                                const cStr = cL1 > 0 && cL2 > 0 ? (cL1 === cL2 ? `${cL1}m` : `${cL1}-${cL2}m`) : cL1 > 0 ? `${cL1}m` : '6.0m';
                                return (
                                  <div key={i} className="text-[10px] text-blue-700 font-mono flex items-center gap-1">
                                    <span className="text-slate-400">↳</span>
                                    <span>#{c.work_order_no}: {cStr}</span>
                                  </div>
                                );
                              })}
                            </div>
                          )}
                        </td>
                        <td className="py-3 px-3">
                          <span className="inline-flex rounded-md bg-slate-100 px-2 py-0.5 text-[10px] font-semibold text-slate-700">
                            {row.feeder_source_label || 'Heat Treatment Net OK'}
                          </span>
                        </td>
                        <td className="py-3 px-3 text-right font-mono tabular-nums tracking-tight font-bold text-indigo-700 text-sm">
                          {row.balance_to_make_pcs} PCS
                        </td>
                        <td className="py-3 px-3 text-right font-mono tabular-nums tracking-tight font-semibold text-slate-800">
                          {fmt(Number(row.balance_to_make_mtr || 0))} m
                        </td>
                        <td className="py-3 px-3 text-right font-mono tabular-nums tracking-tight text-slate-700">
                          {fmt(Number(row.balance_to_make_mt || 0), 3)} MT
                        </td>
                        <td className="sticky right-0 z-10 bg-white group-hover:bg-slate-50 py-3 px-4 text-center border-l border-slate-200 shadow-[-2px_0_4px_-2px_rgba(0,0,0,0.06)] min-w-[140px]">
                          {canOperateBandSaw ? (
                            <Button
                              size="sm"
                              onClick={() => handleOpenCutModal(row)}
                              className={`h-8 min-h-[34px] sm:min-h-[32px] gap-1.5 text-white font-semibold text-xs shadow-2xs touch-manipulation active:scale-95 transition-all ${
                                row.stage_code === 'IP_CUTTING'
                                  ? 'bg-amber-600 hover:bg-amber-700'
                                  : 'bg-indigo-600 hover:bg-indigo-700'
                              }`}
                            >
                              <Scissors size={13} className="rotate-90" />
                              {row.stage_code === 'IP_CUTTING' ? 'Record IP Cut' : 'Record Final Cut'}
                            </Button>
                          ) : (
                            <span className="text-[11px] font-medium text-slate-400 italic">View Only</span>
                          )}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Tab 2: Cutting History */}
      {activeTab === 'history' && (
        <div className="rounded-2xl border border-slate-200 bg-white shadow-2xs overflow-hidden">
          <div className="flex items-center justify-between border-b border-slate-100 bg-slate-50 px-5 py-3.5">
            <div>
              <h3 className="text-xs font-bold text-slate-900 uppercase tracking-wider">
                Band Saw Cutting Transaction Log
              </h3>
              <p className="text-[11px] text-slate-500">
                Historical records of multi-length cutting batches with output piece breakdowns.
              </p>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-slate-100 bg-slate-50/70 text-[10px] font-bold text-slate-500 uppercase tracking-wider">
                <tr>
                  <th className="py-3 px-4">Date</th>
                  <th className="py-3 px-3">Work Order</th>
                  <th className="py-3 px-3">HT / Lot No</th>
                  <th className="py-3 px-3">Pipe Size</th>
                  <th className="py-3 px-4">Multi-Length Cut Breakdown</th>
                  <th className="py-3 px-3 text-right">Total Net Cuts (Pcs)</th>
                  <th className="py-3 px-3 text-right">Net Length (Mtr)</th>
                  <th className="py-3 px-3 text-right">Weight (MT)</th>
                  <th className="py-3 px-3 text-center">Yield %</th>
                  <th className="py-3 px-3 text-left">Operator</th>
                  <th className="py-3 px-4 text-center">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 font-medium">
                {filteredHistory.length === 0 ? (
                  <tr>
                    <td colSpan={11} className="py-12 text-center text-slate-500">
                      No cutting history records found.
                    </td>
                  </tr>
                ) : (
                  filteredHistory.map((entry) => {
                    const { cuts, yieldPct, offcutMtr, scrapMtr, scrapMt, scrapPct, motherPcs } =
                      extractBandSawCutsFromRemarks(entry.remarks);
                    const netPcs =
                      cuts?.reduce((s, c) => s + Number(c.pcs || 0), 0) ||
                      (entry.avg_length && entry.output_mtr ? Math.round(entry.output_mtr / entry.avg_length) : 0);

                    // Compute true prime cut meters from cuts breakdown when available
                    const primeCutMtrFromCuts = cuts && cuts.length > 0
                      ? cuts
                          .filter((c) => (c.cat as any) === 'PRIME' || !c.cat || (c.cat as any) === 'SECONDARY')
                          .reduce((sum, c) => sum + Number((c.len * c.pcs).toFixed(2)), 0)
                      : null;

                    const displayMtr = primeCutMtrFromCuts !== null
                      ? primeCutMtrFromCuts
                      : Number(entry.output_mtr || 0);

                    const entryMt = mtFromMtr(
                      displayMtr,
                      Number(entry.od || 0),
                      Number(entry.wl || 0)
                    );

                    const displayYield = yieldPct !== null && yieldPct !== undefined && !isNaN(Number(yieldPct))
                      ? Number(yieldPct)
                      : (() => {
                          const inMtr = Number(entry.input_mtr || 0);
                          if (inMtr > 0) return Number(((displayMtr / inMtr) * 100).toFixed(1));
                          return 100.0;
                        })();

                    return (
                      <tr key={entry.id} className="hover:bg-slate-50/70 transition-colors">
                        <td className="py-3 px-4 font-mono text-slate-600">{entry.process_date}</td>
                        <td className="py-3 px-3 font-mono font-bold text-slate-900">
                          <div className="flex items-center gap-1.5">
                            <span>WO #{entry.work_order_no}</span>
                            {entry.stage_code === 'IP_CUTTING' && (
                              <span className="rounded-md bg-amber-100 border border-amber-300 px-1.5 py-0.5 text-[9px] font-bold text-amber-900 shadow-2xs">
                                IP CUT
                              </span>
                            )}
                          </div>
                          <div className="text-[10px] font-normal text-slate-500">
                            {entry.customer_name || 'Standard'}
                            {entry.l1 ? (
                              <span className="ml-1.5 font-mono text-amber-700 font-medium">
                                (L: {entry.l1}{entry.l2 ? `-${entry.l2}` : ''}m)
                              </span>
                            ) : entry.avg_length ? (
                              <span className="ml-1.5 font-mono text-amber-700 font-medium">
                                (L: {entry.avg_length}m)
                              </span>
                            ) : null}
                          </div>
                          {(entry.specification || entry.grade) && (
                            <div className="mt-0.5">
                              <span className="inline-block px-1.5 py-0.5 rounded text-[10px] font-semibold bg-slate-100 text-slate-700 border border-slate-200">
                                {normalizeGrade(entry.specification || entry.grade)}
                              </span>
                            </div>
                          )}
                        </td>
                        <td className="py-3 px-3 font-mono">
                          {entry.heat_lot_no ? (
                            <span className="inline-flex items-center px-2 py-0.5 rounded text-[11px] font-mono font-bold bg-amber-50 text-amber-900 border border-amber-300 shadow-2xs">
                              {entry.heat_lot_no}
                            </span>
                          ) : (
                            <span className="text-slate-400 text-xs">—</span>
                          )}
                        </td>
                        <td className="py-3 px-3 font-mono text-slate-800">
                          {entry.od} × {entry.wl} mm
                        </td>
                        <td className="py-3 px-4">
                          <div className="space-y-1">
                            {motherPcs && motherPcs > 0 ? (
                              <div className="text-[10px] font-semibold text-slate-500 flex items-center gap-1">
                                <span className="text-slate-400">Mother In:</span>
                                <span className="font-mono text-slate-800 font-bold">{motherPcs} PCS</span>
                                {entry.input_mtr ? (
                                  <span className="font-mono text-slate-500">({fmt(Number(entry.input_mtr))}m)</span>
                                ) : null}
                              </div>
                            ) : null}
                            {cuts && cuts.length > 0 ? (
                              <div className="flex flex-wrap gap-1.5 items-center">
                                {cuts.map((c, i) => (
                                  <span
                                    key={i}
                                    className="inline-flex items-center gap-1 rounded-md bg-indigo-50 border border-indigo-200 px-2 py-0.5 font-mono text-[11px] font-semibold text-indigo-800"
                                  >
                                    {c.pcs} pcs @ {c.len}m
                                    {c.cat && c.cat !== 'PRIME' && (
                                      <span className="text-[9px] text-indigo-500 font-normal">({c.cat})</span>
                                    )}
                                  </span>
                                ))}
                                {offcutMtr && offcutMtr > 0 ? (
                                  <span className="inline-flex items-center rounded-md bg-blue-50 border border-blue-200 px-1.5 py-0.5 font-mono text-[10px] font-medium text-blue-800">
                                    Offcut: {fmt(offcutMtr, 'm')}
                                  </span>
                                ) : null}
                                {scrapMt && scrapMt > 0 ? (
                                  <span className="inline-flex items-center rounded-md bg-amber-50 border border-amber-200 px-1.5 py-0.5 font-mono text-[10px] font-bold text-amber-900">
                                    Scrap: {fmt(scrapMt, 3)} MT {scrapPct ? `(${scrapPct}%)` : ''}
                                  </span>
                                ) : scrapMtr && scrapMtr > 0 ? (
                                  <span className="inline-flex items-center rounded-md bg-amber-50 border border-amber-200 px-1.5 py-0.5 font-mono text-[10px] font-bold text-amber-900">
                                    Scrap: {fmt(scrapMtr, 'm')}
                                  </span>
                                ) : null}
                                {(Number(entry.rejection_mtr || 0) > 0 || Number(entry.rejection_pcs || 0) > 0) && (
                                  <span className="inline-flex items-center rounded-md bg-rose-50 border border-rose-200 px-1.5 py-0.5 font-mono text-[10px] font-bold text-rose-800">
                                    Defect Rej: {entry.rejection_pcs || 0} pcs ({fmt(Number(entry.rejection_mtr || 0), 'm')})
                                  </span>
                                )}
                              </div>
                            ) : (
                              <span className="text-slate-400 font-mono text-xs">
                                {fmt(entry.output_mtr, 'm')} ({netPcs} pcs)
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="py-3 px-3 text-right font-mono tabular-nums tracking-tight font-bold text-indigo-700 text-sm">
                          {netPcs} PCS
                        </td>
                        <td className="py-3 px-3 text-right font-mono tabular-nums tracking-tight font-semibold text-slate-800">
                          {fmt(displayMtr)} m
                        </td>
                        <td className="py-3 px-3 text-right font-mono tabular-nums tracking-tight text-slate-700">
                          {fmt(entryMt, 3)} MT
                        </td>
                        <td className="py-3 px-3 text-center">
                          <span
                            className={`inline-block rounded-full px-2 py-0.5 font-mono text-[10px] font-bold ${
                              displayYield >= 90
                                ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                                : displayYield >= 70
                                ? 'bg-amber-50 text-amber-700 border border-amber-200'
                                : 'bg-rose-50 text-rose-700 border border-rose-200'
                            }`}
                          >
                            {displayYield.toFixed(1)}%
                          </span>
                        </td>
                        <td className="py-3 px-3">
                          {entry.operator_name ? (
                            <span className="inline-flex items-center gap-1 rounded-md bg-emerald-50 border border-emerald-200/80 px-2 py-0.5 text-[11px] font-semibold text-emerald-800 shadow-2xs">
                              <span className="h-1.5 w-1.5 rounded-full bg-emerald-500 shrink-0" />
                              {entry.operator_name}
                            </span>
                          ) : (
                            <span className="text-[11px] text-slate-400 font-medium italic">Unassigned</span>
                          )}
                        </td>
                        <td className="py-3 px-4 text-center">
                          {canOperateBandSaw ? (
                            <div className="flex items-center justify-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => setEditingEntry(entry)}
                                aria-label={`Edit cut entry for ${entry.work_order_no || 'entry'}`}
                                title="Edit cut entry"
                                className="inline-flex h-8 w-8 sm:h-9 sm:w-9 items-center justify-center rounded-md border border-slate-200 bg-white text-slate-700 hover:bg-slate-100 hover:text-slate-900 transition-colors shadow-2xs focus-visible:ring-2 focus-visible:ring-blue-500"
                              >
                                <Edit2 size={14} />
                              </button>
                              {(currentUser?.group === 'admin' ||
                                currentUser?.group === 'super_user' ||
                                currentUser?.role === 'admin') && (
                                <button
                                  type="button"
                                  onClick={() => setDeletingEntry(entry)}
                                  aria-label={`Delete cut entry for ${entry.work_order_no || 'entry'}`}
                                  title="Delete entry"
                                  className="inline-flex h-8 w-8 sm:h-9 sm:w-9 items-center justify-center rounded-md border border-slate-200 bg-white text-rose-600 hover:bg-rose-50 hover:text-rose-800 hover:border-rose-300 transition-colors shadow-2xs focus-visible:ring-2 focus-visible:ring-rose-500"
                                >
                                  <Trash2 size={14} />
                                </button>
                              )}
                            </div>
                          ) : (
                            <span className="text-slate-300">—</span>
                          )}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Cutting Modal */}
      {selectedRowForCut && modalOpen && (
        <BandSawCuttingModal
          row={selectedRowForCut}
          isOpen={modalOpen}
          onClose={() => {
            setModalOpen(false);
            setSelectedRowForCut(null);
          }}
          onSuccess={fetchData}
        />
      )}

      {/* Edit Cut Entry Modal */}
      {editingEntry && (
        <BandSawEditModal
          entry={editingEntry}
          queueRow={queueRows.find((q) => q.work_order_no === editingEntry.work_order_no) || null}
          isOpen={!!editingEntry}
          onClose={() => setEditingEntry(null)}
          onSuccess={fetchData}
        />
      )}

      {/* Delete Confirmation Modal */}
      {deletingEntry && (
        <DeleteEntryModal
          targetEntry={deletingEntry}
          onClose={() => setDeletingEntry(null)}
          onConfirm={handleDeleteEntry}
          delCheck={{ allowed: true }}
          isAdmin={currentUser?.group === 'admin' || currentUser?.role === 'admin'}
          isSuperUser={currentUser?.group === 'super_user'}
          workCenter="BAND_SAW"
          busy={isDeleting}
        />
      )}
    </div>
  );
}
