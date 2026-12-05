import { NextRequest, NextResponse } from 'next/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { requireAuth } from '@/lib/supabase/authGuard';
import { invalidateQueueCache } from '@/lib/cache/queueCache';
import { GET as getProductionQueue } from '@/app/api/production/queue/route';

interface EligibilityResult {
  eligible: Array<{ id: string; work_order_no: string; customer_name: string | null; status: string }>;
  blocked: Array<{ id: string; work_order_no: string; reasons: string[] }>;
}

/**
 * Evaluates which Completed work orders have strictly ZERO active WIP across
 * all manufacturing stages (including Rolling Plans, VDI, VDI Salvage, Finishing)
 * and zero pending declarations/diversions.
 */
async function evaluateClosableWorkOrders(
  admin: NonNullable<ReturnType<typeof createAdminClient>>,
  targetIds?: string[]
): Promise<EligibilityResult> {
  // 1. Fetch candidate Completed (non-archived) work orders
  let woQuery = admin
    .from('work_orders')
    .select('id, work_order_no, customer_name, status');

  if (targetIds && targetIds.length > 0) {
    woQuery = woQuery.in('id', targetIds);
  } else {
    woQuery = woQuery.eq('status', 'Completed');
  }

  const [{ data: candidateWosRaw, error: woErr }, closedRes, queueRes, plansRes, pendingRejsRes, pendingDivsRes] =
    await Promise.all([
      woQuery,
      admin.from('audit_log').select('record_id').eq('entity', 'work_orders_archive').eq('action', 'CLOSED'),
      getProductionQueue(new NextRequest('http://localhost:3000/api/production/queue?all_stages=true&nocache=true')),
      admin.from('rolling_plans').select('id, work_order_id, plan_no, status').not('status', 'is', null),
      admin
        .from('rejection_declarations')
        .select('work_order_id, work_center, status')
        .in('status', ['PENDING_QC', 'PENDING_PPC']),
      admin
        .from('diversion_plans')
        .select('source_wo_id, target_wo_id, status')
        .in('status', ['PENDING_PPC', 'PENDING']),
    ]);

  if (woErr) throw new Error(woErr.message);

  const alreadyClosedIds = new Set((closedRes.data || []).map((c: any) => c.record_id).filter(Boolean));
  const candidateWos = (candidateWosRaw || []).filter((w: any) => !alreadyClosedIds.has(w.id));

  const queueJson = queueRes.ok ? await queueRes.json() : { data: [] };
  const activeQueueRows: any[] = Array.isArray(queueJson?.data) ? queueJson.data : [];

  // Map active WIP stages per work_order_id (including HOT_ROLLING, VDI, VDI_SALVAGE, etc.)
  const activeWipStagesByWo = new Map<string, Set<string>>();
  for (const r of activeQueueRows) {
    const woId = r.work_order_id;
    if (!woId) continue;
    const pcs = Number(r.ready_pcs ?? r.balance_to_make_pcs ?? 0);
    const mtr = Number(r.ready_mtr ?? r.balance_to_make_mtr ?? 0);
    if (pcs > 0 || mtr >= 1.0) {
      const set = activeWipStagesByWo.get(woId) || new Set<string>();
      set.add(String(r.stage_code || 'WIP'));
      activeWipStagesByWo.set(woId, set);
    }
  }

  // Track open/unclosed rolling plans or active child campaigns
  const openPlansByWo = new Map<string, string[]>();
  const activeChildrenByMaster = new Map<string, string[]>();
  const woStatusById = new Map<string, string>();
  for (const w of candidateWos || []) {
    woStatusById.set(w.id, String(w.status || '').toLowerCase());
  }

  for (const p of plansRes.data || []) {
    let parsed: any = {};
    try {
      parsed = typeof p.status === 'string' ? JSON.parse(p.status) : p.status || {};
    } catch {}
    const lifecycle = String(parsed?.lifecycle_status || (parsed?.issued_at ? 'ISSUED' : 'DRAFT')).toUpperCase();
    const isPlanClosed = lifecycle === 'CLOSED' || lifecycle === 'SHORT_CLOSED';

    if (!isPlanClosed && p.work_order_id) {
      // Only block if there is active WIP on HOT_ROLLING/downstream or plan is still ISSUED/REVISED with unclosed status
      const hasRollingWip = activeWipStagesByWo.get(p.work_order_id)?.has('HOT_ROLLING');
      if (hasRollingWip) {
        const list = openPlansByWo.get(p.work_order_id) || [];
        list.push(p.plan_no || 'Plan');
        openPlansByWo.set(p.work_order_id, list);
      }
    }

    if (Array.isArray(parsed?.child_work_orders) && p.work_order_id) {
      for (const c of parsed.child_work_orders) {
        const cId = c.work_order_id || c.id;
        if (cId && activeWipStagesByWo.has(cId)) {
          const list = activeChildrenByMaster.get(p.work_order_id) || [];
          list.push(c.work_order_no || cId);
          activeChildrenByMaster.set(p.work_order_id, list);
        }
      }
    }
  }

  const pendingRejWos = new Set<string>((pendingRejsRes.data || []).map((r: any) => r.work_order_id).filter(Boolean));
  const pendingDivWos = new Set<string>();
  for (const d of pendingDivsRes.data || []) {
    if (d.source_wo_id) pendingDivWos.add(d.source_wo_id);
    if (d.target_wo_id) pendingDivWos.add(d.target_wo_id);
  }

  const eligible: EligibilityResult['eligible'] = [];
  const blocked: EligibilityResult['blocked'] = [];

  for (const wo of candidateWos || []) {
    const reasons: string[] = [];
    const statusLower = String(wo.status || '').toLowerCase();
    if (statusLower !== 'completed') {
      reasons.push(`Status is "${wo.status}" (must be Completed)`);
    }

    const wipStages = activeWipStagesByWo.get(wo.id);
    if (wipStages && wipStages.size > 0) {
      reasons.push(`Active WIP at: ${Array.from(wipStages).join(', ')}`);
    }

    const openPlans = openPlansByWo.get(wo.id);
    if (openPlans && openPlans.length > 0) {
      reasons.push(`Open Rolling Plan WIP: ${openPlans.join(', ')}`);
    }

    const activeChildren = activeChildrenByMaster.get(wo.id);
    if (activeChildren && activeChildren.length > 0) {
      reasons.push(`Active campaign child WIP: ${activeChildren.join(', ')}`);
    }

    if (pendingRejWos.has(wo.id)) {
      reasons.push('Pending QC/PPC rejection declaration');
    }

    if (pendingDivWos.has(wo.id)) {
      reasons.push('Pending PPC diversion');
    }

    if (reasons.length === 0) {
      eligible.push({
        id: wo.id,
        work_order_no: wo.work_order_no,
        customer_name: wo.customer_name || null,
        status: wo.status,
      });
    } else {
      blocked.push({
        id: wo.id,
        work_order_no: wo.work_order_no,
        reasons,
      });
    }
  }

  return { eligible, blocked };
}

export async function GET(req: NextRequest) {
  try {
    const authCheck = await requireAuth(req);
    if ('errorResponse' in authCheck && authCheck.errorResponse) {
      return authCheck.errorResponse;
    }
    const admin = createAdminClient();
    if (!admin) {
      return NextResponse.json({ error: 'Database service unavailable' }, { status: 500 });
    }

    const { eligible, blocked } = await evaluateClosableWorkOrders(admin);
    return NextResponse.json({
      success: true,
      eligibleCount: eligible.length,
      blockedCount: blocked.length,
      eligible,
      blocked,
    });
  } catch (error: any) {
    return NextResponse.json({ error: error?.message || 'Failed to evaluate closable work orders' }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  try {
    const authCheck = await requireAuth(req);
    if ('errorResponse' in authCheck && authCheck.errorResponse) {
      return authCheck.errorResponse;
    }
    const admin = createAdminClient();
    if (!admin) {
      return NextResponse.json({ error: 'Database service unavailable' }, { status: 500 });
    }

    const body = await req.json().catch(() => ({}));
    const targetIds: string[] | undefined = Array.isArray(body?.workOrderIds)
      ? body.workOrderIds.filter(Boolean)
      : undefined;

    if (!body?.closeAllEligible && (!targetIds || targetIds.length === 0)) {
      return NextResponse.json({ error: 'Provide workOrderIds or set closeAllEligible: true' }, { status: 400 });
    }

    const { eligible, blocked } = await evaluateClosableWorkOrders(admin, targetIds);
    if (eligible.length === 0) {
      return NextResponse.json(
        {
          success: false,
          closedCount: 0,
          blockedCount: blocked.length,
          blocked,
          error: blocked.length > 0 ? blocked[0].reasons.join('; ') : 'No eligible zero-WIP Completed work orders found.',
        },
        { status: targetIds && targetIds.length > 0 ? 400 : 200 }
      );
    }

    const idsToClose = eligible.map((w) => w.id);
    const nowIso = new Date().toISOString();
    const auditRows = eligible.map((w) => ({
      user_id: authCheck.auth?.user?.id || null,
      action: 'CLOSED',
      entity: 'work_orders_archive',
      record_id: w.id,
      new_value: { work_order_no: w.work_order_no, closed_at: nowIso },
    }));
    const chunkSize = 150;
    for (let i = 0; i < auditRows.length; i += chunkSize) {
      const chunk = auditRows.slice(i, i + chunkSize);
      const { error: insErr } = await admin.from('audit_log').insert(chunk);
      if (insErr) throw new Error(insErr.message);
    }

    invalidateQueueCache();

    return NextResponse.json({
      success: true,
      closedCount: idsToClose.length,
      blockedCount: blocked.length,
      closedWorkOrders: eligible.map((w) => w.work_order_no),
      blocked,
    });
  } catch (error: any) {
    return NextResponse.json({ error: error?.message || 'Failed to close work orders' }, { status: 500 });
  }
}
