import { ReactNode } from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import { useApp } from '@/contexts/AppContext';
import { Skeleton } from '@/components/ui/skeleton';
import { AccountSetupError } from '@/components/shared/AccountSetupError';
import { shouldShowAccountSetupError } from '@/lib/auth/accountSetup';

interface AuthRouteGuardProps {
  children: ReactNode;
  requireClinic?: boolean;
}

export const AuthRouteGuard = ({ children, requireClinic = true }: AuthRouteGuardProps) => {
  const { state } = useApp();
  const location = useLocation();

  // Show loading state while checking authentication
  if (state.isLoadingAuth) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-background p-4">
        <div className="w-full max-w-md space-y-4">
          <Skeleton className="h-12 w-full" />
          <Skeleton className="h-64 w-full" />
          <Skeleton className="h-12 w-full" />
        </div>
      </div>
    );
  }

  // Valid session but the profile could not be prepared: keep the session, offer retry
  if (shouldShowAccountSetupError(state.accountSetupError, 'auth', location.pathname)) {
    return <AccountSetupError />;
  }

  // Redirect to login if not authenticated
  if (!state.isAuthenticated) {
    return <Navigate to="/login" replace />;
  }

  // Super admin without clinic → go to SuperAdmin dashboard (only if not impersonating)
  const effectiveIsSuperAdmin = state.isSuperAdmin && !state.isImpersonatingRole;
  if (effectiveIsSuperAdmin && !state.currentClinicId) {
    if (location.pathname === '/super-admin' || location.pathname === '/select-clinic' || location.pathname === '/no-access') {
      return <>{children}</>;
    }
    if (!requireClinic) {
      return <>{children}</>;
    }
    return <Navigate to="/super-admin" replace />;
  }

  // User with roles but no clinics -> redirect to /no-access
  if (state.hasRolesPending) {
    if (location.pathname !== '/no-access') {
      return <Navigate to="/no-access" replace />;
    }
    return <>{children}</>;
  }

  if (!requireClinic) {
    return <>{children}</>;
  }

  // Has clinic access somewhere, needs to select one
  if (!state.currentClinicId) {
    return <Navigate to="/select-clinic" replace />;
  }

  // Render protected content
  return <>{children}</>;
};
