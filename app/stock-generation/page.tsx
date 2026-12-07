import { createAdminClient } from '@/lib/supabase/admin';
import StockGenerationFormClient from '@/components/stock-generation/StockGenerationFormClient';

export const dynamic = 'force-dynamic';

export default async function StockGenerationPage() {
  const supabase = createAdminClient();
  if (!supabase) throw new Error('Database client unavailable');

  const [woRes, plansRes, stagesRes, routeStagesRes, closedRes] = await Promise.all([
    supabase
      .from('work_orders')
      .select('id, work_order_no, customer_name, size_od, size_wt, grade, ordered_qty_mt, ordered_qty_mtr, status, l1, l2')
      .order('work_order_no', { ascending: true }),
    supabase
      .from('rolling_plans')
      .select('work_order_id, process_route_id')
      .not('process_route_id', 'is', null),
    supabase.from('process_stages').select('id, stage_code, stage_name').order('id', { ascending: true }),
    supabase.from('route_stages').select('route_id, stage_id, sequence_no').order('sequence_no', { ascending: true }),
    supabase.from('audit_log').select('record_id').eq('entity', 'work_orders_archive').eq('action', 'CLOSED'),
  ]);

  const routeByWo = new Map<string, string>();
  for (const p of plansRes.data || []) {
    if (p.work_order_id && p.process_route_id && !routeByWo.has(p.work_order_id)) {
      routeByWo.set(p.work_order_id, p.process_route_id);
    }
  }
  const closedIds = new Set((closedRes.data || []).map((c: any) => c.record_id).filter(Boolean));
  const workOrders = (woRes.data || [])
    .filter((w: any) => !closedIds.has(w.id))
    .map((w: any) => ({ ...w, route_id: routeByWo.get(w.id) || null }));

  return (
    <StockGenerationFormClient
      workOrders={workOrders}
      processStages={stagesRes.data || []}
      routeStages={routeStagesRes.data || []}
    />
  );
}
