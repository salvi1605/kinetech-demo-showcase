/// <reference types="bun" />
import { describe, expect, test } from 'bun:test';
import {
  buildCallerScope,
  canAddExistingUser,
  canAssignRoleOnCreate,
  canChangeRolesInClinic,
  canManageAccount,
  isAdminCaller,
  type RoleRow,
} from '../../supabase/functions/_shared/userManagementScope';

const DEMO = 'clinica-demo';
const OTRA = 'otra-clinica';
const r = (role_id: string, clinic_id: string | null, active = true): RoleRow => ({ role_id, clinic_id, active });

const admin = buildCallerScope([r('admin_clinic', DEMO)]);
const owner = buildCallerScope([r('tenant_owner', DEMO)]);
const superAdmin = buildCallerScope([r('super_admin', null), r('tenant_owner', DEMO)]);
const recepCaller = buildCallerScope([r('receptionist', DEMO)]);

// Así están hoy los super_admin: rol global más todos los roles en cada clínica.
const targetSuper = [r('super_admin', null), r('tenant_owner', DEMO), r('admin_clinic', DEMO), r('receptionist', DEMO), r('tenant_owner', OTRA)];
const targetSuperInactive = [r('super_admin', null, false), r('receptionist', DEMO)];
const targetOwner = [r('tenant_owner', DEMO)];
const targetAdmin = [r('admin_clinic', DEMO)];
const targetRecep = [r('receptionist', DEMO)];
const targetPro = [r('health_pro', DEMO)];
const targetSharedRecep = [r('receptionist', DEMO), r('receptionist', OTRA)];
const targetOtherClinic = [r('receptionist', OTRA)];

describe('quién llama', () => {
  test('recepción y profesional no gestionan usuarios', () => {
    expect(isAdminCaller(recepCaller)).toBe(false);
    expect(canManageAccount(recepCaller, targetRecep)).toBe(false);
  });
  test('un rol inactivo no da alcance', () => {
    const scope = buildCallerScope([r('tenant_owner', DEMO, false), r('super_admin', null, false)]);
    expect(isAdminCaller(scope)).toBe(false);
  });
});

describe('cuenta del objetivo: contraseña, email, activar/desactivar', () => {
  test('admin de clínica sobre un super_admin: rechazado', () => {
    expect(canManageAccount(admin, targetSuper)).toBe(false);
  });
  test('dueño sobre un super_admin: rechazado', () => {
    expect(canManageAccount(owner, targetSuper)).toBe(false);
  });
  test('super_admin con el rol inactivo sigue fuera de alcance', () => {
    expect(canManageAccount(owner, targetSuperInactive)).toBe(false);
  });
  test('admin de clínica sobre un dueño: rechazado', () => {
    expect(canManageAccount(admin, targetOwner)).toBe(false);
  });
  test('admin y dueño gestionan a recepción y profesionales de su clínica', () => {
    for (const caller of [admin, owner]) {
      expect(canManageAccount(caller, targetRecep)).toBe(true);
      expect(canManageAccount(caller, targetPro)).toBe(true);
    }
  });
  test('dueño gestiona a un admin de su clínica; un admin a otro admin de su mismo nivel', () => {
    expect(canManageAccount(owner, targetAdmin)).toBe(true);
    expect(canManageAccount(admin, targetAdmin)).toBe(true);
  });
  test('objetivo con un rol activo en una clínica que no administra: rechazado', () => {
    expect(canManageAccount(owner, targetSharedRecep)).toBe(false);
  });
  test('un rol inactivo en otra clínica no lo saca del alcance', () => {
    expect(canManageAccount(owner, [r('receptionist', DEMO), r('receptionist', OTRA, false)])).toBe(true);
  });
  test('usuario de otra clínica o sin roles: rechazado', () => {
    expect(canManageAccount(owner, targetOtherClinic)).toBe(false);
    expect(canManageAccount(owner, [])).toBe(false);
  });
  test('dueño de dos clínicas gestiona a quien trabaja en ambas', () => {
    const both = buildCallerScope([r('tenant_owner', DEMO), r('tenant_owner', OTRA)]);
    expect(canManageAccount(both, targetSharedRecep)).toBe(true);
  });
  test('admin en una clínica y dueño en otra: no gestiona a un dueño donde solo es admin', () => {
    const mixed = buildCallerScope([r('admin_clinic', DEMO), r('tenant_owner', OTRA)]);
    expect(canManageAccount(mixed, targetOwner)).toBe(false);
    expect(canManageAccount(mixed, [r('admin_clinic', OTRA)])).toBe(true);
  });
  test('cada uno puede editar su propio perfil', () => {
    expect(canManageAccount(admin, [r('admin_clinic', DEMO), r('receptionist', OTRA)], { isSelf: true })).toBe(true);
  });
  test('super_admin gestiona a cualquiera', () => {
    for (const target of [targetSuper, targetOwner, targetRecep, targetOtherClinic, []]) {
      expect(canManageAccount(superAdmin, target)).toBe(true);
    }
  });
});

describe('cambio de roles en una clínica', () => {
  test('admin y dueño cambian los roles de su equipo', () => {
    expect(canChangeRolesInClinic(admin, targetRecep, DEMO, ['receptionist', 'health_pro']).ok).toBe(true);
    expect(canChangeRolesInClinic(owner, targetRecep, DEMO, ['admin_clinic']).ok).toBe(true);
    expect(canChangeRolesInClinic(admin, targetRecep, DEMO, ['admin_clinic']).ok).toBe(true);
  });
  test('admin no asigna dueño; dueño sí', () => {
    expect(canChangeRolesInClinic(admin, targetRecep, DEMO, ['tenant_owner'])).toMatchObject({ ok: false, status: 403 });
    expect(canChangeRolesInClinic(owner, targetRecep, DEMO, ['tenant_owner']).ok).toBe(true);
  });
  test('admin no cambia los roles de un dueño', () => {
    expect(canChangeRolesInClinic(admin, targetOwner, DEMO, ['receptionist'])).toMatchObject({ ok: false, status: 403 });
  });
  test('nadie que no sea super_admin cambia los roles de un super_admin ni asigna super_admin', () => {
    expect(canChangeRolesInClinic(owner, targetSuper, DEMO, ['receptionist'])).toMatchObject({ ok: false, status: 403 });
    expect(canChangeRolesInClinic(owner, targetSuperInactive, DEMO, ['receptionist'])).toMatchObject({ ok: false, status: 403 });
    expect(canChangeRolesInClinic(owner, targetRecep, DEMO, ['super_admin'])).toMatchObject({ ok: false, status: 403 });
  });
  test('no en una clínica que no administra', () => {
    expect(canChangeRolesInClinic(owner, targetOtherClinic, OTRA, ['receptionist'])).toMatchObject({ ok: false, status: 403 });
    expect(canChangeRolesInClinic(owner, targetRecep, null, ['receptionist'])).toMatchObject({ ok: false, status: 403 });
  });
  test('no suma a su clínica a un usuario de otra clínica por esta vía', () => {
    expect(canChangeRolesInClinic(owner, targetOtherClinic, DEMO, ['receptionist'])).toMatchObject({ ok: false, status: 403 });
  });
  test('sí cambia en su clínica los roles de quien también trabaja en otra', () => {
    expect(canChangeRolesInClinic(owner, targetSharedRecep, DEMO, ['health_pro']).ok).toBe(true);
  });
  test('rol desconocido: rechazado', () => {
    expect(canChangeRolesInClinic(owner, targetRecep, DEMO, ['jefe'])).toMatchObject({ ok: false, status: 400 });
    expect(canChangeRolesInClinic(superAdmin, targetRecep, DEMO, ['jefe'])).toMatchObject({ ok: false, status: 400 });
  });
  test('super_admin cambia cualquier rol', () => {
    expect(canChangeRolesInClinic(superAdmin, targetOwner, OTRA, ['tenant_owner', 'super_admin']).ok).toBe(true);
  });
});

describe('crear usuario o agregar uno existente', () => {
  test('usuario nuevo legítimo: admin y dueño asignan roles de su nivel o inferior en su clínica', () => {
    expect(canAssignRoleOnCreate(admin, DEMO, 'receptionist').ok).toBe(true);
    expect(canAssignRoleOnCreate(admin, DEMO, 'health_pro').ok).toBe(true);
    expect(canAssignRoleOnCreate(admin, DEMO, 'admin_clinic').ok).toBe(true);
    expect(canAssignRoleOnCreate(owner, DEMO, 'tenant_owner').ok).toBe(true);
  });
  test('admin no crea dueños; nadie fuera de super_admin crea super_admin', () => {
    expect(canAssignRoleOnCreate(admin, DEMO, 'tenant_owner')).toMatchObject({ ok: false, status: 403 });
    expect(canAssignRoleOnCreate(owner, null, 'super_admin')).toMatchObject({ ok: false, status: 403 });
    expect(canAssignRoleOnCreate(superAdmin, null, 'super_admin').ok).toBe(true);
  });
  test('no en una clínica ajena ni con un rol desconocido', () => {
    expect(canAssignRoleOnCreate(owner, OTRA, 'receptionist')).toMatchObject({ ok: false, status: 403 });
    expect(canAssignRoleOnCreate(owner, DEMO, 'jefe')).toMatchObject({ ok: false, status: 400 });
  });
  test('email existente de un super_admin (activo o no): rechazado', () => {
    expect(canAddExistingUser(owner, targetSuper)).toBe(false);
    expect(canAddExistingUser(owner, targetSuperInactive)).toBe(false);
    expect(canAddExistingUser(owner, [r('super_admin', null)])).toBe(false);
  });
  test('email existente de un dueño o de alguien de otra clínica: rechazado', () => {
    expect(canAddExistingUser(admin, targetOwner)).toBe(false);
    expect(canAddExistingUser(owner, [r('tenant_owner', OTRA)])).toBe(false);
    expect(canAddExistingUser(owner, targetOtherClinic)).toBe(false);
  });
  test('usuario existente de su equipo, dentro de su alcance: se puede agregar', () => {
    const both = buildCallerScope([r('tenant_owner', DEMO), r('tenant_owner', OTRA)]);
    expect(canAddExistingUser(both, targetRecep)).toBe(true);
    expect(canAddExistingUser(owner, [r('receptionist', DEMO, false)])).toBe(true);
    expect(canAddExistingUser(owner, [])).toBe(true);
  });
  test('super_admin agrega a cualquiera', () => {
    expect(canAddExistingUser(superAdmin, targetSuper)).toBe(true);
  });
});
