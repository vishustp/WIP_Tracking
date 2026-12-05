import { useEffect, useState, useCallback } from "react";
import { createClient } from "@/lib/supabase/client";
import { ProductionEntry } from "@/types";
import { extractPcsFromRemarks, mtFromMtr } from "@/lib/productionUtils";

export function useHistory(
  search: string,
  entryStage: string,
  entryRoute: string,
  fromDate: string,
  toDate: string,
  includeClosed = false
) {
  const [entries, setEntries] = useState<ProductionEntry[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [debouncedSearch, setDebouncedSearch] = useState(search);

  useEffect(() => {
    const handler = setTimeout(() => {
      setDebouncedSearch(search);
    }, 300);
    return () => clearTimeout(handler);
  }, [search]);

  const loadEntries = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const supabase = createClient();
      const { data: closedRows } = !includeClosed
        ? await supabase
            .from("audit_log")
            .select("record_id, new_value")
            .eq("entity", "work_orders_archive")
            .eq("action", "CLOSED")
        : { data: [] };

      const closedWoIds = new Set<string>();
      const closedWoNos = new Set<string>();
      (closedRows || []).forEach((c: any) => {
        if (c.record_id) closedWoIds.add(c.record_id);
        const woNo = c.new_value?.work_order_no;
        if (woNo) closedWoNos.add(String(woNo).trim().toLowerCase());
      });

      let { data, error: rpcError } = await supabase.rpc(
        "get_production_entries",
        {
          p_search: debouncedSearch.trim() || null,
          p_stage_code: entryStage || null,
          p_route_code: entryRoute || null,
          p_from_date: fromDate || null,
          p_to_date: toDate || null,
          p_limit: 2000,
          p_offset: 0,
        }
      );

      // If search yielded no direct results, check if the search term matches a Rolling Plan No (e.g. "Plan 01")
      if ((!data || (data as any[]).length === 0) && debouncedSearch.trim()) {
        const { data: matchedPlans } = await supabase
          .from("rolling_plans")
          .select("work_order_id, plan_no, status")
          .or(`plan_no.ilike.%${debouncedSearch.trim()}%,status.ilike.%${debouncedSearch.trim()}%`);

        if (matchedPlans && matchedPlans.length > 0) {
          const matchedWoIds = new Set<string>();
          matchedPlans.forEach((mp: any) => {
            if (mp.work_order_id) matchedWoIds.add(mp.work_order_id);
            try {
              const meta = typeof mp.status === "string" ? JSON.parse(mp.status) : mp.status;
              if (Array.isArray(meta?.child_work_orders)) {
                meta.child_work_orders.forEach((c: any) => {
                  const cId = c.work_order_id || c.id;
                  if (cId) matchedWoIds.add(cId);
                });
              }
            } catch {}
          });

          if (matchedWoIds.size > 0) {
            const { data: fallbackData } = await supabase.rpc(
              "get_production_entries",
              {
                p_search: null,
                p_stage_code: entryStage || null,
                p_route_code: entryRoute || null,
                p_from_date: fromDate || null,
                p_to_date: toDate || null,
                p_limit: 2000,
                p_offset: 0,
              }
            );
            if (fallbackData) {
              const { data: woRows } = await supabase
                .from("work_orders")
                .select("id, work_order_no")
                .in("id", Array.from(matchedWoIds));
              const matchingWoNos = new Set((woRows || []).map((w: any) => w.work_order_no));
              data = (fallbackData as any[]).filter((e: any) => matchingWoNos.has(e.work_order_no));
            }
          }
        }
      }

      if (rpcError && (!data || (data as any[]).length === 0)) {
        setEntries([]);
        setError(rpcError.message);
        return;
      }

      const rawList = (data as ProductionEntry[]) || [];
      if (rawList.length === 0) {
        setEntries([]);
        return;
      }

      // Collect unique work order numbers to fetch their rolling plans and accurate stage lengths
      const woNos = Array.from(new Set(rawList.map((e: ProductionEntry) => e.work_order_no).filter(Boolean)));
      const entryIds = rawList.map((e) => e.id).filter(Boolean);

      const [{ data: woData }, { data: logDetails }, { data: rpData }, { data: appUsersData }, { data: profilesData }] = await Promise.all([
        supabase
          .from("work_orders")
          .select("id, work_order_no, ordered_qty_mtr, ordered_qty_pcs, l1, l2")
          .in("work_order_no", woNos),
        supabase
          .from("production_logs")
          .select("id, rolling_plan_id, work_order_id, created_at, process_date, created_by")
          .in("id", entryIds),
        supabase
          .from("rolling_plans")
          .select("id, plan_no, work_order_id, mh_od, mh_wt, mh_l1, mh_l2, status, created_at")
          .not("status", "is", null),
        supabase
          .from("app_users")
          .select("auth_user_id, employee_name, email, role, department"),
        supabase
          .from("profiles")
          .select("id, full_name, role"),
      ]);

      const woMap = new Map<string, any>();
      ((woData as any[]) || []).forEach((w: any) => {
        woMap.set(w.work_order_no, w);
      });

      const logMap = new Map<string, any>();
      ((logDetails as any[]) || []).forEach((l: any) => {
        logMap.set(l.id, l);
      });

      const userMap = new Map<string, { name: string; email: string; role: string; dept?: string }>();
      ((appUsersData as any[]) || []).forEach((u: any) => {
        const info = {
          name: u.employee_name || u.name || u.email?.split('@')[0] || 'User',
          email: u.email,
          role: u.role,
          dept: u.department,
        };
        if (u.auth_user_id) userMap.set(u.auth_user_id, info);
        if (u.id) userMap.set(u.id, info);
      });
      ((profilesData as any[]) || []).forEach((p: any) => {
        if (p.id && !userMap.has(p.id)) {
          userMap.set(p.id, {
            name: p.full_name || 'User',
            email: '',
            role: p.role || 'Operator',
          });
        }
      });

      // Build structured plan maps: by plan ID and by work order ID (chronological)
      const planByIdMap = new Map<string, any>();
      const plansByWoMap = new Map<string, any[]>();
      const planMhMap = new Map<string, { mh_od: number; mh_wt: number; mh_l1?: number; mh_l2?: number }>();

      ((rpData as any[]) || []).forEach((rp: any) => {
        const l1 = Number(rp.mh_l1 || 0);
        const l2 = Number(rp.mh_l2 || 0);
        const avg = l1 > 0 && l2 > 0 ? (l1 + l2) / 2 : l1 > 0 ? l1 : l2;
        let planNo = rp.plan_no ? String(rp.plan_no).trim() : '';
        let revisionNo = 0;
        let childIds: string[] = [];
        let mhOd = Number(rp.mh_od || 0);
        let mhWt = Number(rp.mh_wt || 0);

        if (rp.status) {
          try {
            const meta = typeof rp.status === "string" ? JSON.parse(rp.status) : rp.status;
            if (meta?.campaign_plan_no) planNo = String(meta.campaign_plan_no).trim();
            else if (meta?.master_plan_no) planNo = String(meta.master_plan_no).trim();
            else if (meta?.plan_no) planNo = String(meta.plan_no).trim();
            if (meta?.revision_no) revisionNo = Number(meta.revision_no) || 0;
            if (!mhOd) mhOd = Number(meta?.mh_od || meta?.cust_od || meta?.sm?.cust_od || meta?.sizing_mill?.cust_od || 0);
            if (!mhWt) mhWt = Number(meta?.mh_wt || meta?.cust_wt || meta?.sm?.rolling_wt || meta?.sm?.cust_wt || meta?.sizing_mill?.rolling_wt || 0);
            if (Array.isArray(meta?.child_work_orders)) {
              childIds = meta.child_work_orders.map((c: any) => c.work_order_id || c.id).filter(Boolean);
              meta.child_work_orders.forEach((c: any) => {
                if (c.work_order_no && mhOd > 0 && mhWt > 0) {
                  planMhMap.set(String(c.work_order_no).trim(), { mh_od: mhOd, mh_wt: mhWt, mh_l1: l1, mh_l2: l2 });
                }
              });
            }
          } catch {}
        }

        if (mhOd > 0 && mhWt > 0) {
          if (rp.work_order_id) planMhMap.set(rp.work_order_id, { mh_od: mhOd, mh_wt: mhWt, mh_l1: l1, mh_l2: l2 });
          for (const cId of childIds) {
            planMhMap.set(cId, { mh_od: mhOd, mh_wt: mhWt, mh_l1: l1, mh_l2: l2 });
          }
        }

        const planObj = {
          id: rp.id,
          work_order_id: rp.work_order_id,
          child_work_order_ids: childIds,
          plan_no: planNo || undefined,
          revision_no: revisionNo || undefined,
          mh_od: mhOd || undefined,
          mh_wt: mhWt || undefined,
          mh_l1: l1,
          mh_l2: l2,
          mh_avg_length: avg,
          created_at: rp.created_at,
        };

        planByIdMap.set(rp.id, planObj);

        if (rp.work_order_id) {
          const list = plansByWoMap.get(rp.work_order_id) || [];
          list.push(planObj);
          plansByWoMap.set(rp.work_order_id, list);
        }

        for (const cId of childIds) {
          const list = plansByWoMap.get(cId) || [];
          list.push(planObj);
          plansByWoMap.set(cId, list);
        }
      });

      // Enrich entries with stage-aware pieces, mother hollow dimensions, and accurate MT
      const enrichedEntries: ProductionEntry[] = rawList.map((entry: ProductionEntry) => {
        const logRow = logMap.get(entry.id);
        const wo = woMap.get(entry.work_order_no);
        const targetWoId = logRow?.work_order_id || entry.work_order_id || wo?.id;

        // Resolve the EXACT rolling plan for this specific log entry
        let plan: any = null;
        if (logRow?.rolling_plan_id && planByIdMap.has(logRow.rolling_plan_id)) {
          plan = planByIdMap.get(logRow.rolling_plan_id);
        } else if (targetWoId && plansByWoMap.has(targetWoId)) {
          const woPlans = plansByWoMap.get(targetWoId) || [];
          if (woPlans.length === 1) {
            plan = woPlans[0];
          } else if (woPlans.length > 1) {
            const logTime = new Date(logRow?.created_at || entry.created_at || entry.process_date || 0).getTime();
            const sorted = [...woPlans].sort(
              (a, b) => new Date(a.created_at || 0).getTime() - new Date(b.created_at || 0).getTime()
            );
            let matched = sorted[0];
            for (const p of sorted) {
              if (new Date(p.created_at || 0).getTime() <= logTime) {
                matched = p;
              }
            }
            plan = matched;
          }
        }

        const effectiveWoId = targetWoId || wo?.id;
        const isMhStage = entry.stage_code === "HOT_ROLLING" || entry.stage_code === "ROLLING" || entry.stage_code === "HOLLOW_HEAT_TREATMENT";
        const mhInfo = plan?.mh_od ? plan : (effectiveWoId ? planMhMap.get(effectiveWoId) : null) || (entry.work_order_no ? planMhMap.get(String(entry.work_order_no).trim()) : null);

        const mhLen = Number(plan?.mh_avg_length || plan?.mh_l1 || mhInfo?.mh_l1 || 0);
        const woAvg = Number(
          (wo?.l1 && wo?.l2 ? (Number(wo.l1) + Number(wo.l2)) / 2 : (wo?.l1 || wo?.l2)) ||
          entry.avg_length ||
          (Number(wo?.ordered_qty_mtr || 0) > 0 && Number(wo?.ordered_qty_pcs || 0) > 0
            ? Number(wo.ordered_qty_mtr) / Number(wo.ordered_qty_pcs)
            : 6.0)
        );

        const effectiveLen = isMhStage && mhLen > 0 ? mhLen : woAvg > 0 ? woAvg : 6.0;

        const outMtr = Number(entry.output_mtr || 0);
        const inMtr = Number(entry.input_mtr || 0);
        const rejMtr = Number(entry.rejection_mtr || 0);
        const htcMtr = Number(entry.htc_ok_mtr || 0);

        const { pcs: parsedPcs, rejPcs: parsedRejPcs, cleanRemarks } = extractPcsFromRemarks(entry.remarks);

        // If exact piece count was encoded in remarks, respect it directly unless corrupted by final-length bug on MH stages!
        const outputPcs =
          parsedPcs != null
            ? (isMhStage && mhLen > 0 && Math.abs(outMtr - parsedPcs * mhLen) > 2
                ? Math.round(outMtr / mhLen)
                : parsedPcs)
            : isMhStage && mhLen > 0
            ? Math.round(outMtr / mhLen)
            : entry.output_pcs != null && Number(entry.output_pcs) > 0
            ? Math.round(Number(entry.output_pcs))
            : Math.round(outMtr / effectiveLen);

        const inputPcs =
          isMhStage && mhLen > 0
            ? Math.round(inMtr / mhLen)
            : entry.input_pcs != null && Number(entry.input_pcs) > 0
            ? Math.round(Number(entry.input_pcs))
            : Math.round(inMtr / effectiveLen);

        const rejectionPcs =
          parsedRejPcs != null
            ? (isMhStage && mhLen > 0 && Math.abs(rejMtr - parsedRejPcs * mhLen) > 2
                ? Math.round(rejMtr / mhLen)
                : parsedRejPcs)
            : isMhStage && mhLen > 0
            ? Math.round(rejMtr / mhLen)
            : entry.rejection_pcs != null && Number(entry.rejection_pcs) > 0
            ? Math.round(Number(entry.rejection_pcs))
            : Math.round(rejMtr / effectiveLen);

        const htcOkPcs =
          entry.stage_code === 'ROLLING'
            ? Math.max(
                0,
                entry.htc_ok_pcs != null && Number(entry.htc_ok_pcs) > 0
                  ? Math.min(outputPcs, Math.round(Number(entry.htc_ok_pcs)))
                  : outputPcs - rejectionPcs
              )
            : 0;

        const htcOkMtr =
          entry.stage_code === 'ROLLING'
            ? Math.min(outMtr, htcMtr > 0 ? htcMtr : Math.max(0, outMtr - rejMtr))
            : 0;

        const effOd = isMhStage && mhInfo?.mh_od ? Number(mhInfo.mh_od) : Number(entry.od || wo?.size_od || 0);
        const effWt = isMhStage && mhInfo?.mh_wt ? Number(mhInfo.mh_wt) : Number(entry.wl || wo?.size_wt || 0);

        const outMt = isMhStage && effOd > 0 && effWt > 0 ? mtFromMtr(outMtr, effOd, effWt) : (Number(entry.output_mt || 0) > 0 ? Number(entry.output_mt) : mtFromMtr(outMtr, effOd, effWt));
        const inMt = isMhStage && effOd > 0 && effWt > 0 ? mtFromMtr(inMtr, effOd, effWt) : (Number(entry.input_mt || 0) > 0 ? Number(entry.input_mt) : mtFromMtr(inMtr, effOd, effWt));
        const rejMt = mtFromMtr(rejMtr, effOd, effWt);
        const htcOkMt = isMhStage ? mtFromMtr(htcOkMtr, effOd, effWt) : 0;

        const createdById = logRow?.created_by || entry.created_by || null;
        const userDetail = createdById ? userMap.get(createdById) : null;
        const operatorName = userDetail?.name || null;
        const operatorRole = userDetail?.role || null;

        return {
          ...entry,
          od: effOd,
          wl: effWt,
          avg_length: isMhStage && mhLen > 0 ? mhLen : (effectiveLen > 0 ? effectiveLen : entry.avg_length),
          l1: isMhStage && plan?.mh_l1 ? plan.mh_l1 : entry.l1,
          l2: isMhStage && plan?.mh_l2 ? plan.mh_l2 : entry.l2,
          rolling_plan_id: plan?.id || logRow?.rolling_plan_id,
          plan_no: plan?.plan_no,
          revision_no: plan?.revision_no,
          remarks: entry.remarks,
          clean_remarks: cleanRemarks,
          mh_avg_length: mhLen > 0 ? mhLen : undefined,
          mh_od: effOd,
          mh_wt: effWt,
          mh_l1: plan?.mh_l1,
          mh_l2: plan?.mh_l2,
          output_pcs: outputPcs,
          input_pcs: inputPcs,
          rejection_pcs: rejectionPcs,
          htc_ok_pcs: htcOkPcs,
          htc_ok_mtr: htcOkMtr,
          output_mt: outMt,
          input_mt: inMt,
          rejection_mt: rejMt,
          htc_ok_mt: htcOkMt,
          created_by: createdById,
          operator_name: operatorName,
          operator_role: operatorRole,
        };
      });

      const visibleEntries =
        !includeClosed && (closedWoIds.size > 0 || closedWoNos.size > 0)
          ? enrichedEntries.filter((e: any) => {
              if (e.work_order_id && closedWoIds.has(e.work_order_id)) return false;
              if (e.work_order_no && closedWoNos.has(String(e.work_order_no).trim().toLowerCase())) return false;
              return true;
            })
          : enrichedEntries;

      setEntries(visibleEntries);
    } catch (err: any) {
      setError(err?.message || "Failed to load history entries");
    } finally {
      setLoading(false);
    }
  }, [debouncedSearch, entryStage, entryRoute, fromDate, toDate, includeClosed]);

  useEffect(() => {
    loadEntries();
  }, [loadEntries]);

  return { entries, loading, error, reload: loadEntries };
}
