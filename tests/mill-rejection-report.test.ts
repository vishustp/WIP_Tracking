// tests/mill-rejection-report.test.ts
import { describe, it, expect } from 'vitest';
import {
  generateMillRejectionCsv,
  CATEGORY_LABELS,
  MillRejectionEntry,
} from '@/lib/mill-rejections/types';
import { applyDiversionsToMillRejections } from '@/lib/mill-rejections/client';

describe('Mill Rejection & Salvage Report Tests', () => {
  it('correctly maps station categories to human labels', () => {
    expect(CATEGORY_LABELS.ROLLING).toBe('Rolling Rejection');
    expect(CATEGORY_LABELS.DRAW).toBe('Draw Bench Rejection');
    expect(CATEGORY_LABELS.HEAT_TREATMENT).toBe('Heat Treatment Rejection');
    expect(CATEGORY_LABELS.VDI_SALVAGE).toBe('VDI Salvage');
    expect(CATEGORY_LABELS.VDI_REJECTION).toBe('VDI Rejection');
  });

  it('generates compliant CSV with actual logged reasons and audit fields', () => {
    const mockEntries: MillRejectionEntry[] = [
      {
        id: 'pl-1',
        source: 'PRODUCTION_LOG',
        date: '2026-10-08',
        category: 'DRAW',
        workCenterName: 'Cold Draw Bench',
        stageCode: 'DRAW',
        dispositionType: 'REJECTION',
        workOrderId: 'wo-1',
        workOrderNo: 'WO-1001',
        customerName: 'ONGC Petro',
        grade: 'ASTM A106 Gr.B',
        sizeOd: 73.0,
        sizeWt: 5.5,
        avgLength: 6.0,
        heatLotNo: 'H-9921',
        pcs: 3,
        mtr: 18.0,
        mt: 0.165,
        remarks: 'Tool chatter mark; small lot',
        loggedBy: 'operator_1',
        createdAt: '2026-10-08T10:00:00Z',
      },
      {
        id: 'qc-sal-1',
        source: 'QC_INSPECTION',
        date: '2026-10-08',
        category: 'VDI_SALVAGE',
        workCenterName: 'VDI Inspection',
        stageCode: 'VDI',
        dispositionType: 'SALVAGE',
        workOrderId: 'wo-2',
        workOrderNo: 'WO-1002',
        customerName: 'IOCL Refinery',
        grade: 'API 5L X52',
        sizeOd: 88.9,
        sizeWt: 7.0,
        avgLength: 6.25,
        pcs: 5,
        mtr: 31.25,
        mt: 0.441,
        remarks: 'Dent on end | Salvageable by cutting',
        loggedBy: 'inspector_qa',
        createdAt: '2026-10-08T11:00:00Z',
      },
    ];

    const csv = generateMillRejectionCsv(mockEntries);
    expect(csv).toContain('Date,Work Order,Customer,Grade');
    expect(csv).toContain('WO-1001');
    expect(csv).toContain('ONGC Petro');
    expect(csv).toContain('Tool chatter mark; small lot');
    expect(csv).toContain('WO-1002');
    expect(csv).toContain('VDI Salvage');
    expect(csv).toContain('Dent on end | Salvageable by cutting');
  });

  it('preserves VDI Salvage entries when outbound diversions are Prime Material Reallocations (WO 6537 pattern)', () => {
    const entries: MillRejectionEntry[] = [
      {
        id: 'qc-sal-6537-1',
        source: 'QC_INSPECTION',
        date: '2026-11-22',
        category: 'VDI_SALVAGE',
        workCenterName: 'VDI Inspection',
        stageCode: 'VDI',
        dispositionType: 'SALVAGE',
        workOrderId: 'wo-6537',
        workOrderNo: '6537',
        customerName: 'Shri Vardhman Tube co',
        grade: 'ASTM A106 Gr B',
        sizeOd: 114.3,
        sizeWt: 6.02,
        avgLength: 6.0,
        pcs: 30,
        mtr: 150,
        mt: 2.41,
        remarks: 'Dent / Bend',
        createdAt: '2026-11-22T14:52:18Z',
      },
      {
        id: 'qc-sal-6537-2',
        source: 'QC_INSPECTION',
        date: '2026-12-02',
        category: 'VDI_SALVAGE',
        workCenterName: 'VDI Inspection',
        stageCode: 'VDI',
        dispositionType: 'SALVAGE',
        workOrderId: 'wo-6537',
        workOrderNo: '6537',
        customerName: 'Shri Vardhman Tube co',
        grade: 'ASTM A106 Gr B',
        sizeOd: 114.3,
        sizeWt: 6.02,
        avgLength: 6.0,
        pcs: 2,
        mtr: 10,
        mt: 0.16,
        remarks: 'ID DENT',
        createdAt: '2026-12-02T11:16:59Z',
      },
    ];

    const diversions = [
      {
        id: 'div-prime-1',
        source_wo_id: 'wo-6537',
        target_wo_id: 'wo-target-1',
        diverted_qty: 324,
        work_center: 'VDI',
        status: 'APPROVED',
        reason: 'Prime Material Reallocation [FROM_STAGE: VDI] [TO_STAGE: VDI] [PCS: 54]',
      },
      {
        id: 'div-prime-2',
        source_wo_id: 'wo-6537',
        target_wo_id: 'wo-target-2',
        diverted_qty: 54,
        work_center: 'VDI',
        status: 'APPROVED',
        reason: 'Prime Material Reallocation [FROM_STAGE: VDI] [TO_STAGE: VDI] [PCS: 9]',
      },
    ];

    const reconciled = applyDiversionsToMillRejections(entries, diversions, []);
    expect(reconciled).toHaveLength(2);
    expect(reconciled[0].isDiverted).toBe(false);
    expect(reconciled[0].remainingPcs).toBe(30);
    expect(reconciled[0].remainingMtr).toBe(150);
    expect(reconciled[1].isDiverted).toBe(false);
    expect(reconciled[1].remainingPcs).toBe(2);
    expect(reconciled[1].remainingMtr).toBe(10);
  });

  it('does not double-count Hollow Bank transfers across diversion_plans and hollow_bank_inventory or across unrelated lots (WO 6034 pattern)', () => {
    const entries: MillRejectionEntry[] = [
      {
        id: 'qc-sal-1',
        source: 'QC_INSPECTION',
        date: '2026-10-30',
        category: 'VDI_SALVAGE',
        workCenterName: 'VDI Inspection',
        stageCode: 'VDI',
        dispositionType: 'SALVAGE',
        workOrderId: 'wo-6034',
        workOrderNo: '6034',
        customerName: 'Test Client',
        grade: 'SA213 T12',
        sizeOd: 69.85,
        sizeWt: 14.1,
        avgLength: 3.34,
        pcs: 16,
        mtr: 53.44,
        mt: 1.04,
        remarks: '[LOT: 426100531/426100532]',
        createdAt: '2026-10-30T16:01:59Z',
      },
      {
        id: 'qc-sal-2',
        source: 'QC_INSPECTION',
        date: '2026-11-04',
        category: 'VDI_SALVAGE',
        workCenterName: 'VDI Inspection',
        stageCode: 'VDI',
        dispositionType: 'SALVAGE',
        workOrderId: 'wo-6034',
        workOrderNo: '6034',
        customerName: 'Test Client',
        grade: 'SA213 T12',
        sizeOd: 69.85,
        sizeWt: 14.1,
        avgLength: 3.34,
        pcs: 40,
        mtr: 133.6,
        mt: 2.59,
        remarks: '[LOT: 426100541]',
        createdAt: '2026-11-04T07:21:54Z',
      },
      {
        id: 'qc-sal-3',
        source: 'QC_INSPECTION',
        date: '2026-12-03',
        category: 'VDI_SALVAGE',
        workCenterName: 'VDI Inspection',
        stageCode: 'VDI',
        dispositionType: 'SALVAGE',
        workOrderId: 'wo-6034',
        workOrderNo: '6034',
        customerName: 'Test Client',
        grade: 'SA213 T12',
        sizeOd: 69.85,
        sizeWt: 14.1,
        avgLength: 3.34,
        pcs: 3,
        mtr: 10.02,
        mt: 0.19,
        remarks: '[LOT: 426110177]',
        createdAt: '2026-12-03T03:49:54Z',
      },
    ];

    const diversions = [
      {
        id: 'div-hb-1',
        source_wo_id: 'wo-6034',
        target_wo_id: '00000000-0000-0000-0000-00000000000b',
        diverted_qty: 133.6,
        work_center: 'VDI',
        status: 'APPROVED',
        reason: '[FROM_STAGE: VDI] [TO_STAGE: HOLLOW_BANK] [PCS: 40] Diverted to Hollow Bank: HB-20261202-121239944 ([LOT: 426100541])',
      },
    ];

    const hollowBank = [
      {
        id: 'hb-1',
        lot_no: 'HB-20261202-121239944',
        source_wo_id: 'wo-6034',
        source_stage_code: 'VDI',
        pcs: 40,
        total_meters: 133.6,
        remarks: 'From Mill Rejection (VDI Inspection): [LOT: 426100541]',
      },
    ];

    const reconciled = applyDiversionsToMillRejections(entries, diversions, hollowBank);
    const active = reconciled.filter((r) => !r.isDiverted);
    expect(active.map((r) => r.id)).toEqual(['qc-sal-1', 'qc-sal-3']);
    expect(active[0].remainingPcs).toBe(16);
    expect(active[1].remainingPcs).toBe(3);
  });
});
