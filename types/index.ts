export const STAGE_CODES = [
  "HOT_ROLLING",
  "HTC",
  "ROLLING",
  "HOLLOW_HEAT_TREATMENT",
  "IP_CUTTING",
  "DRAW",
  "PILGER",
  "HEAT_TREATMENT",
  "BAND_SAW",
  "VDI",
  "VDI_SALVAGE",
  "FINISHING",
] as const;

export type StageCode = (typeof STAGE_CODES)[number];

export interface WorkCenterWipInfo {
  stage_code: StageCode;
  stage_name: string;
  sequence_no: number;
  available_mtr: number;
  available_pcs: number;
  available_mt?: number;
  gross_output_mtr: number;
  gross_output_pcs: number;
  gross_output_mt?: number;
  rejection_mtr: number;
  rejection_pcs: number;
  rejection_mt?: number;
  net_output_mtr: number;
  net_output_pcs: number;
  net_output_mt?: number;
  htc_ok_mtr?: number;
  htc_ok_pcs?: number;
  htc_ok_mt?: number;
}

export interface Row {
  id?: string;
  work_order_id: string;
  work_order_no: string;
  customer_name: string | null;
  specification: string | null;
  grade?: string | null;
  od: number | null;
  wl: number | null;
  final_od?: number | null;
  final_wt?: number | null;
  size_od?: number | null;
  size_wt?: number | null;
  l1: number | null;
  l2: number | null;
  avg_length: number | null;
  len_type?: string | null;

  // Mother Hollow dimensions (for Rolling calculations)
  mh_od?: number | null;
  mh_wt?: number | null;
  mh_l1?: number | null;
  mh_l2?: number | null;
  mh_avg_length?: number | null;
  target_mother_size?: string | null;

  route_id: string;
  route_code: string;
  route_name: string;
  stage_code: StageCode;
  stage_name?: string;
  is_hfs?: boolean;
  is_cds?: boolean;
  prev_stage_code?: string;
  prev_stage_name?: string;
  prev_gross_output?: number;
  prev_rejection?: number;
  prev_net_output?: number;
  prev_htc_ok?: number;
  feeder_source_label?: string;
  feeder_stage_code?: string;
  ready_pcs?: number | null;
  ready_mtr?: number | null;
  ready_mt?: number | null;
  rolled_pcs?: number | null;
  rolled_mtr?: number | null;
  rolled_mt?: number | null;
  feeder_pcs?: number | null;
  feeder_mtr?: number | null;
  feeder_mt?: number | null;
  is_feeder_source?: boolean;
  planned_rolling_total?: number;
  available_pcs?: number | null;
  available_mtr?: number | null;
  available_mt?: number | null;
  max_allowed_mtr?: number | null;
  max_allowed_pcs?: number | null;
  balance_to_make_mtr: number | null;
  balance_to_make_pcs: number | null;
  balance_to_make_mt: number | null;
  multiple: number | null;
  ht_nos: number | null;
  ht_prod_nos?: number | null;
  ht_rej_nos?: number | null;
  ht_input_nos: string;
  input_l1?: string;
  input_l2?: string;
  pcs: string;
  mtr: string;
  rejection_pcs: string;
  rejection_mtr: string;
  htc_ok_pcs: string;
  htc_ok_mtr: string;
  heat_lot_no: string;
  heat_lots?: HeatLotInfo[];
  remarks: string;

  // Pending Rejection Hold info
  pending_rejection_pcs?: number | null;
  pending_rejection_mtr?: number | null;

  // VDI Salvage info
  vdi_incoming_pcs?: number | null;
  vdi_incoming_mtr?: number | null;
  vdi_already_inspected_pcs?: number | null;
  vdi_salvage_pcs?: number | null;
  vdi_salvage_mtr?: number | null;

  // Daily Plan Target info (for today's scheduled shop-floor targets)
  daily_plan_target_pcs?: number | null;
  daily_plan_machine?: string | null;
  daily_plan_priority?: number | null;

  // Diversion info (indicates WIP received or augmented by Diversions)
  has_diversion?: boolean;
  diversion_in_pcs?: number | null;
  diversion_in_mtr?: number | null;
  diversion_source_wo?: string | null;
  diversion_remarks?: string | null;
  diversion_date?: string | null;
  last_activity_date?: string | null;

  // Pending PPC Diversion Hold info (for Draw Bench diversions awaiting approval)
  has_pending_ppc_diversion?: boolean;
  pending_ppc_diversion_mtr?: number | null;
  pending_ppc_diversion_pcs?: number | null;
  pending_ppc_diversion_target_wo?: string | null;
  pending_ppc_diversion_note?: string | null;

  // Intermediate Pipe Cutting (IP Cutting) pre-draw parameters
  is_ip_cutting?: boolean;
  ip_cut_length?: number | null;
  ip_multiple?: number | null;

  // Work Center WIP Breakdown across the entire route
  work_centers_wip?: WorkCenterWipInfo[];

  // Total Order & Balance to Make Metrics (for Finishing & Planning)
  order_status?: string | null;
  balance_qty_pcs?: number | null;
  balance_qty_mtr?: number | null;
  rolling_date?: string | null;
  total_order_pcs?: number | null;
  total_order_mtr?: number | null;
  total_order_mt?: number | null;
  balance_to_make_order_pcs?: number | null;
  balance_to_make_order_mtr?: number | null;
  balance_to_make_order_mt?: number | null;
  finished_output_mtr?: number | null;
  finished_output_pcs?: number | null;
  order_capping_mtr?: number | null;
  order_capping_pcs?: number | null;

  // Master / Child Work Order & Rolling Campaign fields
  is_master?: boolean;
  has_active_child_orders?: boolean;
  is_child?: boolean;
  master_wo_id?: string;
  master_wo_no?: string;
  master_plan_no?: string;
  plan_no?: string;
  plan_id?: string;
  lifecycle_status?: string;
  revision_no?: number;
  campaign_total_mtr?: number;
  campaign_total_pcs?: number;
  planned_pcs?: number | null;
  planned_mtr?: number | null;
  child_work_orders?: Array<{
    id?: string;
    work_order_id?: string;
    work_order_no: string;
    customer_name?: string | null;
    grade?: string | null;
    size_od?: number | null;
    size_wt?: number | null;
    l1?: number | null;
    l2?: number | null;
    planned_pcs?: number;
    planned_mtr?: number;
    planned_mt?: number;
    total_order_pcs?: number;
    total_order_mtr?: number;
    total_order_mt?: number;
    balance_to_make_pcs?: number;
    balance_to_make_mtr?: number;
    balance_to_make_mt?: number;
    finished_output_mtr?: number;
    finished_output_pcs?: number;
    order_capping_mtr?: number;
    order_capping_pcs?: number;
    balance_to_bundle_mtr?: number;
    balance_to_bundle_pcs?: number;
  }>;
}

export interface ProductionEntry {
  id: string;
  work_order_id?: string;
  work_order_no: string;
  customer_name: string | null;
  grade?: string | null;
  specification?: string | null;
  route_code: string;
  stage_code: StageCode;
  process_date: string;
  od: number | null;
  wl: number | null;
  l1: number | null;
  l2: number | null;
  avg_length: number | null;
  mh_od?: number | null;
  mh_wt?: number | null;
  mh_avg_length?: number | null;
  mh_l1?: number | null;
  mh_l2?: number | null;
  plan_no?: string;
  revision_no?: number;
  input_mtr: number;
  input_pcs: number;
  input_mt: number;
  output_mtr: number;
  output_pcs: number;
  output_mt: number;
  rejection_mtr: number;
  rejection_pcs: number;
  rejection_mt: number;
  htc_ok_mtr: number;
  htc_ok_pcs?: number;
  heat_lot_no: string | null;
  remarks: string | null;
  created_at: string;
  created_by?: string | null;
  operator_name?: string | null;
  operator_role?: string | null;
  can_modify: boolean;
  is_ip_cutting?: boolean;
  ip_cut_length?: number | null;
  ip_multiple?: number | null;
}

export const STAGES: { code: StageCode; label: string }[] = [
  { code: "HOT_ROLLING", label: "Hot Rolling Mill" },
  { code: "HTC", label: "HTC" },
  { code: "ROLLING", label: "Rolling" },
  { code: "HOLLOW_HEAT_TREATMENT", label: "Hollow Heat Treatment" },
  { code: "IP_CUTTING", label: "IP Cutting (Band Saw)" },
  { code: "DRAW", label: "Draw" },
  { code: "PILGER", label: "Cold Pilger Mill" },
  { code: "HEAT_TREATMENT", label: "Heat Treatment" },
  { code: "BAND_SAW", label: "Band Saw" },
  { code: "VDI", label: "VDI / QC" },
  { code: "VDI_SALVAGE", label: "VDI Salvage" },
  { code: "FINISHING", label: "Finishing" },
];

/**
 * Stations available specifically in the Production Entry Form.
 * Band Saw (/band-saw) and VDI (/vdi) have their own dedicated forms and are excluded.
 */
export const PRODUCTION_ENTRY_STAGES: { code: StageCode; label: string }[] = [
  { code: "HOT_ROLLING", label: "Hot Rolling Mill" },
  { code: "HTC", label: "HTC" },
  { code: "HOLLOW_HEAT_TREATMENT", label: "Hollow Heat Treatment" },
  { code: "DRAW", label: "Draw Bench" },
  { code: "PILGER", label: "Cold Pilger Mill" },
  { code: "HEAT_TREATMENT", label: "Heat Treatment" },
  { code: "FINISHING", label: "Finishing Line" },
];

export const emptyRow = (r: Omit<
  Row,
  | "pcs"
  | "mtr"
  | "rejection_pcs"
  | "rejection_mtr"
  | "htc_ok_pcs"
  | "htc_ok_mtr"
  | "heat_lot_no"
  | "remarks"
  | "ht_input_nos"
  | "input_l1"
  | "input_l2"
>): Row => {
  const isMh = r.stage_code === "HOT_ROLLING" || r.stage_code === "ROLLING" || r.stage_code === "HOLLOW_HEAT_TREATMENT";
  const defL1 = isMh && r.mh_l1 ? String(r.mh_l1) : r.l1 ? String(r.l1) : "";
  const defL2 = isMh && r.mh_l2 ? String(r.mh_l2) : r.l2 ? String(r.l2) : "";
  return {
    ...r,
    input_l1: defL1,
    input_l2: defL2,
    ht_input_nos: "",
    pcs: "",
    mtr: "",
    rejection_pcs: "",
    rejection_mtr: "",
    htc_ok_pcs: "",
    htc_ok_mtr: "",
    heat_lot_no: "",
    remarks: "",
  };
};

export interface WorkOrder {
  id: string;
  work_order_no: string;
  customer_name?: string | null;
  size_od?: number | null;
  size_wt?: number | null;
  l1?: number | null;
  l2?: number | null;
  grade?: string | null;
  specification?: string | null;
  process_route_id?: string | null;
  ordered_qty?: number;
  ordered_qty_pcs?: number | null;
  ordered_qty_mtr?: number | null;
  ordered_qty_mt?: number | null;
  balance_qty_pcs?: number | null;
  balance_qty_mtr?: number | null;
  balance_qty_mt?: number | null;
  uom?: string;
  target_date?: string | null;
  status?: string;
  po_no?: string | null;
  po_date?: string | null;
  purchase_order_no?: string | null;
  purchase_order_date?: string | null;
  material_code?: string | null;
  destination?: string | null;
  excel_completed?: boolean | null;
  created_at?: string;
}

export interface ProductionLog {
  id: string;
  work_order_id: string;
  stage_id?: string;
  stage_code?: string;
  stage_name?: string;
  route_id?: string | null;
  process_route_id?: string | null;
  shift_date?: string;
  process_date?: string;
  shift?: string | null;
  heat_no?: string | null;
  lot_no?: string | null;
  heat_lot_no?: string | null;
  input_qty?: number;
  output_qty?: number;
  output_pcs?: number;
  rejection_qty?: number;
  rejection_pcs?: number;
  htc_ok?: number;
  htc_ok_qty?: number;
  htc_ok_pcs?: number;
  operator_name?: string | null;
  remarks?: string | null;
  created_at?: string;
}

export interface SalvageReasonItem {
  id: string;
  reason: string;
  pcs: number;
  mtr?: number;
  mt?: number;
  remarks?: string;
}

export interface ReworkHistoryItem {
  id: string;
  date: string;
  processed_pcs: number;
  vdi_ok_pcs: number;
  diverted_pcs: number;
  diverted_to_wo_id?: string | null;
  diverted_to_wo_no?: string | null;
  rejection_pcs: number;
  remarks?: string;
  processed_by?: string | null;
  created_at: string;
}

export interface QcInspection {
  id: string;
  work_order_id: string;
  work_order_no?: string;
  customer_name?: string | null;
  specification?: string | null;
  size_od?: number | null;
  size_wt?: number | null;
  process_route_id?: string | null;
  inspection_date: string;
  inspected_pcs: number;
  inspected_mtr: number;
  inspected_mt: number;
  vdi_ok_pcs: number;
  vdi_ok_mtr: number;
  vdi_ok_mt: number;
  vdi_salvage_pcs: number;
  vdi_salvage_mtr: number;
  vdi_salvage_mt: number;
  vdi_rejection_pcs: number;
  vdi_rejection_mtr: number;
  vdi_rejection_mt: number;
  salvage_reasons: SalvageReasonItem[];
  rework_history?: ReworkHistoryItem[];
  heat_lot_no?: string | null;
  remarks?: string | null;
  created_by?: string | null;
  created_at: string;
  updated_at?: string;
}

export interface QcQueueItem {
  work_order_id: string;
  work_order_no: string;
  customer_name: string | null;
  specification: string | null;
  size_od: number;
  size_wt: number;
  l1?: number | null;
  l2?: number | null;
  avg_length: number;
  process_route_id?: string | null;
  route_code?: string;
  feeder_source_label?: string;
  feeder_stage_code?: string;
  heat_lot_no?: string | null;
  heat_lots?: HeatLotInfo[];
  ht_ok_pcs: number;
  ht_ok_mtr: number;
  ht_ok_mt: number;
  already_inspected_pcs: number;
  available_ht_ok_pcs: number;
  available_ht_ok_mtr: number;
  available_ht_ok_mt: number;
  is_master?: boolean;
  has_active_child_orders?: boolean;
  is_child?: boolean;
  master_wo_id?: string;
  master_wo_no?: string;
  master_plan_no?: string;
  child_work_orders?: any[];
}

export interface HeatLotInfo {
  lot_no: string;
  pcs?: number;
  mtr?: number;
}

export interface QcSalvageQueueItem {
  work_order_id: string;
  work_order_no: string;
  customer_name: string | null;
  specification: string | null;
  size_od: number;
  size_wt: number;
  avg_length: number;
  process_route_id?: string | null;
  total_salvage_pcs: number;
  total_salvage_mtr: number;
  total_salvage_mt: number;
  salvage_reasons: SalvageReasonItem[];
  inspections: QcInspection[];
}

export type BandSawCutCategory = 'PRIME' | 'SECONDARY' | 'OFFCUT' | 'SCRAP_TRIM' | 'SCRAP_NOT_REQUIRED';

export interface BandSawCutItem {
  id: string;
  length_mtr: number;
  cut_pcs: number;
  cut_category: BandSawCutCategory;
  total_mtr: number;
  total_mt?: number;
  remarks?: string;
}

export interface BandSawQueueItem {
  work_order_id: string;
  work_order_no: string;
  customer_name: string | null;
  specification: string | null;
  size_od: number;
  size_wt: number;
  l1?: number | null;
  l2?: number | null;
  avg_length: number;
  mh_od?: number | null;
  mh_wt?: number | null;
  mh_l1?: number | null;
  mh_l2?: number | null;
  mh_avg_length?: number | null;
  route_id: string;
  route_code: string;
  route_name?: string;
  feeder_source_label?: string;
  feeder_stage_code?: string;
  heat_lot_no?: string | null;
  heat_lots?: HeatLotInfo[];
  available_mother_pcs: number;
  available_mother_mtr: number;
  available_mother_mt: number;
  plan_no?: string;
  is_master?: boolean;
  has_active_child_orders?: boolean;
}

export type RejectionReasonCategory =
  | 'SMALL_QTY_NO_REPROCESS'
  | 'SURFACE_DEFECT'
  | 'WALL_THICKNESS_OFF'
  | 'CRACK'
  | 'BEND'
  | 'DIMENSIONAL_OFF_SPEC'
  | 'OTHER';

export type RejectionStatus =
  | 'PENDING_QC'
  | 'PENDING_PPC'
  | 'APPROVED'
  | 'REJECTED_BY_QC'
  | 'REJECTED_BY_PPC';

export interface RejectionDeclaration {
  id: string;
  declaration_no: string;
  work_order_id: string;
  process_route_id?: string | null;
  stage_id?: string | null;
  work_center: StageCode | string;
  rejected_pcs: number;
  rejected_mtr: number;
  rejected_mt: number;
  heat_lot_no?: string | null;
  reason_category: RejectionReasonCategory;
  production_remarks: string;
  declared_by: string;
  declared_by_user_id?: string | null;
  declared_at: string;
  status: RejectionStatus;
  qc_verified_pcs?: number | null;
  qc_verified_mtr?: number | null;
  qc_verified_mt?: number | null;
  qc_remarks?: string | null;
  qc_verified_by?: string | null;
  qc_verified_by_user_id?: string | null;
  qc_verified_at?: string | null;
  ppc_approved_pcs?: number | null;
  ppc_approved_mtr?: number | null;
  ppc_approved_mt?: number | null;
  ppc_remarks?: string | null;
  ppc_approved_by?: string | null;
  ppc_approved_by_user_id?: string | null;
  ppc_approved_at?: string | null;
  created_at: string;
  updated_at?: string;

  // Joined work order fields
  work_orders?: {
    id: string;
    work_order_no: string;
    customer_name?: string | null;
    grade?: string | null;
    size_od?: number | null;
    size_wt?: number | null;
    l1?: number | null;
    l2?: number | null;
    avg_length?: number | null;
  };

  // Diversion tracking
  diverted_pcs?: number;
  diverted_mtr?: number;
  remaining_pcs?: number;
  remaining_mtr?: number;
  is_diverted?: boolean;
}

export type DiversionStatus = 'PENDING_PPC' | 'APPROVED' | 'REJECTED_BY_PPC' | 'CANCELLED';

export interface DiversionPlan {
  id: string;
  source_wo_id: string;
  source_wo_no?: string;
  source_customer?: string;
  source_grade?: string;
  source_size?: string;
  target_wo_id: string;
  target_wo_no?: string;
  target_customer?: string;
  target_grade?: string;
  target_size?: string;
  diverted_qty: number;
  diverted_pcs?: number;
  diverted_mt?: number;
  work_center: StageCode | string;
  work_center_name?: string;
  process_route_id?: string;
  route_id?: string;
  route_code?: string;
  route_name?: string;
  multiple?: number;
  reason: string;
  approved_by?: string | null;
  diversion_date: string;
  created_at: string;
  updated_at?: string;
  can_modify?: boolean;
  status: DiversionStatus;
  ppc_approved_by?: string | null;
  ppc_approved_at?: string | null;
  ppc_rejection_reason?: string | null;
  ppc_remarks?: string | null;
}




export type StockPlacementType = 'INCOMING_QUEUE' | 'STAGE_OUTPUT';

export type StockGenerationReason =
  | 'Opening Balance Induction'
  | 'Physical Stock Audit'
  | 'External Yard / Buffer Inbound'
  | 'Salvaged Stock Conversion'
  | 'Customer Return / Re-induction'
  | 'Other';

export interface PpcStockGeneration {
  id: string;
  generation_no: string;
  work_order_id: string;
  stage_id: string;
  stage_code: string;
  stock_type: StockPlacementType;
  pcs: number;
  meters: number;
  weight_mt: number;
  reason: string;
  heat_no?: string | null;
  lot_no?: string | null;
  remarks?: string | null;
  status: 'ACTIVE' | 'CANCELLED';
  created_by?: string | null;
  created_by_name?: string | null;
  created_at: string;
  cancelled_by?: string | null;
  cancelled_at?: string | null;
  cancellation_reason?: string | null;
  work_orders?: {
    work_order_no: string;
    customer_name: string;
    size_od?: number;
    size_wt?: number;
    grade?: string;
  };
  process_stages?: {
    stage_name: string;
    stage_code?: string;
  };
}
