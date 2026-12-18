import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { CalendarClock, CalendarX, Loader2, Pencil, Plus, Trash2 } from 'lucide-react';
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import type { AvailabilityDay } from '@/components/practitioners/AvailabilityEditor';
import { toast } from '@/hooks/use-toast';
import { availabilityVersionsKey } from '@/hooks/useAvailabilityVersions';
import { todayISO } from '@/utils/dateUtils';
import {
  formatDateEs,
  summarizeTemplate,
  validateVersionDeletion,
  type AvailabilityVersion,
} from '@/utils/availabilityVersions';
import {
  createScheduledVersion,
  deleteScheduledVersion,
  setScheduledVersionEnd,
  updateScheduledVersion,
} from '@/utils/availabilityVersionsStorage';
import { AFFECTED_APPOINTMENTS_KEY, loadAffectedAppointments } from '@/hooks/useAffectedAppointments';
import { AffectedAppointments, affectedCountText } from './AffectedAppointments';
import { ScheduleChangeDialog, type ScheduleChangeValues } from './ScheduleChangeDialog';

interface ScheduledChangesSectionProps {
  clinicId: string;
  practitionerId: string;
  practitionerName: string;
  /** Plantilla vigente guardada del profesional: prellena un cambio nuevo. */
  currentTemplate: AvailabilityDay[];
  /** Cambios fechados de este profesional. */
  versions: AvailabilityVersion[];
  loading: boolean;
  loadError: boolean;
  createdBy?: string;
}

type DialogState =
  | { mode: 'create' }
  | { mode: 'edit'; version: AvailabilityVersion }
  // Horario que ya empezó a regir: solo se le puede poner o quitar la fecha de fin
  | { mode: 'end'; version: AvailabilityVersion }
  | null;

export function ScheduledChangesSection({
  clinicId,
  practitionerId,
  practitionerName,
  currentTemplate,
  versions,
  loading,
  loadError,
  createdBy,
}: ScheduledChangesSectionProps) {
  const queryClient = useQueryClient();
  const [dialog, setDialog] = useState<DialogState>(null);
  const [deleteTarget, setDeleteTarget] = useState<AvailabilityVersion | null>(null);
  const [deleting, setDeleting] = useState(false);

  const today = todayISO();
  // Se listan los cambios que todavía no terminaron; los ya terminados quedan archivados.
  const visible = versions.filter(v => v.validUntil === null || v.validUntil >= today);

  const refresh = async () => {
    await queryClient.invalidateQueries({ queryKey: availabilityVersionsKey(clinicId) });
    await queryClient.invalidateQueries({ queryKey: [AFFECTED_APPOINTMENTS_KEY, clinicId] });
  };

  // Avisa cuántos turnos quedan fuera del horario nuevo. Solo informa: no bloquea ni modifica turnos.
  const affectedNotice = async (values: ScheduleChangeValues) => {
    try {
      const affected = await loadAffectedAppointments({ clinicId, practitionerId, ...values });
      if (affected.length === 0) return ' Ningún turno queda fuera del nuevo horario.';
      return ` Atención: ${affectedCountText(affected.length)}. Revísalos en el detalle del cambio; no se movió ni se canceló ninguno.`;
    } catch (err) {
      console.error('Error computing affected appointments:', err);
      return ' No se pudo calcular si hay turnos afectados; revisa el detalle del cambio.';
    }
  };

  const handleSubmit = async (values: ScheduleChangeValues) => {
    if (dialog?.mode === 'end') {
      await setScheduledVersionEnd({ id: dialog.version.id, clinicId, validUntil: values.validUntil });
      toast({
        title: 'Fecha de fin guardada',
        description: values.validUntil
          ? `Este horario regirá hasta el ${formatDateEs(values.validUntil)} inclusive. No se movió ni se canceló ningún turno.`
          : 'Este horario vuelve a regir sin fecha de fin.',
      });
    } else if (dialog?.mode === 'edit') {
      await updateScheduledVersion({ id: dialog.version.id, clinicId, ...values });
      const notice = await affectedNotice(values);
      toast({ title: 'Cambio programado actualizado', description: `Regirá desde el ${formatDateEs(values.validFrom)}.${notice}` });
    } else {
      await createScheduledVersion({ clinicId, practitionerId, createdBy, ...values });
      const notice = await affectedNotice(values);
      toast({ title: 'Cambio programado', description: `El nuevo horario regirá desde el ${formatDateEs(values.validFrom)}.${notice}` });
    }
    await refresh();
  };

  const requestDelete = (version: AvailabilityVersion) => {
    const blocked = validateVersionDeletion(version, versions, today);
    if (blocked) {
      toast({ title: 'No se puede borrar', description: blocked, variant: 'destructive' });
      return;
    }
    setDeleteTarget(version);
  };

  const handleDelete = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      await deleteScheduledVersion(deleteTarget.id, clinicId);
      toast({ title: 'Cambio programado borrado' });
      await refresh();
      setDeleteTarget(null);
    } catch (err) {
      console.error('Error deleting scheduled availability change:', err);
      toast({ title: 'Error', description: 'No se pudo borrar el cambio programado. Inténtalo de nuevo.', variant: 'destructive' });
    } finally {
      setDeleting(false);
    }
  };

  return (
    <section className="mt-6 border-t pt-6" aria-label={`Cambios programados de ${practitionerName}`}>
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <h2 className="flex items-center gap-2 text-base font-semibold">
            <CalendarClock className="h-4 w-4 text-primary" aria-hidden="true" />
            Cambios programados
          </h2>
          <p className="text-sm text-muted-foreground">
            Horarios que empezarán a regir en una fecha futura. La plantilla actual sigue vigente hasta entonces.
          </p>
        </div>
        <Button type="button" variant="outline" className="h-11 shrink-0" onClick={() => setDialog({ mode: 'create' })}>
          <Plus className="mr-2 h-4 w-4" />
          Programar cambio
        </Button>
      </div>

      <div className="mt-4 space-y-3">
        {loading ? (
          <Skeleton className="h-20 w-full rounded-lg" />
        ) : loadError ? (
          <p className="text-sm text-destructive" role="alert">
            No se pudieron cargar los cambios programados. Recarga la página para intentarlo de nuevo.
          </p>
        ) : visible.length === 0 ? (
          <p className="rounded-lg border border-dashed p-4 text-sm text-muted-foreground">
            No hay cambios programados para este profesional.
          </p>
        ) : (
          <ul className="space-y-3">
            {visible.map(v => {
              const started = v.validFrom <= today;
              return (
                <li key={v.id} className="space-y-3 rounded-lg border p-4">
                  <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                  <div className="min-w-0 space-y-1.5">
                    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm">
                      <span>
                        <span className="text-muted-foreground">Válido desde:</span>{' '}
                        <span className="font-medium">{formatDateEs(v.validFrom)}</span>
                      </span>
                      <span>
                        <span className="text-muted-foreground">Válido hasta:</span>{' '}
                        <span className="font-medium">{v.validUntil ? formatDateEs(v.validUntil) : 'sin fecha de fin'}</span>
                      </span>
                      {started && <Badge variant="secondary">Fecha de inicio ya pasada</Badge>}
                    </div>
                    <ul className="text-sm text-muted-foreground">
                      {summarizeTemplate(v.days).map(line => (
                        <li key={line}>{line}</li>
                      ))}
                    </ul>
                  </div>
                  <div className="flex shrink-0 flex-wrap gap-2">
                    {started ? (
                      <Button type="button" variant="outline" className="h-11" onClick={() => setDialog({ mode: 'end', version: v })}>
                        <CalendarX className="mr-2 h-4 w-4" />
                        Fecha de fin
                      </Button>
                    ) : (
                      <Button type="button" variant="outline" className="h-11" onClick={() => setDialog({ mode: 'edit', version: v })}>
                        <Pencil className="mr-2 h-4 w-4" />
                        Editar
                      </Button>
                    )}
                    <Button
                      type="button"
                      variant="outline"
                      className="h-11 text-destructive hover:text-destructive"
                      onClick={() => requestDelete(v)}
                    >
                      <Trash2 className="mr-2 h-4 w-4" />
                      Borrar
                    </Button>
                  </div>
                  </div>
                  <AffectedAppointments
                    versionId={v.id}
                    clinicId={clinicId}
                    practitionerId={practitionerId}
                    validFrom={v.validFrom}
                    validUntil={v.validUntil}
                    days={v.days}
                  />
                </li>
              );
            })}
          </ul>
        )}
      </div>

      {dialog && (
        <ScheduleChangeDialog
          open
          onOpenChange={open => !open && setDialog(null)}
          practitionerName={practitionerName}
          editingId={dialog.mode === 'create' ? undefined : dialog.version.id}
          endOnly={dialog.mode === 'end'}
          initialValidFrom={dialog.mode === 'create' ? null : dialog.version.validFrom}
          initialValidUntil={dialog.mode === 'create' ? null : dialog.version.validUntil}
          initialDays={dialog.mode === 'create' ? currentTemplate : dialog.version.days}
          otherVersions={versions}
          onSubmit={handleSubmit}
        />
      )}

      <AlertDialog open={!!deleteTarget} onOpenChange={open => !open && !deleting && setDeleteTarget(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>¿Borrar este cambio programado?</AlertDialogTitle>
            <AlertDialogDescription>
              Se borrará el horario de {practitionerName} programado desde el{' '}
              {deleteTarget ? formatDateEs(deleteTarget.validFrom) : ''}. La plantilla actual no se modifica. Esta
              acción no se puede deshacer.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={deleting}>Cancelar</AlertDialogCancel>
            <AlertDialogAction
              onClick={e => {
                e.preventDefault();
                handleDelete();
              }}
              disabled={deleting}
            >
              {deleting && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              Borrar
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </section>
  );
}
