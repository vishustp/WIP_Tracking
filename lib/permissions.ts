'use client';

import { useState, useEffect, useCallback } from 'react';
import type { AppUserProfile, UserGroup, UserRole, AccessLevel, FormPermissions } from './users/types';
import { getCurrentAppUser } from './users/client';
import { createClient } from './supabase/client';
import { StageCode } from '@/types';
import { useOptionalUserSession } from '@/contexts/UserSessionContext';

export const STAGE_TO_PERMISSION_KEY: Record<string, keyof FormPermissions> = {
  HOT_ROLLING: 'production_hot_rolling',
  HTC: 'production_htc',
  ROLLING: 'production_rolling',
  HOLLOW_HEAT_TREATMENT: 'production_hollow_ht',
  DRAW: 'production_draw',
  PILGER: 'production_pilger',
  HEAT_TREATMENT: 'production_ht',
  BAND_SAW: 'production_band_saw',
  IP_CUTTING: 'production_band_saw',
  VDI: 'production_vdi',
  FINISHING: 'production_finishing',
};

export const MODULE_DEFINITIONS: {
  key: keyof FormPermissions;
  label: string;
  category: 'production' | 'planning' | 'tools';
  description: string;
}[] = [
  // Production Entry Stations
  { key: 'production_hot_rolling', label: 'Hot Rolling Mill', category: 'production', description: 'Mother hollow piercing, rolling, and initial hot sizing' },
  { key: 'production_htc', label: 'HTC', category: 'production', description: 'Hot test dimensional check and surface QC inspection' },
  { key: 'production_rolling', label: 'Rolling Mill (Legacy)', category: 'production', description: 'Legacy rolling entry station' },
  { key: 'production_hollow_ht', label: 'Hollow Heat Treatment', category: 'production', description: 'Mother hollow annealing and stress relief prior to draw' },
  { key: 'production_draw', label: 'Cold Draw Bench & Pilger', category: 'production', description: 'Cold drawing and dimensional reduction' },
  { key: 'production_pilger', label: 'Cold Pilger Mill', category: 'production', description: 'Cold periodic roll reduction for stainless & precision seamless tubes' },
  { key: 'production_ht', label: 'Final Heat Treatment', category: 'production', description: 'Final austenitizing, quenching & tempering' },
  { key: 'production_band_saw', label: 'Band Saw Cutting', category: 'production', description: 'Multi-length cutting and crop end separation' },
  { key: 'production_vdi', label: 'VDI / QC Inspection', category: 'production', description: 'Visual, dimensional, hydro, and NDT QC tests' },
  { key: 'production_finishing', label: 'Finishing Line & Packing', category: 'production', description: 'Final straightening, facing, coating, and bundling' },

  // Planning & Management Modules
  { key: 'work_order', label: 'Customer Work Orders', category: 'planning', description: 'Work order creation, specification master, and status' },
  { key: 'rolling_plan', label: 'Rolling Plans', category: 'planning', description: 'Mother hollow schedule allocation and campaign planning' },
  { key: 'diversion', label: 'Pipe Diversion Planning', category: 'planning', description: 'Physical WIP transfer and reallocation between orders' },

  // Tools & Analytics
  { key: 'excel_import', label: 'Excel Bulk Importer', category: 'tools', description: 'Bulk spreadsheet upload and data migration' },
  { key: 'reports', label: 'Reports & Tracking Sheets', category: 'tools', description: 'WIP reports, stage production, and order tracking' },
  { key: 'admin_panel', label: 'Admin Control Panel', category: 'tools', description: 'User management, permissions, and guardrails' },
];

export function getDefaultPermissions(group: UserGroup, workCenter: string): FormPermissions {
  if (group === 'admin') {
    return {
      production_hot_rolling: 'edit',
      production_htc: 'edit',
      production_rolling: 'edit',
      production_hollow_ht: 'edit',
      production_draw: 'edit',
      production_pilger: 'edit',
      production_ht: 'edit',
      production_band_saw: 'edit',
      production_vdi: 'edit',
      production_finishing: 'edit',
      work_order: 'edit',
      rolling_plan: 'edit',
      diversion: 'edit',
      excel_import: 'edit',
      reports: 'edit',
      admin_panel: 'edit',
    };
  }

  if (group === 'super_user') {
    return {
      production_hot_rolling: 'edit',
      production_htc: 'edit',
      production_rolling: 'edit',
      production_hollow_ht: 'edit',
      production_draw: 'edit',
      production_pilger: 'edit',
      production_ht: 'edit',
      production_band_saw: 'edit',
      production_vdi: 'edit',
      production_finishing: 'edit',
      work_order: 'view',
      rolling_plan: 'edit',
      diversion: 'edit',
      excel_import: 'view',
      reports: 'edit',
      admin_panel: 'none',
    };
  }

  // Regular User: Edit assigned work center, View others
  return {
    production_hot_rolling: workCenter === 'ALL' || workCenter === 'HOT_ROLLING' || workCenter === 'ROLLING' ? 'edit' : 'view',
    production_htc: workCenter === 'ALL' || workCenter === 'HTC' || workCenter === 'QA' || workCenter === 'VDI' ? 'edit' : 'view',
    production_rolling: workCenter === 'ALL' || workCenter === 'HOT_ROLLING' || workCenter === 'ROLLING' ? 'edit' : 'view',
    production_hollow_ht: workCenter === 'ALL' || workCenter === 'HOLLOW_HEAT_TREATMENT' || workCenter === 'HEAT_TREATMENT' ? 'edit' : 'view',
    production_draw: workCenter === 'ALL' || workCenter === 'DRAW' ? 'edit' : 'view',
    production_pilger: workCenter === 'ALL' || workCenter === 'PILGER' ? 'edit' : 'view',
    production_ht: workCenter === 'ALL' || workCenter === 'HEAT_TREATMENT' || workCenter === 'HOLLOW_HEAT_TREATMENT' ? 'edit' : 'view',
    production_band_saw: workCenter === 'ALL' || workCenter === 'BAND_SAW' || workCenter === 'FINISHING' ? 'edit' : 'view',
    production_vdi: workCenter === 'ALL' || workCenter === 'VDI' || workCenter === 'QA' || workCenter === 'HTC' ? 'edit' : 'view',
    production_finishing: workCenter === 'ALL' || workCenter === 'FINISHING' || workCenter === 'BAND_SAW' ? 'edit' : 'view',
    work_order: 'view',
    rolling_plan: 'view',
    diversion: (workCenter === 'ALL' || workCenter === 'DRAW' || workCenter === 'PILGER') ? 'edit' : 'view',
    excel_import: 'none',
    reports: 'view',
    admin_panel: 'none',
  };
}

export type PermissionAction =
  | 'delete_production_entry'
  | 'edit_production_entry'
  | 'create_production_entry'
  | 'delete_rolling_plan'
  | 'create_rolling_plan'
  | 'edit_rolling_plan'
  | 'create_diversion'
  | 'delete_diversion'
  | 'import_work_orders'
  | 'manage_users'
  | 'access_admin_panel'
  | 'modify_settings'
  | 'view_audit_logs'
  | 'system_reset';

export interface GroupConfig {
  group: UserGroup;
  name: string;
  badgeClass: string;
  iconColor: string;
  description: string;
  capabilities: string[];
}

export const GROUP_CONFIGS: Record<UserGroup, GroupConfig> = {
  admin: {
    group: 'admin',
    name: 'Admin Group',
    badgeClass: 'bg-blue-600 text-white border-blue-500',
    iconColor: 'text-blue-500',
    description: 'Master authority: Delete data from any work center, add/edit/remove users, and modify any system settings.',
    capabilities: [
      'Delete data across all work centers',
      'Add, edit, and remove user accounts & security PINs',
      'Modify system settings, guardrails, and process routes',
      'Create and manage rolling plans & pipe diversions',
      'Full audit trail and system maintenance',
    ],
  },
  super_user: {
    group: 'super_user',
    name: 'Super User Group',
    badgeClass: 'bg-purple-600 text-white border-purple-500',
    iconColor: 'text-purple-500',
    description: 'Global plant authority: Can delete and edit data from ANY work center across the factory floor.',
    capabilities: [
      'Delete and void production entries from ANY work center',
      'Edit unfinalized production logs in all work centers',
      'Create, edit, and delete rolling plans and pipe diversions',
      'Import and manage work orders',
      'View plant performance reports and audit logs',
    ],
  },
  user: {
    group: 'user',
    name: 'User Group',
    badgeClass: 'bg-amber-600 text-white border-amber-500',
    iconColor: 'text-amber-500',
    description: 'Work Center Operators: Can only create, edit, and delete data from their specifically assigned work center.',
    capabilities: [
      'Create production entries for assigned work center',
      'Edit production logs for assigned work center only',
      'Delete unfinalized entries in assigned work center only',
      'Execute same-work-center pipe diversions (Cold Draw Bench & Pilger Mill operators)',
      'Cannot delete or edit data from other work centers',
      'No user management or system settings access',
    ],
  },
};

export const WORK_CENTER_LABELS: Record<string, string> = {
  ALL: 'All Work Centers (Global)',
  HOT_ROLLING: 'Hot Rolling & Piercing Mill',
  HTC: 'HTC',
  ROLLING: 'Hot Rolling & Piercing Mill (Legacy)',
  HOLLOW_HEAT_TREATMENT: 'Hollow Heat Treatment & Annealing',
  DRAW: 'Cold Draw Bench & Pilgering',
  PILGER: 'Cold Pilger Mill',
  HEAT_TREATMENT: 'Final Heat Treatment & QA Lab',
  BAND_SAW: 'Band Saw Cutting Station',
  IP_CUTTING: 'IP Cutting (Band Saw)',
  VDI: 'Visual Dimension Inspection (VDI / QC)',
  FINISHING: 'Finishing, Straightening & Dispatch',
};

export function getGroupConfig(group?: UserGroup | string | null): GroupConfig {
  if (!group || !(group in GROUP_CONFIGS)) {
    return GROUP_CONFIGS.admin;
  }
  return GROUP_CONFIGS[group as UserGroup];
}

/**
 * Only Admin Group can switch active profiles or modify user roles/accounts
 */
export function canSwitchProfile(user: AppUserProfile | null | undefined): boolean {
  return user?.group === 'admin';
}

/**
 * Only Admin Group can edit and save profile identity and security settings
 */
export function canEditProfile(user: AppUserProfile | null | undefined): boolean {
  return user?.group === 'admin';
}

/**
 * Checks if a specific sidebar/navigation route is visible for a user group
 */
export function isRouteVisibleForGroup(group: UserGroup, href: string): boolean {
  if (group === 'admin') {
    return true; // Admin has visibility to all routes & forms
  }

  if (group === 'super_user') {
    // Super User has visibility to all planning, production, spec master, and reporting forms, but not Admin Settings / Admin Panel
    if (href === '/admin/spec-master' || href === '/spec-master') return true;
    return !['/admin', '/settings'].includes(href);
  }

  // User Group (Shop Floor Operator):
  // ONLY Production Entry, Band Saw Cutting, Standard Shop Floor Reports (Pending Orders, WIP, Production), Dashboard, User Profile, and Spec Master are visible.
  // PPC planning forms (Work Orders, Excel Import, Rolling Planning, Diversion Planning), PPC Reports (Rolling Plans, Diversions), and Admin/Settings are strictly RESTRICTED to PPC / Admin group.
  const allowedUserRoutes = [
    '/production',
    '/band-saw',
    '/qc',
    '/qc/vdi',
    '/vdi',
    '/dashboard',
    '/profile',
    '/admin/spec-master',
    '/spec-master',
    '/order-priority',
    '/reports/daily-plan',
    '/reports/pending-orders',
    '/reports/process-sheet',
    '/reports/wip',
    '/reports/production',
    '/reports/tracking',
    '/reports/aging',
    '/reports/rolling-plans',
    '/reports/diversions',
    '/reports/scrap',
    '/reports/training',
    '/rejections',
    '/reports/rejections',
    '/reports/mill-rejections',
    '/hollow-bank',
    '/reports/stock-generation',
  ];

  return allowedUserRoutes.some((allowed) => href === allowed || href.startsWith(allowed + '/'));
}

/**
 * Checks if a specific sidebar/navigation route is visible for a user profile
 * Respects custom permissions set by Admin in the Control Center
 */
export function isRouteVisible(user: AppUserProfile | null | undefined, href: string): boolean {
  if (!user) {
    return isRouteVisibleForGroup('user', href);
  }
  const group: UserGroup = user.group || (user.role === 'admin' ? 'admin' : user.role === 'manager' ? 'super_user' : 'user');
  if (group === 'admin') return true;

  if (['/dashboard', '/profile'].includes(href)) return true;
  if (href === '/admin/spec-master' || href === '/spec-master') return true;

  const perms = user.permissions || getDefaultPermissions(group, user.work_center);

  // Unified Daily Planning Console is strictly restricted to PPC planners, managers, and admins
  if (href === '/daily-plans' || href.startsWith('/daily-plans/')) {
    return isPpcOrAdminUser(user, group) || perms.rolling_plan === 'edit' || perms.work_order === 'edit';
  }

  // Check specific route mappings against user's custom permissions or defaults
  if (
    href === '/work-orders' ||
    href.startsWith('/work-orders/') ||
    href === '/order-priority' ||
    href.startsWith('/order-priority/')
  ) {
    return perms.work_order === 'edit' || perms.work_order === 'view' || perms.rolling_plan === 'edit' || perms.rolling_plan === 'view';
  }
  if (href === '/rolling-plans' || href.startsWith('/rolling-plans/')) {
    return perms.rolling_plan === 'edit' || perms.rolling_plan === 'view';
  }
  if (href === '/diversions' || href.startsWith('/diversions/') || href === '/hollow-bank' || href.startsWith('/hollow-bank/')) {
    const userWcCode = (user?.work_center || user?.default_stage || '').toUpperCase();
    const isOperatorWc = userWcCode === 'DRAW' || userWcCode === 'PILGER';
    return perms.diversion === 'edit' || perms.diversion === 'view' || isPpcOrAdminUser(user, group) || isOperatorWc;
  }
  if (href === '/excel-import' || href.startsWith('/excel-import/')) {
    return perms.excel_import === 'edit' || perms.excel_import === 'view';
  }
  if (href === '/stock-generation' || href.startsWith('/stock-generation/')) {
    return isPpcOrAdminUser(user, group) || perms.work_order === 'edit' || perms.rolling_plan === 'edit';
  }
  if (href === '/rejections' || href.startsWith('/rejections/')) {
    return true;
  }
  if (href === '/band-saw' || href.startsWith('/band-saw/')) {
    return perms.production_band_saw !== 'none' || isUserAuthorizedForStage(user, 'BAND_SAW');
  }
  if (href === '/qc' || href.startsWith('/qc/')) {
    return perms.production_vdi !== 'none' || isUserAuthorizedForStage(user, 'VDI');
  }
  if (href === '/production' || href.startsWith('/production/')) {
    return (
      perms.production_hot_rolling !== 'none' ||
      perms.production_htc !== 'none' ||
      perms.production_rolling !== 'none' ||
      perms.production_hollow_ht !== 'none' ||
      perms.production_draw !== 'none' ||
      perms.production_ht !== 'none' ||
      perms.production_finishing !== 'none' ||
      perms.production_band_saw !== 'none' ||
      perms.production_vdi !== 'none'
    );
  }
  if (href.startsWith('/reports/')) {
    // Daily Planning report can be accessed by anyone across the plant
    if (href === '/reports/daily-plan' || href.startsWith('/reports/daily-plan/')) {
      return true;
    }
    return perms.reports !== 'none';
  }
  if (href === '/admin' || href === '/settings') {
    return perms.admin_panel === 'edit' || perms.admin_panel === 'view';
  }

  return isRouteVisibleForGroup(group, href);
}

/**
 * Checks whether user has full access (create/edit/delete) to the QC / VDI inspection form.
 * PPC, QC, Admin, and Super User have full access. Other users have read-only access.
 */
export function isUserAuthorizedForQc(user: AppUserProfile | null | undefined): boolean {
  if (!user) return false;
  if (user.group === 'admin' || user.group === 'super_user') return true;

  const dept = (user.department || '').toUpperCase();
  if (dept.includes('PPC') || dept.includes('QC') || dept.includes('QA') || dept.includes('QUALITY')) return true;

  const role = (user.role || '').toLowerCase();
  if (role === 'admin' || role === 'manager' || role === 'qa_inspector') return true;

  const wc = (user.work_center || '').toUpperCase();
  if (wc === 'QC' || wc === 'QA' || wc === 'ALL') return true;

  return false;
}

/**
 * Validates if a user profile is authorized to operate, record, edit, or delete for a specific work center.
 * Business Rule: Users assigned to either Hollow Heat Treatment (HOLLOW_HEAT_TREATMENT)
 * or Final Heat Treatment (HEAT_TREATMENT) have mutual permissions to work on BOTH furnace work centers.
 */
export function isUserAuthorizedForStage(user: AppUserProfile | null | undefined, stageCode: string): boolean {
  if (!user) return false;
  if (user.group === 'admin' || user.group === 'super_user') return true;

  const customPerms = user.permissions;
  if (customPerms) {
    const stagePermKey = STAGE_TO_PERMISSION_KEY[stageCode];
    if (stagePermKey && customPerms[stagePermKey] === 'edit') return true;
    if (
      (stageCode === 'BAND_SAW' || stageCode === 'IP_CUTTING' || stageCode === 'FINISHING') &&
      (customPerms.production_band_saw === 'edit' || customPerms.production_finishing === 'edit')
    ) {
      return true;
    }
    if (
      (stageCode === 'HOLLOW_HEAT_TREATMENT' || stageCode === 'HEAT_TREATMENT') &&
      (customPerms.production_hollow_ht === 'edit' || customPerms.production_ht === 'edit')
    ) {
      return true;
    }
  }

  const userWc = user.work_center;
  const userDef = user.default_stage;
  const userAllowed = Array.isArray(user.allowed_stages) ? user.allowed_stages : [];

  // Global work center assignment
  if (userWc === 'ALL' || userAllowed.includes('ALL')) {
    return true;
  }

  // Direct assignment
  if (userWc === stageCode || userDef === stageCode || userAllowed.includes(stageCode)) {
    return true;
  }

  // Joint Furnace Work Centers Rule:
  // Hollow Heat Treatment & Final Heat Treatment operators can operate on both furnace work centers
  const isTargetFurnace = stageCode === 'HOLLOW_HEAT_TREATMENT' || stageCode === 'HEAT_TREATMENT';
  if (isTargetFurnace) {
    const hasFurnacePrivilege =
      userWc === 'HOLLOW_HEAT_TREATMENT' ||
      userWc === 'HEAT_TREATMENT' ||
      userDef === 'HOLLOW_HEAT_TREATMENT' ||
      userDef === 'HEAT_TREATMENT' ||
      userAllowed.includes('HOLLOW_HEAT_TREATMENT') ||
      userAllowed.includes('HEAT_TREATMENT');
    if (hasFurnacePrivilege) return true;
  }

  // Joint Band Saw & Finishing Work Centers Rule:
  // Band Saw (BAND_SAW, IP_CUTTING) & Finishing (FINISHING) operators have mutual permissions to work on BOTH work centers
  const isTargetBandSawOrFinishing = stageCode === 'BAND_SAW' || stageCode === 'IP_CUTTING' || stageCode === 'FINISHING';
  if (isTargetBandSawOrFinishing) {
    const hasBandSawOrFinishingPrivilege =
      userWc === 'BAND_SAW' ||
      userWc === 'IP_CUTTING' ||
      userWc === 'FINISHING' ||
      userDef === 'BAND_SAW' ||
      userDef === 'IP_CUTTING' ||
      userDef === 'FINISHING' ||
      userAllowed.includes('BAND_SAW') ||
      userAllowed.includes('IP_CUTTING') ||
      userAllowed.includes('FINISHING');
    if (hasBandSawOrFinishingPrivilege) return true;
  }

  return false;
}

/**
 * Validates if the user is authorized to delete a production entry for a specific work center stage
 */
export function checkCanDelete(user: AppUserProfile | null | undefined, stageCode: string): {
  allowed: boolean;
  reason?: string;
} {
  if (!user) return { allowed: false, reason: 'Unauthenticated session' };

  if (user.group === 'admin') {
    return { allowed: true, reason: 'Admin Group has global deletion privileges across all work centers.' };
  }

  if (user.group === 'super_user') {
    return { allowed: true, reason: 'Super User Group can delete data from any work center.' };
  }

  if (user.group === 'user') {
    const isAssigned = isUserAuthorizedForStage(user, stageCode);
    if (isAssigned) {
      const isJointFurnace = (stageCode === 'HOLLOW_HEAT_TREATMENT' || stageCode === 'HEAT_TREATMENT') &&
        user.work_center !== stageCode;
      const isJointBandSawFinishing = (stageCode === 'BAND_SAW' || stageCode === 'IP_CUTTING' || stageCode === 'FINISHING') &&
        user.work_center !== stageCode;
      return {
        allowed: true,
        reason: isJointFurnace
          ? `User Group operator authorized for ${WORK_CENTER_LABELS[stageCode] || stageCode} (Joint Furnace authorization).`
          : isJointBandSawFinishing
          ? `User Group operator authorized for ${WORK_CENTER_LABELS[stageCode] || stageCode} (Joint Band Saw & Finishing authorization).`
          : `User Group operator authorized for ${WORK_CENTER_LABELS[stageCode] || stageCode}.`,
      };
    }
    return {
      allowed: false,
      reason: `Access Denied: User group can only delete data from their assigned work center (${WORK_CENTER_LABELS[user.work_center] || user.work_center}). This record belongs to ${WORK_CENTER_LABELS[stageCode] || stageCode}.`,
    };
  }

  return { allowed: false, reason: 'Deletion unauthorized.' };
}

/**
 * Validates if the user is authorized to edit a production entry for a specific work center stage
 */
export function checkCanEdit(user: AppUserProfile | null | undefined, stageCode: string): {
  allowed: boolean;
  reason?: string;
} {
  if (!user) return { allowed: false, reason: 'Unauthenticated session' };

  if (user.group === 'admin' || user.group === 'super_user') {
    return { allowed: true };
  }

  if (user.group === 'user') {
    const isAssigned = isUserAuthorizedForStage(user, stageCode);
    if (isAssigned) {
      return { allowed: true };
    }
    return {
      allowed: false,
      reason: `Access Denied: User group can only edit data from their assigned work center (${WORK_CENTER_LABELS[user.work_center] || user.work_center}). This entry is from ${WORK_CENTER_LABELS[stageCode] || stageCode}.`,
    };
  }

  return { allowed: false, reason: 'Editing unauthorized.' };
}

/**
 * Validates if the user is authorized to create/record a production entry for a specific work center stage
 */
export function checkCanCreate(user: AppUserProfile | null | undefined, stageCode: string): {
  allowed: boolean;
  reason?: string;
} {
  if (!user) return { allowed: false, reason: 'Unauthenticated session' };

  if (user.group === 'admin' || user.group === 'super_user') {
    return { allowed: true };
  }

  if (user.group === 'user') {
    const isAssigned = isUserAuthorizedForStage(user, stageCode);
    if (isAssigned) {
      return { allowed: true };
    }
    return {
      allowed: false,
      reason: `User is assigned to ${WORK_CENTER_LABELS[user.work_center] || user.work_center}. Switch to your authorized work center to record production.`,
    };
  }

  return { allowed: false, reason: 'Recording unauthorized.' };
}

/**
 * Only Admin Group can add, edit, remove, or manage users
 */
export function checkCanManageUsers(user: AppUserProfile | null | undefined): {
  allowed: boolean;
  reason?: string;
} {
  if (user?.group === 'admin') {
    return { allowed: true };
  }
  return {
    allowed: false,
    reason: 'Access Denied: Only Admin Group accounts can add, edit, or remove users.',
  };
}

/**
 * Only Admin Group can modify system settings, guardrails, routes, and reset data
 */
export function checkCanModifySettings(user: AppUserProfile | null | undefined): {
  allowed: boolean;
  reason?: string;
} {
  if (user?.group === 'admin') {
    return { allowed: true };
  }
  return {
    allowed: false,
    reason: 'Access Denied: Only Admin Group can modify system settings and guardrails.',
  };
}

/**
 * Admin and Super User groups can create and manage rolling plans & pipe diversions
 */
export function checkCanManagePlans(user: AppUserProfile | null | undefined): {
  allowed: boolean;
  reason?: string;
} {
  if (user?.group === 'admin' || user?.group === 'super_user') {
    return { allowed: true };
  }
  if (
    user?.permissions?.rolling_plan === 'edit' ||
    user?.permissions?.diversion === 'edit' ||
    user?.permissions?.work_order === 'edit'
  ) {
    return { allowed: true };
  }
  return {
    allowed: false,
    reason: 'Rolling plans, diversions, and work order operations require Admin Group, Super User Group, or custom Admin edit permissions.',
  };
}

/**
 * Checks if the user is authorized to close a rolling plan:
 * Allowed for PPC/Admin and Hotmill users.
 */
export function checkCanCloseRollingPlan(user: AppUserProfile | null | undefined): boolean {
  if (!user) return false;

  // 1. PPC or Admin authority
  const group = (user.group || (user.role === 'admin' ? 'admin' : user.role === 'manager' ? 'super_user' : 'user')) as UserGroup;
  if (isPpcOrAdminUser(user, group)) return true;
  if (user.permissions?.rolling_plan === 'edit') return true;

  // 2. Hotmill users (assigned to Hot Rolling or with Hot Rolling recording permissions)
  const wc = String(user.work_center || '').toUpperCase();
  const defStage = String(user.default_stage || '').toUpperCase();
  const allowed = Array.isArray(user.allowed_stages)
    ? user.allowed_stages.map((s: string) => String(s).toUpperCase())
    : [];
  const perms = user.permissions || {};

  if (
    wc === 'HOT_ROLLING' ||
    wc === 'ROLLING' ||
    defStage === 'HOT_ROLLING' ||
    defStage === 'ROLLING' ||
    allowed.includes('HOT_ROLLING') ||
    allowed.includes('ROLLING') ||
    perms.production_hot_rolling === 'edit' ||
    perms.production_rolling === 'edit'
  ) {
    return true;
  }

  return false;
}

/**
 * Form accessibility descriptors and checking for 3-tier user groups
 */
export interface FormAccessResult {
  formKey: string;
  formTitle: string;
  isAllowed: boolean;
  mode: 'full' | 'view_only';
  canSubmit: boolean;
  canEdit: boolean;
  canDelete: boolean;
  group: UserGroup;
  groupName: string;
  userWorkCenter: string;
  userWorkCenterLabel: string;
  authorizedGroups: string[];
  bannerTitle: string;
  bannerMessage: string;
  reason?: string;
}

export function getFormAccess(
  user: AppUserProfile | null | undefined,
  formKey: 'rolling_plan' | 'production_entry' | 'diversion' | 'work_order' | 'excel_import' | 'admin_panel' | 'settings' | 'reports',
  stageCode?: string
): FormAccessResult {
  const group: UserGroup = user?.group || (user?.role === 'admin' ? 'admin' : user?.role === 'manager' ? 'super_user' : 'user');
  const groupCfg = getGroupConfig(group);
  const wc = user?.work_center || (group === 'admin' || group === 'super_user' ? 'ALL' : user?.default_stage || 'ROLLING');
  const wcLabel = WORK_CENTER_LABELS[wc] || wc;
  const isAuditor = user?.role === 'auditor';

  // Check if Admin has configured explicit custom permissions for this user
  const customPerms = user?.permissions;

  // 1. Production Entry Form
  if (formKey === 'production_entry') {
    const targetStage = stageCode || 'ROLLING';
    const targetStageLabel = WORK_CENTER_LABELS[targetStage] || targetStage;
    const stagePermKey = STAGE_TO_PERMISSION_KEY[targetStage] || 'production_rolling';
    let customAccess = customPerms ? customPerms[stagePermKey] : undefined;

    // Joint Band Saw & Finishing Rule: If one has 'edit' permission, both get 'edit'
    if (targetStage === 'BAND_SAW' || targetStage === 'IP_CUTTING' || targetStage === 'FINISHING') {
      const bandSawAccess = customPerms?.production_band_saw;
      const finishingAccess = customPerms?.production_finishing;
      if (bandSawAccess === 'edit' || finishingAccess === 'edit') {
        customAccess = 'edit';
      }
    }
    // Joint Furnace Rule: If one furnace stage has 'edit', both get 'edit'
    if (targetStage === 'HOLLOW_HEAT_TREATMENT' || targetStage === 'HEAT_TREATMENT') {
      const hhtAccess = customPerms?.production_hollow_ht;
      const htAccess = customPerms?.production_ht;
      if (hhtAccess === 'edit' || htAccess === 'edit') {
        customAccess = 'edit';
      }
    }

    if (customAccess !== undefined) {
      const isAllowed = customAccess === 'edit';
      const isView = customAccess === 'view';
      return {
        formKey,
        formTitle: `${targetStageLabel} Production Entry`,
        isAllowed,
        mode: isAllowed ? 'full' : 'view_only',
        canSubmit: isAllowed,
        canEdit: isAllowed,
        canDelete: isAllowed && (group === 'admin' || group === 'super_user' || isUserAuthorizedForStage(user, targetStage) || user?.work_center === 'ALL'),
        group,
        groupName: groupCfg.name,
        userWorkCenter: wc,
        userWorkCenterLabel: wcLabel,
        authorizedGroups: ['Admin Assigned Rights'],
        bannerTitle: isAllowed
          ? 'Work Center Operator Access (Admin Assigned)'
          : isView
          ? 'View-Only Accessibility Mode (Admin Assigned)'
          : 'Access Restricted by Admin',
        bannerMessage: isAllowed
          ? `Authorized by Admin to record shift production, edit entries, and log rejections for ${targetStageLabel}.`
          : isView
          ? `This station is in View-Only mode by Admin configuration. You can monitor queues and history, but changes are disabled.`
          : `Access to ${targetStageLabel} is restricted by Admin.`,
        reason: isAllowed ? undefined : `Permission level set to ${customAccess.toUpperCase()} by Admin.`,
      };
    }

    const isStageAssigned = isUserAuthorizedForStage(user, targetStage);
    const isAllowed = isStageAssigned && !isAuditor;
    const isJointFurnace = (targetStage === 'HOLLOW_HEAT_TREATMENT' || targetStage === 'HEAT_TREATMENT') &&
      user?.work_center !== targetStage &&
      (user?.work_center === 'HOLLOW_HEAT_TREATMENT' || user?.work_center === 'HEAT_TREATMENT');
    const isJointBandSawFinishing = (targetStage === 'BAND_SAW' || targetStage === 'IP_CUTTING' || targetStage === 'FINISHING') &&
      user?.work_center !== targetStage &&
      (user?.work_center === 'BAND_SAW' || user?.work_center === 'IP_CUTTING' || user?.work_center === 'FINISHING');

    return {
      formKey,
      formTitle: `${targetStageLabel} Production Entry`,
      isAllowed,
      mode: isAllowed ? 'full' : 'view_only',
      canSubmit: isAllowed,
      canEdit: isAllowed,
      canDelete: isAllowed,
      group,
      groupName: groupCfg.name,
      userWorkCenter: wc,
      userWorkCenterLabel: wcLabel,
      authorizedGroups: ['Admin Group', 'Super User Group', `User Group (${targetStageLabel})`],
      bannerTitle: isAllowed
        ? isJointFurnace
          ? 'Work Center Operator Access (Joint Furnace Permission)'
          : isJointBandSawFinishing
          ? 'Work Center Operator Access (Joint Band Saw & Finishing Permission)'
          : 'Work Center Operator Access'
        : 'View-Only Accessibility Mode',
      bannerMessage: isAllowed
        ? isJointFurnace
          ? `Authorized to record shift production, log rejections, and save batches for ${targetStageLabel} via Joint Furnace access.`
          : isJointBandSawFinishing
          ? `Authorized to record shift production, cut pieces, log rejections, and save batches for ${targetStageLabel} via Joint Band Saw & Finishing access.`
          : `Authorized to record shift production, log rejections, and save batches for ${targetStageLabel}.`
        : isAuditor
        ? 'Auditor role is in read-only inspection mode across all production stages.'
        : `This stage form is accessible in View-Only mode. Your user profile is assigned to ${wcLabel}. Shift logging and edits for ${targetStageLabel} are restricted to its assigned operators or Admin/Super Users.`,
      reason: isAllowed ? undefined : `Restricted to ${targetStageLabel} operators or Admin/Super Users.`,
    };
  }

  // 2. Rolling Plan Form
  if (formKey === 'rolling_plan') {
    const customAccess = customPerms?.rolling_plan;
    if (customAccess !== undefined) {
      const isAllowed = customAccess === 'edit';
      return {
        formKey,
        formTitle: 'Rolling Plan Planning & Allocation',
        isAllowed,
        mode: isAllowed ? 'full' : 'view_only',
        canSubmit: isAllowed,
        canEdit: isAllowed,
        canDelete: isAllowed && (group === 'admin' || group === 'super_user'),
        group,
        groupName: groupCfg.name,
        userWorkCenter: wc,
        userWorkCenterLabel: wcLabel,
        authorizedGroups: ['Admin Assigned Rights'],
        bannerTitle: isAllowed ? 'Full Planning Authority (Admin Assigned)' : 'View-Only Mode (Admin Assigned)',
        bannerMessage: isAllowed
          ? 'Authorized to create, allocate, edit, and void mother hollow rolling plans.'
          : 'Rolling plan scheduling is in read-only mode by Admin configuration.',
        reason: isAllowed ? undefined : `Permission level set to ${customAccess.toUpperCase()} by Admin.`,
      };
    }

    const isAllowed = (group === 'admin' || group === 'super_user') && !isAuditor;
    return {
      formKey,
      formTitle: 'Rolling Plan Planning & Allocation',
      isAllowed,
      mode: isAllowed ? 'full' : 'view_only',
      canSubmit: isAllowed,
      canEdit: isAllowed,
      canDelete: isAllowed,
      group,
      groupName: groupCfg.name,
      userWorkCenter: wc,
      userWorkCenterLabel: wcLabel,
      authorizedGroups: ['Admin Group', 'Super User Group'],
      bannerTitle: isAllowed ? 'Full Planning Authority' : 'View-Only Accessibility Mode',
      bannerMessage: isAllowed
        ? 'Authorized to create, allocate, edit, and void mother hollow rolling plans.'
        : isAuditor
        ? 'Auditor role has read-only access to view rolling schedules and allocations.'
        : 'Rolling plan scheduling is restricted to PPC Planning & Operations Head. View-only mode active.',
      reason: isAllowed ? undefined : 'Rolling plans can only be created or modified by Admin or Super User (PPC).',
    };
  }

  // 3. Pipe Diversion Form
  if (formKey === 'diversion') {
    const customAccess = customPerms?.diversion;
    if (customAccess !== undefined) {
      const isAllowed = customAccess === 'edit';
      return {
        formKey,
        formTitle: 'Physical WIP Pipe Diversion Planning',
        isAllowed,
        mode: isAllowed ? 'full' : 'view_only',
        canSubmit: isAllowed,
        canEdit: isAllowed,
        canDelete: isAllowed && (group === 'admin' || group === 'super_user'),
        group,
        groupName: groupCfg.name,
        userWorkCenter: wc,
        userWorkCenterLabel: wcLabel,
        authorizedGroups: ['Admin Assigned Rights'],
        bannerTitle: isAllowed ? 'Diversion Authorization Active (Admin Assigned)' : 'View-Only Mode (Admin Assigned)',
        bannerMessage: isAllowed
          ? 'Authorized to transfer and divert validated physical WIP between compatible orders.'
          : 'Pipe diversion reallocations are in read-only mode by Admin configuration.',
        reason: isAllowed ? undefined : `Permission level set to ${customAccess.toUpperCase()} by Admin.`,
      };
    }

    const userWcCode = (user?.work_center || user?.default_stage || '').toUpperCase();
    const isDrawOrPilgerOperator = !isAuditor && (userWcCode === 'DRAW' || userWcCode === 'PILGER');

    if (isDrawOrPilgerOperator && group !== 'admin' && group !== 'super_user') {
      return {
        formKey,
        formTitle: 'Physical WIP Pipe Diversion Planning',
        isAllowed: true,
        mode: 'full',
        canSubmit: true,
        canEdit: true,
        canDelete: false,
        group,
        groupName: groupCfg.name,
        userWorkCenter: wc,
        userWorkCenterLabel: wcLabel,
        authorizedGroups: ['Admin Group', 'Super User Group', 'Cold Draw Operator', 'Cold Pilger Operator'],
        bannerTitle: `Diversion Authorization Active (${wcLabel})`,
        bannerMessage: `Authorized to perform same-work-center material diversions within ${wcLabel}.`,
      };
    }

    const isAllowed = (group === 'admin' || group === 'super_user') && !isAuditor;
    return {
      formKey,
      formTitle: 'Physical WIP Pipe Diversion Planning',
      isAllowed,
      mode: isAllowed ? 'full' : 'view_only',
      canSubmit: isAllowed,
      canEdit: isAllowed,
      canDelete: isAllowed,
      group,
      groupName: groupCfg.name,
      userWorkCenter: wc,
      userWorkCenterLabel: wcLabel,
      authorizedGroups: ['Admin Group', 'Super User Group'],
      bannerTitle: isAllowed ? 'Diversion Authorization Active' : 'View-Only Accessibility Mode',
      bannerMessage: isAllowed
        ? 'Authorized to transfer and divert validated physical WIP between compatible orders.'
        : isAuditor
        ? 'Auditor role has read-only access to view material transfer memos and diversion history.'
        : 'Pipe diversion reallocations are restricted to PPC Planning & Operations Head. View-only mode active.',
      reason: isAllowed ? undefined : 'Diversion plans can only be created or modified by Admin or Super User (PPC).',
    };
  }

  // 4. Work Order Management
  if (formKey === 'work_order') {
    const customAccess = customPerms?.work_order;
    if (customAccess !== undefined) {
      const isAllowed = customAccess === 'edit';
      return {
        formKey,
        formTitle: 'Customer Work Orders',
        isAllowed,
        mode: isAllowed ? 'full' : 'view_only',
        canSubmit: isAllowed,
        canEdit: isAllowed,
        canDelete: isAllowed && group === 'admin',
        group,
        groupName: groupCfg.name,
        userWorkCenter: wc,
        userWorkCenterLabel: wcLabel,
        authorizedGroups: ['Admin Assigned Rights'],
        bannerTitle: isAllowed ? 'Work Order Management (Admin Assigned)' : 'View-Only Mode (Admin Assigned)',
        bannerMessage: isAllowed
          ? 'Authorized to create, edit, close, and manage customer work order specifications.'
          : 'Customer work order management is in read-only mode by Admin configuration.',
        reason: isAllowed ? undefined : `Permission level set to ${customAccess.toUpperCase()} by Admin.`,
      };
    }

    const isAllowed = group === 'admin' && !isAuditor;
    return {
      formKey,
      formTitle: 'Customer Work Orders',
      isAllowed,
      mode: isAllowed ? 'full' : 'view_only',
      canSubmit: isAllowed,
      canEdit: isAllowed,
      canDelete: isAllowed,
      group,
      groupName: groupCfg.name,
      userWorkCenter: wc,
      userWorkCenterLabel: wcLabel,
      authorizedGroups: ['Admin Group'],
      bannerTitle: isAllowed ? 'PPC Administrator Access' : 'View-Only Mode',
      bannerMessage: isAllowed
        ? 'Authorized to create, edit, close, and manage customer work order specifications.'
        : 'Work order creation and master maintenance is restricted to Admin Group accounts.',
      reason: isAllowed ? undefined : 'Restricted to Admin Group.',
    };
  }

  // 5. Excel Import Tool
  if (formKey === 'excel_import') {
    const customAccess = customPerms?.excel_import;
    if (customAccess !== undefined) {
      const isAllowed = customAccess === 'edit';
      return {
        formKey,
        formTitle: 'Excel Work Order Batch Importer',
        isAllowed,
        mode: isAllowed ? 'full' : 'view_only',
        canSubmit: isAllowed,
        canEdit: isAllowed,
        canDelete: false,
        group,
        groupName: groupCfg.name,
        userWorkCenter: wc,
        userWorkCenterLabel: wcLabel,
        authorizedGroups: ['Admin Assigned Rights'],
        bannerTitle: isAllowed ? 'Bulk Import Privileges (Admin Assigned)' : 'View-Only Mode (Admin Assigned)',
        bannerMessage: isAllowed
          ? 'Authorized to parse, validate, and bulk-load work order schedules.'
          : 'Bulk data importation is in read-only mode by Admin configuration.',
        reason: isAllowed ? undefined : `Permission level set to ${customAccess.toUpperCase()} by Admin.`,
      };
    }

    const isAllowed = group === 'admin' && !isAuditor;
    return {
      formKey,
      formTitle: 'Excel Work Order Batch Importer',
      isAllowed,
      mode: isAllowed ? 'full' : 'view_only',
      canSubmit: isAllowed,
      canEdit: isAllowed,
      canDelete: false,
      group,
      groupName: groupCfg.name,
      userWorkCenter: wc,
      userWorkCenterLabel: wcLabel,
      authorizedGroups: ['Admin Group'],
      bannerTitle: isAllowed ? 'Bulk Import Privileges' : 'View-Only Mode',
      bannerMessage: isAllowed
        ? 'Authorized to parse, validate, and bulk-load work order schedules.'
        : 'Bulk data importation is restricted to PPC Admin accounts.',
      reason: isAllowed ? undefined : 'Restricted to Admin Group.',
    };
  }

  // 6. Reports & Tracking Sheets
  if (formKey === 'reports') {
    const customAccess = customPerms?.reports;
    const isAllowed = customAccess === undefined ? true : customAccess !== 'none';
    return {
      formKey,
      formTitle: 'Reports & Tracking Sheets',
      isAllowed,
      mode: 'view_only',
      canSubmit: false,
      canEdit: false,
      canDelete: false,
      group,
      groupName: groupCfg.name,
      userWorkCenter: wc,
      userWorkCenterLabel: wcLabel,
      authorizedGroups: ['All Users'],
      bannerTitle: isAllowed ? 'Report View Access' : 'Access Restricted',
      bannerMessage: isAllowed
        ? 'Live visibility into factory work-in-progress and production metrics.'
        : 'Access to reports is restricted by Admin.',
      reason: isAllowed ? undefined : 'Restricted by Admin.',
    };
  }

  // 7. Admin Control Panel
  if (formKey === 'admin_panel') {
    const customAccess = customPerms?.admin_panel;
    const isAllowed = group === 'admin' || customAccess === 'edit';
    return {
      formKey,
      formTitle: 'Admin Control Panel',
      isAllowed,
      mode: isAllowed ? 'full' : 'view_only',
      canSubmit: isAllowed,
      canEdit: isAllowed,
      canDelete: isAllowed && group === 'admin',
      group,
      groupName: groupCfg.name,
      userWorkCenter: wc,
      userWorkCenterLabel: wcLabel,
      authorizedGroups: ['Admin Group'],
      bannerTitle: isAllowed ? 'Master System Authority' : 'Access Denied',
      bannerMessage: isAllowed
        ? 'Full administrative control over user accounts, security PINs, and system settings.'
        : 'Admin Panel is restricted exclusively to Admin Group accounts.',
      reason: isAllowed ? undefined : 'Admin Group access only.',
    };
  }

  // 7. System Settings & Guardrails
  if (formKey === 'settings') {
    const isAllowed = group === 'admin';
    return {
      formKey,
      formTitle: 'System Settings & Guardrails',
      isAllowed,
      mode: isAllowed ? 'full' : 'view_only',
      canSubmit: isAllowed,
      canEdit: isAllowed,
      canDelete: isAllowed,
      group,
      groupName: groupCfg.name,
      userWorkCenter: wc,
      userWorkCenterLabel: wcLabel,
      authorizedGroups: ['Admin Group'],
      bannerTitle: isAllowed ? 'Settings Authority' : 'Access Denied',
      bannerMessage: isAllowed
        ? 'Authorized to tune production capping thresholds, density constants, and tolerances.'
        : 'Modifying system parameters requires Admin Group authority.',
      reason: isAllowed ? undefined : 'Admin Group access only.',
    };
  }

  return {
    formKey,
    formTitle: 'System Form',
    isAllowed: false,
    mode: 'view_only',
    canSubmit: false,
    canEdit: false,
    canDelete: false,
    group,
    groupName: groupCfg.name,
    userWorkCenter: wc,
    userWorkCenterLabel: wcLabel,
    authorizedGroups: ['Admin Group'],
    bannerTitle: 'Restricted Access',
    bannerMessage: 'You do not have sufficient permissions to access this form.',
    reason: 'Access unauthorized.',
  };
}

export function checkCanPerformAction(
  user: AppUserProfile | null | undefined,
  action: PermissionAction,
  stageCode?: string
): { allowed: boolean; reason?: string } {
  const group = (user?.group || (user?.role === 'admin' ? 'admin' : user?.role === 'manager' ? 'super_user' : 'user')) as UserGroup;
  switch (action) {
    case 'delete_production_entry': return checkCanDelete(user, stageCode || user?.default_stage || 'ROLLING');
    case 'edit_production_entry': return checkCanEdit(user, stageCode || user?.default_stage || 'ROLLING');
    case 'create_production_entry': return checkCanCreate(user, stageCode || user?.default_stage || 'ROLLING');
    case 'manage_users': return checkCanManageUsers(user);
    case 'modify_settings':
    case 'system_reset': return checkCanModifySettings(user);
    case 'access_admin_panel':
      return group === 'admin' ? { allowed: true } : { allowed: false, reason: 'Admin panel is restricted to Admin Group' };
    case 'create_rolling_plan':
    case 'edit_rolling_plan':
    case 'delete_rolling_plan': {
      const custom = user?.permissions?.rolling_plan;
      if (custom !== undefined) {
        return custom === 'edit'
          ? { allowed: true }
          : { allowed: false, reason: 'Rolling plans permission is view-only or restricted by Admin' };
      }
      return checkCanManagePlans(user);
    }
    case 'create_diversion': {
      const custom = user?.permissions?.diversion;
      if (custom !== undefined) {
        return custom === 'edit'
          ? { allowed: true }
          : { allowed: false, reason: 'Diversion permission is view-only or restricted by Admin' };
      }
      const userWcCode = (user?.work_center || user?.default_stage || '').toUpperCase();
      if (userWcCode === 'DRAW' || userWcCode === 'PILGER') {
        return { allowed: true };
      }
      return checkCanManagePlans(user);
    }
    case 'delete_diversion': {
      const custom = user?.permissions?.diversion;
      if (custom !== undefined) {
        return custom === 'edit'
          ? { allowed: true }
          : { allowed: false, reason: 'Diversion permission is view-only or restricted by Admin' };
      }
      return checkCanManagePlans(user);
    }
    case 'import_work_orders': {
      const custom = user?.permissions?.excel_import || user?.permissions?.work_order;
      if (custom !== undefined) {
        return custom === 'edit'
          ? { allowed: true }
          : { allowed: false, reason: 'Import work orders permission is restricted by Admin' };
      }
      return checkCanManagePlans(user);
    }
    case 'view_audit_logs': return { allowed: true };
    default: return { allowed: false, reason: 'Action not allowed' };
  }
}

export function usePermissions() {
  const session = useOptionalUserSession();

  const [fallbackUser, setFallbackUser] = useState<AppUserProfile | null>(null);
  const [fallbackLoading, setFallbackLoading] = useState(true);

  const refreshFallbackUser = useCallback(async () => {
    try {
      setFallbackUser(await getCurrentAppUser());
    } catch {
      setFallbackUser(null);
    } finally {
      setFallbackLoading(false);
    }
  }, []);

  useEffect(() => {
    if (session) return;
    void refreshFallbackUser();
    const supabase = createClient();
    const { data: { subscription } } = supabase.auth.onAuthStateChange(() => {
      void refreshFallbackUser();
    });
    return () => subscription.unsubscribe();
  }, [session, refreshFallbackUser]);

  const user = session ? session.profile : fallbackUser;
  const isLoading = session ? session.isLoading : fallbackLoading;
  const refreshUser = session ? session.refreshUser : refreshFallbackUser;

  const group = (user?.group || (user?.role === 'admin' ? 'admin' : user?.role === 'manager' ? 'super_user' : 'user')) as UserGroup;
  const groupConfig = getGroupConfig(group);
  const workCenter = user?.work_center || (group === 'admin' || group === 'super_user' ? 'ALL' : user?.default_stage || 'ROLLING');
  const workCenterLabel = WORK_CENTER_LABELS[workCenter] || workCenter;

  const canDeleteForStage = useCallback((stageCode: string) => checkCanDelete(user, stageCode), [user]);
  const canEditForStage = useCallback((stageCode: string) => checkCanEdit(user, stageCode), [user]);
  const canCreateForStage = useCallback((stageCode: string) => checkCanCreate(user, stageCode), [user]);

  const can = useCallback(
    (action: PermissionAction, stageCode?: string): { allowed: boolean; reason?: string } => {
      return checkCanPerformAction(user, action, stageCode);
    },
    [user]
  );

  const isStageAllowed = useCallback(
    (stageCode: string): boolean => {
      return isUserAuthorizedForStage(user, stageCode);
    },
    [user]
  );

  return {
    user,
    group,
    groupConfig,
    role: user?.role,
    roleTitle: user?.role_title,
    department: user?.department,
    workCenter,
    workCenterLabel,
    isAdmin: group === 'admin',
    isSuperUser: group === 'super_user',
    isUserGroup: group === 'user',
    isLoading,
    canDeleteForStage,
    canEditForStage,
    canCreateForStage,
    can,
    isStageAllowed,
    canDeleteGlobal: group === 'admin' || group === 'super_user',
    canManageUsers: group === 'admin',
    canModifySettings: group === 'admin',
    canManagePlans:
      group === 'admin' ||
      group === 'super_user' ||
      user?.permissions?.rolling_plan === 'edit' ||
      user?.permissions?.diversion === 'edit' ||
      user?.permissions?.work_order === 'edit',
    canCloseRollingPlan: checkCanCloseRollingPlan(user),
    canManageStockGeneration: isPpcOrAdminUser(user, group),
    canManageWorkOrders:
      group === 'admin' ||
      group === 'super_user' ||
      user?.permissions?.work_order === 'edit' ||
      isPpcOrAdminUser(user, group),
    canSwitchProfile: canSwitchProfile(user),
    canEditProfile: canEditProfile(user),
    isRouteVisible: (href: string) => isRouteVisible(user, href),
    refreshUser,
  };
}

/**
 * Checks if the user belongs to PPC (Production Planning & Control) or Admin group,
 * giving them authority to manage work order lifecycle statuses, mark completion, and manage schedules.
 */
export function isPpcOrAdminUser(
  profile?: AppUserProfile | null,
  group?: UserGroup
): boolean {
  if (!profile && !group) return false;
  const grp = group || profile?.group;
  if (grp === 'admin' || grp === 'super_user') return true;
  if (profile?.permissions?.work_order === 'edit') return true;
  const roleStr = (profile?.role || '').toLowerCase();
  const titleStr = (profile?.role_title || '').toLowerCase();
  const deptStr = (profile?.department || '').toLowerCase();
  return (
    roleStr.includes('admin') ||
    roleStr.includes('manager') ||
    roleStr.includes('ppc') ||
    titleStr.includes('ppc') ||
    titleStr.includes('planning') ||
    deptStr.includes('ppc') ||
    deptStr.includes('planning')
  );
}

