import { createClient } from '@/lib/supabase/client';
import type { AppUserProfile, UserGroup, UserRole } from './types';

const ALL_STAGES = ['ROLLING', 'HOLLOW_HEAT_TREATMENT', 'DRAW', 'HEAT_TREATMENT', 'VDI', 'FINISHING'];

const ROLE_MAP: Record<string, { role: UserRole; group: UserGroup; title: string }> = {
  Admin: { role: 'admin', group: 'admin', title: 'PPC Administrator' },
  PPC: { role: 'manager', group: 'super_user', title: 'Plant Operations Head' },
  Production: { role: 'rolling_incharge', group: 'user', title: 'Production Operator' },
  QA: { role: 'qa_inspector', group: 'user', title: 'Quality & NDT Inspector' },
  Viewer: { role: 'auditor', group: 'user', title: 'Viewer' },
};

export function mapAppUser(row: any): AppUserProfile {
  const mapped = ROLE_MAP[row?.role] || ROLE_MAP.Viewer;
  const wc = String(row?.work_center || 'ALL');
  const name = String(row?.employee_name || row?.name || row?.email || 'User');
  const empCode = String(row?.employee_code || row?.employee_id || '');
  return {
    id: String(row?.id || ''),
    auth_user_id: String(row?.auth_user_id || row?.id || ''),
    email: String(row?.email || ''),
    name,
    employee_id: empCode,
    group: (row?.user_group || row?.group || mapped.group) as UserGroup,
    role: (['admin','manager','rolling_incharge','draw_operator','qa_inspector','finishing_operator','auditor'].includes(String(row?.role))
      ? String(row.role)
      : mapped.role) as UserRole,
    role_title: String(row?.role_title || mapped.title),
    department: String(row?.department || ''),
    shift: String(row?.shift || ''),
    work_center: wc,
    allowed_stages: (() => {
      let stages: string[];
      if (Array.isArray(row?.allowed_stages) && row.allowed_stages.length > 0) {
        stages = [...row.allowed_stages];
      } else if (wc === 'ALL') {
        stages = [...ALL_STAGES];
      } else if (wc === 'HOLLOW_HEAT_TREATMENT' || wc === 'HEAT_TREATMENT') {
        stages = ['HOLLOW_HEAT_TREATMENT', 'HEAT_TREATMENT'];
      } else if (wc === 'BAND_SAW' || wc === 'IP_CUTTING' || wc === 'FINISHING') {
        stages = ['BAND_SAW', 'IP_CUTTING', 'FINISHING'];
      } else {
        stages = [wc];
      }
      // Business rule: hollow heat treatment and final heat treatment users can work on both work centers
      if (stages.includes('HOLLOW_HEAT_TREATMENT') && !stages.includes('HEAT_TREATMENT')) {
        stages.push('HEAT_TREATMENT');
      } else if (stages.includes('HEAT_TREATMENT') && !stages.includes('HOLLOW_HEAT_TREATMENT')) {
        stages.push('HOLLOW_HEAT_TREATMENT');
      }
      // Business rule: Band Saw (including IP Cutting) and Finishing operators have mutual permissions
      if (stages.includes('BAND_SAW') || stages.includes('IP_CUTTING') || stages.includes('FINISHING')) {
        if (!stages.includes('BAND_SAW')) stages.push('BAND_SAW');
        if (!stages.includes('IP_CUTTING')) stages.push('IP_CUTTING');
        if (!stages.includes('FINISHING')) stages.push('FINISHING');
      }
      return stages;
    })(),
    default_stage: row?.default_stage || (wc === 'ALL' ? 'HOT_ROLLING' : wc),
    permissions: row?.permissions || (typeof row?.user_metadata?.permissions === 'object' ? row.user_metadata.permissions : undefined),
    phone: String(row?.phone || ''),
    avatar_color: String(row?.avatar_color || ''),
    active: row?.active !== false,
    created_at: String(row?.created_at || new Date().toISOString()),
    last_login: row?.last_login || undefined,
  };
}

let cachedUser: AppUserProfile | null = null;
let cachedUserTimestamp = 0;
const USER_CACHE_TTL_MS = 60000;

export function invalidateCurrentUserCache() {
  cachedUser = null;
  cachedUserTimestamp = 0;
  if (typeof window !== 'undefined') {
    try {
      sessionStorage.removeItem('cached_app_user');
    } catch {}
  }
}

export async function getCurrentAppUser(forceRefresh = false, providedUser?: any): Promise<AppUserProfile | null> {
  if (!forceRefresh && cachedUser && Date.now() - cachedUserTimestamp < USER_CACHE_TTL_MS) {
    return cachedUser;
  }

  // Fast restore from sessionStorage across page navigation
  if (!forceRefresh && typeof window !== 'undefined') {
    try {
      const stored = sessionStorage.getItem('cached_app_user');
      if (stored) {
        const parsed = JSON.parse(stored);
        if (parsed?.profile && Date.now() - (parsed.timestamp || 0) < USER_CACHE_TTL_MS) {
          cachedUser = parsed.profile;
          cachedUserTimestamp = parsed.timestamp;
          return cachedUser;
        }
      }
    } catch {}
  }

  const supabase = createClient();
  let authUser = providedUser;

  if (!authUser) {
    // 1. Try getSession first (<1ms local storage read, no network delay)
    try {
      const { data: sessionData } = await supabase.auth.getSession();
      if (sessionData?.session?.user) {
        authUser = sessionData.session.user;
      }
    } catch {}

    // 2. Fallback to network getUser if session not found locally
    if (!authUser) {
      const { data: auth, error: authError } = await supabase.auth.getUser();
      if (authError || !auth.user) {
        cachedUser = null;
        return null;
      }
      authUser = auth.user;
    }
  }

  if (!authUser) {
    cachedUser = null;
    return null;
  }

  let { data, error } = await supabase
    .from('app_users')
    .select('*')
    .eq('auth_user_id', authUser.id)
    .maybeSingle();

  // If not found by auth_user_id, attempt to match by email
  if (!data && authUser.email) {
    const { data: byEmail } = await supabase
      .from('app_users')
      .select('*')
      .ilike('email', authUser.email)
      .maybeSingle();

    if (byEmail) {
      data = byEmail;
      // Auto-link auth_user_id asynchronously in background
      void supabase
        .from('app_users')
        .update({ auth_user_id: authUser.id })
        .eq('id', byEmail.id);
    }
  }

  // If still not present in app_users, construct an active session user from Supabase Auth metadata
  if (!data) {
    const meta = authUser.user_metadata || {};
    const appMeta = authUser.app_metadata || {};
    const isAdmin =
      meta.role === 'Admin' ||
      meta.user_group === 'admin' ||
      appMeta.role === 'Admin' ||
      appMeta.role === 'admin' ||
      meta.is_admin === true;
    const profile = mapAppUser({
      id: authUser.id,
      auth_user_id: authUser.id,
      email: authUser.email,
      employee_name: meta.full_name || meta.name || authUser.email?.split('@')[0] || 'User',
      role: isAdmin ? 'Admin' : (meta.role || 'Viewer'),
      user_group: isAdmin ? 'admin' : (meta.user_group || 'user'),
      work_center: meta.work_center || 'ALL',
      permissions: meta.permissions,
      allowed_stages: meta.allowed_stages,
      default_stage: meta.default_stage,
      user_metadata: meta,
      active: true,
    });
    cachedUser = profile;
    cachedUserTimestamp = Date.now();
    if (typeof window !== 'undefined') {
      try {
        sessionStorage.setItem('cached_app_user', JSON.stringify({ profile, timestamp: cachedUserTimestamp }));
      } catch {}
    }
    return profile;
  }

  if (error || data.active === false) {
    cachedUser = null;
    return null;
  }

  // Merge app_users table row with auth user_metadata so permissions and custom assignments are fully retained
  const meta = authUser.user_metadata || {};
  const appMeta = authUser.app_metadata || {};
  const isAdmin =
    data.role === 'Admin' ||
    data.user_group === 'admin' ||
    meta.role === 'Admin' ||
    meta.user_group === 'admin' ||
    appMeta.role === 'Admin' ||
    appMeta.role === 'admin' ||
    meta.is_admin === true;

  const profile = mapAppUser({
    ...meta,
    ...data,
    user_metadata: meta,
    user_group: isAdmin ? 'admin' : (data.user_group || meta.user_group),
    permissions: data.permissions || meta.permissions,
    allowed_stages: data.allowed_stages || meta.allowed_stages,
    default_stage: data.default_stage || meta.default_stage,
  });
  cachedUser = profile;
  cachedUserTimestamp = Date.now();
  if (typeof window !== 'undefined') {
    try {
      sessionStorage.setItem('cached_app_user', JSON.stringify({ profile, timestamp: cachedUserTimestamp }));
    } catch {}
  }
  return profile;
}

export async function getAppUsers(): Promise<AppUserProfile[]> {
  const supabase = createClient();
  const { data, error } = await supabase.from('app_users').select('*').order('employee_name');
  if (error || !Array.isArray(data)) return [];
  return data.map(mapAppUser);
}
