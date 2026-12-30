import { ReactNode } from 'react';
import { useApp, UserRole } from '@/contexts/AppContext';

type AllowedRole = UserRole; // 'admin_clinic' | 'receptionist' | 'health_pro' | 'tenant_owner'

interface RoleGuardProps {
  allowedRoles: AllowedRole[];
  children: ReactNode;
  fallback?: ReactNode;
}

/** Misma regla que RoleGuard, para cuando hace falta el valor y no envolver contenido. */
export const useHasRole = (allowedRoles: AllowedRole[]): boolean => {
  const { state } = useApp();
  
  // super_admin has full access ONLY when not impersonating another role
  const effectiveIsSuperAdmin = state.userRole === 'super_admin' && !state.isImpersonatingRole;
  return effectiveIsSuperAdmin || allowedRoles.includes(state.userRole);
};

export const RoleGuard = ({ allowedRoles, children, fallback = null }: RoleGuardProps) => {
  if (useHasRole(allowedRoles)) {
    return <>{children}</>;
  }
  
  return <>{fallback}</>;
};