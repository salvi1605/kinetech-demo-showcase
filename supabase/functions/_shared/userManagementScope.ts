// Techo de privilegios para la gestión de usuarios (update-user y create-user).
// Lógica pura, sin acceso a datos: las funciones cargan los roles y deciden aquí.
//
// Reglas:
// - super_admin gestiona a todos.
// - Nadie más gestiona a un super_admin (lo sea de forma activa o no).
// - Quien no es super_admin solo gestiona la CUENTA (contraseña, email, activar/desactivar) de usuarios
//   cuyo alcance completo esté dentro de las clínicas que administra y sin un nivel superior al suyo
//   en ninguna de ellas (dueño > admin de clínica > recepción / profesional).
// - Los ROLES de una clínica los cambia quien la administra, sin tocar a alguien de nivel superior
//   ni asignar un nivel superior al propio.

export interface RoleRow {
  role_id: string;
  clinic_id: string | null;
  active?: boolean | null;
}

export const CLINIC_ROLE_LEVEL: Record<string, number> = {
  tenant_owner: 2,
  admin_clinic: 1,
  receptionist: 0,
  health_pro: 0,
};

export const NO_PERMISSION_OVER_USER = 'No tienes permisos sobre este usuario';
export const NO_PERMISSION_FOR_ROLE = 'No tienes permisos para asignar ese rol';
export const ONLY_SUPER_ADMIN_ASSIGNS_SUPER_ADMIN = 'Solo un super_admin puede asignar el rol super_admin';
export const UNKNOWN_ROLE = 'El rol indicado no es válido';
export const CANNOT_ADD_EXISTING_USER =
  'No puedes agregar este email desde tu cuenta. Si necesitas darle acceso, pide ayuda al administrador del sistema.';

export interface CallerScope {
  isSuperAdmin: boolean;
  /** Clínicas que administra, con su nivel en cada una (1 = admin, 2 = dueño). */
  levelByClinic: Map<string, number>;
}

const isActive = (r: RoleRow) => r.active !== false && r.active !== null;

/** Recibe los roles de quien llama (activos o no; los inactivos se ignoran). */
export function buildCallerScope(roles: RoleRow[] | null | undefined): CallerScope {
  const active = (roles ?? []).filter(isActive);
  const levelByClinic = new Map<string, number>();
  for (const r of active) {
    const level = CLINIC_ROLE_LEVEL[r.role_id] ?? 0;
    if (r.clinic_id && level >= 1) {
      levelByClinic.set(r.clinic_id, Math.max(level, levelByClinic.get(r.clinic_id) ?? 0));
    }
  }
  return {
    isSuperAdmin: active.some(r => r.role_id === 'super_admin' && r.clinic_id === null),
    levelByClinic,
  };
}

export function isAdminCaller(scope: CallerScope): boolean {
  return scope.isSuperAdmin || scope.levelByClinic.size > 0;
}

/** Un objetivo con el rol super_admin queda fuera de alcance aunque el rol esté inactivo. */
export function targetIsSuperAdmin(targetRoles: RoleRow[] | null | undefined): boolean {
  return (targetRoles ?? []).some(r => r.role_id === 'super_admin');
}

function targetLevelByClinic(targetRoles: RoleRow[] | null | undefined): Map<string, number> {
  const levels = new Map<string, number>();
  for (const r of (targetRoles ?? []).filter(isActive)) {
    if (!r.clinic_id) continue;
    const level = CLINIC_ROLE_LEVEL[r.role_id] ?? 0;
    levels.set(r.clinic_id, Math.max(level, levels.get(r.clinic_id) ?? 0));
  }
  return levels;
}

/** Todo el alcance del objetivo está dentro de lo que administra quien llama, sin superarlo. */
function targetWithinScope(scope: CallerScope, targetRoles: RoleRow[] | null | undefined): boolean {
  if (targetIsSuperAdmin(targetRoles)) return false;
  for (const [clinicId, level] of targetLevelByClinic(targetRoles)) {
    const callerLevel = scope.levelByClinic.get(clinicId);
    if (callerLevel === undefined || level > callerLevel) return false;
  }
  return true;
}

/**
 * Acciones sobre la cuenta: restablecer contraseña, cambiar perfil/email, activar o desactivar.
 * targetRoles: TODOS los roles del objetivo (activos e inactivos).
 */
export function canManageAccount(
  scope: CallerScope,
  targetRoles: RoleRow[] | null | undefined,
  opts: { isSelf?: boolean } = {},
): boolean {
  if (scope.isSuperAdmin) return true;
  if (!isAdminCaller(scope)) return false;
  if (opts.isSelf) return true;
  // Debe pertenecer al equipo de quien llama…
  if (targetLevelByClinic(targetRoles).size === 0) return false;
  // …y no tener nada fuera de su alcance ni por encima de su nivel.
  return targetWithinScope(scope, targetRoles);
}

export type RoleChangeDecision =
  | { ok: true }
  | { ok: false; status: 400 | 403; error: string };

const deny = (status: 400 | 403, error: string): RoleChangeDecision => ({ ok: false, status, error });

/** Cambiar los roles de un usuario en una clínica (update_role / update_roles). */
export function canChangeRolesInClinic(
  scope: CallerScope,
  targetRoles: RoleRow[] | null | undefined,
  clinicId: string | null | undefined,
  requestedRoleIds: string[],
): RoleChangeDecision {
  if (requestedRoleIds.some(r => r !== 'super_admin' && !(r in CLINIC_ROLE_LEVEL))) {
    return deny(400, UNKNOWN_ROLE);
  }
  if (scope.isSuperAdmin) return { ok: true };
  if (requestedRoleIds.includes('super_admin')) return deny(403, ONLY_SUPER_ADMIN_ASSIGNS_SUPER_ADMIN);
  const callerLevel = clinicId ? scope.levelByClinic.get(clinicId) : undefined;
  if (callerLevel === undefined) return deny(403, 'No tienes permisos sobre la clínica destino');
  if (targetIsSuperAdmin(targetRoles)) return deny(403, NO_PERMISSION_OVER_USER);
  // Si todavía no pertenece a esta clínica, darle un rol equivale a agregarlo: misma regla que create-user.
  const alreadyInClinic = (targetRoles ?? []).some(r => r.clinic_id === clinicId);
  if (!alreadyInClinic && !targetWithinScope(scope, targetRoles)) return deny(403, NO_PERMISSION_OVER_USER);
  if ((targetLevelByClinic(targetRoles).get(clinicId as string) ?? 0) > callerLevel) {
    return deny(403, NO_PERMISSION_OVER_USER);
  }
  if (requestedRoleIds.some(r => CLINIC_ROLE_LEVEL[r] > callerLevel)) return deny(403, NO_PERMISSION_FOR_ROLE);
  return { ok: true };
}

/** Rol que se puede asignar al crear o agregar un usuario (create-user). */
export function canAssignRoleOnCreate(
  scope: CallerScope,
  clinicId: string | null | undefined,
  roleId: string,
): RoleChangeDecision {
  if (roleId === 'super_admin') {
    return scope.isSuperAdmin ? { ok: true } : deny(403, ONLY_SUPER_ADMIN_ASSIGNS_SUPER_ADMIN);
  }
  if (!(roleId in CLINIC_ROLE_LEVEL)) return deny(400, UNKNOWN_ROLE);
  if (scope.isSuperAdmin) return { ok: true };
  const callerLevel = clinicId ? scope.levelByClinic.get(clinicId) : undefined;
  if (callerLevel === undefined) return deny(403, 'No tienes permisos sobre la clínica destino');
  if (CLINIC_ROLE_LEVEL[roleId] > callerLevel) return deny(403, NO_PERMISSION_FOR_ROLE);
  return { ok: true };
}

/**
 * Agregar a una clínica a un usuario que YA existe (create-user con un email existente).
 * Solo si todo su alcance actual está dentro del de quien llama: así nadie suma a su clínica
 * a una cuenta con privilegios ajenos o superiores para después gestionarla.
 */
export function canAddExistingUser(scope: CallerScope, targetRoles: RoleRow[] | null | undefined): boolean {
  if (scope.isSuperAdmin) return true;
  return targetWithinScope(scope, targetRoles);
}
