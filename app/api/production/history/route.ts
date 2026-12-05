import { NextRequest, NextResponse } from 'next/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { extractBandSawCutsFromRemarks, extractPcsFromRemarks } from '@/lib/productionUtils';

export async function GET(req: NextRequest) {
  try {
    const admin = createAdminClient();
    if (!admin) {
      return NextResponse.json({ error: 'Database service is temporarily unavailable.' }, { status: 500 });
    }

    const { searchParams } = new URL(req.url);
    const stageCode = searchParams.get('stage') || null;
    const routeCode = searchParams.get('route') || null;
    const search = searchParams.get('search') || null;
    const fromDate = searchParams.get('from') || null;
    const toDate = searchParams.get('to') || null;
    const includeClosed = searchParams.get('include_closed') === 'true';
    const limit = Number(searchParams.get('limit')) || 500;

    // 1. Fetch entries via RPC
    // If stageCode === 'BAND_SAW', fetch both BAND_SAW and IP_CUTTING so Band Saw operators can view and track IP Cutting history
    let entries: any[] = [];
    if (stageCode === 'BAND_SAW') {
      const [{ data: bsEntries, error: bsErr }, { data: ipEntries, error: ipErr }] = await Promise.all([
        admin.rpc('get_production_entries', {
          p_search: search,
          p_stage_code: 'BAND_SAW',
          p_route_code: routeCode,
          p_from_date: fromDate,
          p_to_date: toDate,
          p_limit: limit,
          p_offset: 0,
        }),
        admin.rpc('get_production_entries', {
          p_search: search,
          p_stage_code: 'IP_CUTTING',
          p_route_code: routeCode,
          p_from_date: fromDate,
          p_to_date: toDate,
          p_limit: limit,
          p_offset: 0,
        }),
      ]);
      if (bsErr) {
        console.error('Error in get_production_entries RPC for BAND_SAW:', bsErr);
        return NextResponse.json({ error: bsErr.message }, { status: 500 });
      }
      const combined = [...(bsEntries || []), ...(ipEntries || [])];
      combined.sort((a, b) => new Date(b.created_at || b.process_date).getTime() - new Date(a.created_at || a.process_date).getTime());
      entries = combined.slice(0, limit);
    } else {
      const { data: standardEntries, error: rpcErr } = await admin.rpc('get_production_entries', {
        p_search: search,
        p_stage_code: stageCode,
        p_route_code: routeCode,
        p_from_date: fromDate,
        p_to_date: toDate,
        p_limit: limit,
        p_offset: 0,
      });

      if (rpcErr) {
        console.error('Error in get_production_entries RPC:', rpcErr);
        return NextResponse.json({ error: rpcErr.message }, { status: 500 });
      }
      entries = standardEntries || [];
    }

    const entryIds = (entries || []).map((e: any) => e.id).filter(Boolean);

    // 2. Fetch created_by from production_logs (scoped to current entries), operators from app_users, and closed archive list
    const [{ data: logs }, { data: appUsers }, { data: closedRows }] = await Promise.all([
      entryIds.length > 0
        ? admin
            .from('production_logs')
            .select('id, created_by, created_at, work_order_id, work_orders(id, grade, specification)')
            .in('id', entryIds)
        : Promise.resolve({ data: [] }),
      admin.from('app_users').select('id, auth_user_id, employee_name, email'),
      !includeClosed
        ? admin.from('audit_log').select('record_id, new_value').eq('entity', 'work_orders_archive').eq('action', 'CLOSED')
        : Promise.resolve({ data: [] }),
    ]);

    const closedWoIds = new Set<string>();
    const closedWoNos = new Set<string>();
    (closedRows || []).forEach((c: any) => {
      if (c.record_id) closedWoIds.add(c.record_id);
      const woNo = c.new_value?.work_order_no;
      if (woNo) closedWoNos.add(String(woNo).trim().toLowerCase());
    });

    const userMap = new Map<string, string>();
    (appUsers || []).forEach((u: any) => {
      const displayName = u.employee_name || u.email?.split('@')[0] || 'Operator';
      if (u.auth_user_id) userMap.set(u.auth_user_id, displayName);
      if (u.id) userMap.set(u.id, displayName);
      if (u.email) userMap.set(u.email.toLowerCase(), displayName);
    });

    const logMap = new Map<string, any>();
    (logs || []).forEach((l: any) => logMap.set(l.id, l));

    const enriched = (entries || []).map((e: any) => {
      const l = logMap.get(e.id);
      const opName = l?.created_by ? userMap.get(l.created_by) : null;
      const woGrade = (l?.work_orders as any)?.grade || (l?.work_orders as any)?.specification || null;
      const woSpec = (l?.work_orders as any)?.specification || (l?.work_orders as any)?.grade || null;
      let outputPcs = e.output_pcs;
      let rejPcs = e.rejection_pcs;
      if (e.remarks) {
        const { cuts } = extractBandSawCutsFromRemarks(e.remarks);
        if (cuts && cuts.length > 0) {
          const primePcs = cuts
            .filter((c: any) => (c.cat || "PRIME") === "PRIME" || c.cat === "SECONDARY")
            .reduce((s: number, c: any) => s + Number(c.pcs || 0), 0);
          if (primePcs > 0) outputPcs = primePcs;
        } else {
          const { pcs, rejPcs: parsedRej } = extractPcsFromRemarks(e.remarks);
          if (pcs !== null && pcs > 0) outputPcs = pcs;
          if (parsedRej !== null) rejPcs = parsedRej;
        }
      }
      return {
        ...e,
        work_order_id: e.work_order_id || l?.work_order_id || null,
        grade: e.grade || woGrade,
        specification: e.specification || woSpec,
        output_pcs: outputPcs,
        rejection_pcs: rejPcs,
        created_by: l?.created_by,
        operator_name: opName,
      };
    });

    const filteredEnriched = !includeClosed && (closedWoIds.size > 0 || closedWoNos.size > 0)
      ? enriched.filter((e: any) => {
          if (e.work_order_id && closedWoIds.has(e.work_order_id)) return false;
          if (e.work_order_no && closedWoNos.has(String(e.work_order_no).trim().toLowerCase())) return false;
          return true;
        })
      : enriched;

    return NextResponse.json({
      success: true,
      data: filteredEnriched,
    });
  } catch (err: any) {
    console.error('Error in /api/production/history:', err);
    return NextResponse.json(
      { error: err?.message || 'Failed to fetch production history.' },
      { status: 500 }
    );
  }
}
