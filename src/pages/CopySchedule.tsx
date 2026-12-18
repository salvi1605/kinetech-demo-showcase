import { Copy, ShieldAlert } from 'lucide-react';
import { CopyScheduleTool } from '@/components/availability/CopyScheduleTool';
import { EmptyState } from '@/components/shared/EmptyState';
import { useApp } from '@/contexts/AppContext';

export const CopySchedule = () => {
  const { state } = useApp();
  const clinicId = state.currentClinicId;

  // Misma regla que Disponibilidad: solo admin/dueño (o super_admin sin impersonar)
  const canManage =
    (state.userRole === 'super_admin' && !state.isImpersonatingRole) ||
    state.userRole === 'admin_clinic' ||
    state.userRole === 'tenant_owner';

  return (
    <div className="space-y-6 p-6 pb-20 lg:pb-6">
      <div>
        <h1 className="flex items-center gap-2 text-2xl font-bold">
          <Copy className="h-6 w-6 text-primary" />
          Copiar Horario
        </h1>
        <p className="text-muted-foreground">
          Copia el horario semanal actual de un profesional a otros profesionales de la clínica.
        </p>
      </div>

      {canManage && clinicId ? (
        <CopyScheduleTool clinicId={clinicId} />
      ) : (
        <EmptyState
          icon={<ShieldAlert className="h-12 w-12" />}
          title="No tienes acceso a esta herramienta"
          description="Solo la administración o el dueño de la clínica pueden copiar horarios entre profesionales."
        />
      )}
    </div>
  );
};
