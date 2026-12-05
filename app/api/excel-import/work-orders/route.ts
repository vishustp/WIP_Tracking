import { NextRequest, NextResponse } from 'next/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { requireAuth } from '@/lib/supabase/authGuard';
import { invalidateQueueCache } from '@/lib/cache/queueCache';
import {
  WorkOrderImportRow,
  isOrderCompletedForImport,
  buildWorkOrderInsertPayload,
  buildWorkOrderUpdatePayload,
} from '@/lib/excelWorkOrderImport';

export async function POST(req: NextRequest) {
  try {
    const authCheck = await requireAuth(req);
    if ('errorResponse' in authCheck && authCheck.errorResponse) {
      return authCheck.errorResponse;
    }

    const admin = createAdminClient();
    if (!admin) {
      return NextResponse.json({ error: 'Database service is temporarily unavailable.' }, { status: 500 });
    }

    const body = await req.json();
    const rows: WorkOrderImportRow[] = Array.isArray(body?.rows) ? body.rows : [];

    if (rows.length === 0) {
      return NextResponse.json({ error: 'No work order rows provided for import.' }, { status: 400 });
    }

    const woNos = Array.from(
      new Set(rows.map((r) => String(r.work_order_no || '').trim()).filter(Boolean))
    );

    // Fetch existing work orders in chunks to avoid URL length limits
    const existingMap = new Map<string, { id: string; work_order_no: string; status: string }>();
    const fetchChunkSize = 200;
    for (let i = 0; i < woNos.length; i += fetchChunkSize) {
      const chunk = woNos.slice(i, i + fetchChunkSize);
      const { data: existingRows, error: fetchErr } = await admin
        .from('work_orders')
        .select('id, work_order_no, status')
        .in('work_order_no', chunk);

      if (fetchErr) {
        return NextResponse.json({ error: `Failed to query existing work orders: ${fetchErr.message}` }, { status: 500 });
      }
      for (const w of existingRows || []) {
        existingMap.set(String(w.work_order_no).toLowerCase().trim(), w);
      }
    }

    let createdCount = 0;
    let updatedCount = 0;
    const errors: string[] = [];

    const chunkSize = 25;
    for (let i = 0; i < rows.length; i += chunkSize) {
      const chunk = rows.slice(i, i + chunkSize);
      await Promise.all(
        chunk.map(async (row) => {
          const woNo = String(row.work_order_no || '').trim();
          if (!woNo) {
            errors.push('Row missing Work Order No');
            return;
          }

          const existing = existingMap.get(woNo.toLowerCase());
          const isCompleted = isOrderCompletedForImport(row);

          if (!existing) {
            const insertPayload: Record<string, any> = {
              ...buildWorkOrderInsertPayload({ ...row, work_order_no: woNo }),
              grade: row.specification || null,
              ordered_qty:
                Number(row.ordered_qty_pcs || 0) > 0
                  ? Number(row.ordered_qty_pcs)
                  : Number(row.ordered_qty_mtr || 0) > 0
                  ? Number(row.ordered_qty_mtr)
                  : Number(row.ordered_qty_mt || 0) > 0
                  ? Number(row.ordered_qty_mt)
                  : Number(row.balance_to_make_mtr || 0),
              uom: Number(row.ordered_qty_pcs || 0) > 0 ? 'Pcs' : 'Mtrs',
              excel_completed: isCompleted,
              purchase_order_no: row.po_no || null,
              purchase_order_date: row.po_date || null,
              updated_at: new Date().toISOString(),
            };

            let { error: insErr } = await admin.from('work_orders').insert(insertPayload);
            if (insErr && insertPayload.destination !== undefined) {
              delete insertPayload.destination;
              const retry = await admin.from('work_orders').insert(insertPayload);
              insErr = retry.error;
            }
            if (insErr) {
              errors.push(`WO ${woNo}: ${insErr.message}`);
            } else {
              createdCount++;
            }
          } else {
            const updateObj = buildWorkOrderUpdatePayload(row, {
              existsInDb: true,
              currentDbStatus: existing.status,
            });
            if (row.customer_name) updateObj.customer_name = row.customer_name;
            if (row.specification) {
              updateObj.specification = row.specification;
              updateObj.grade = row.specification;
            }
            if (row.od && row.od > 0) updateObj.size_od = row.od;
            if (row.wl && row.wl > 0) updateObj.size_wt = row.wl;
            if (Number(row.ordered_qty_pcs || 0) > 0) {
              updateObj.ordered_qty = Number(row.ordered_qty_pcs);
              updateObj.uom = 'Pcs';
            } else if (Number(row.ordered_qty_mtr || 0) > 0) {
              updateObj.ordered_qty = Number(row.ordered_qty_mtr);
              updateObj.uom = 'Mtrs';
            }
            if (row.po_no) updateObj.purchase_order_no = row.po_no;
            if (row.po_date) updateObj.purchase_order_date = row.po_date;
            updateObj.excel_completed = isCompleted;
            updateObj.updated_at = new Date().toISOString();

            let { error: updErr } = await admin
              .from('work_orders')
              .update(updateObj)
              .eq('id', existing.id);

            if (updErr && updateObj.destination !== undefined) {
              delete updateObj.destination;
              const retry = await admin
                .from('work_orders')
                .update(updateObj)
                .eq('id', existing.id);
              updErr = retry.error;
            }
            if (updErr) {
              errors.push(`WO ${woNo}: ${updErr.message}`);
            } else {
              updatedCount++;
            }
          }
        })
      );
    }

    const importedCount = createdCount + updatedCount;
    if (importedCount > 0) {
      invalidateQueueCache();
    }

    if (importedCount === 0 && errors.length > 0) {
      return NextResponse.json({ error: errors.slice(0, 5).join(' | '), errors }, { status: 400 });
    }

    return NextResponse.json({
      success: true,
      importedCount,
      createdCount,
      updatedCount,
      failedCount: errors.length,
      errors: errors.length > 0 ? errors : undefined,
    });
  } catch (error: any) {
    console.error('Work orders Excel import API error:', error);
    return NextResponse.json(
      { error: error?.message || 'Failed to import work orders from Excel.' },
      { status: 500 }
    );
  }
}
