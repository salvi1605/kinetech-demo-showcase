import { useEffect, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { ListOrdered, Loader2, MailX, Pencil, Plus, RefreshCw, UserMinus, X } from 'lucide-react';
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import type { Patient, UserRole } from '@/contexts/AppContext';
import { useToast } from '@/hooks/use-toast';
import { useWaitlist, waitlistKey } from '@/hooks/useWaitlist';
import { cn } from '@/lib/utils';
import { summarizePreference, waitlistStatusLabel, type WaitlistEntry } from '@/utils/waitlist';
import { WaitlistEntryNotActiveError, removeWaitlistEntry } from '@/utils/waitlistStorage';
import { WaitlistEntryDialog } from './WaitlistEntryDialog';

/** Roles que ven y operan las listas de todos los profesionales de la clínica. */
export const WAITLIST_ALL_LISTS_ROLES: UserRole[] = ['receptionist', 'admin_clinic', 'tenant_owner', 'super_admin'];

/** Profesional cuya lista ve el usuario: el profesional solo la suya; el resto, la que elija. */
export const resolveWaitlistPractitionerId = (
  role: UserRole,
  ownPractitionerId: string | undefined,
  selectedPractitionerId: string | undefined,
): string | undefined => (role === 'health_pro' ? ownPractitionerId : selectedPractitionerId);

const formatEntryDate = (iso: string) => {
  const d = new Date(iso);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear()}`;
};

interface WaitlistPanelProps {
  clinicId: string;
  userRole: UserRole;
  practitioners: { id: string; name: string }[];
  patients: Patient[];
  /** Profesional filtrado en la agenda; el panel lo sigue. */
  filterPractitionerId?: string;
  /** Profesional vinculado al usuario (solo para el rol profesional). */
  ownPractitionerId?: string;
  currentUserId: string | null;
  onClose: () => void;
  className?: string;
}

type DialogState = { mode: 'create' } | { mode: 'edit'; entry: WaitlistEntry } | null;

export function WaitlistPanel({
  clinicId,
  userRole,
  practitioners,
  patients,
  filterPractitionerId,
  ownPractitionerId,
  currentUserId,
  onClose,
  className,
}: WaitlistPanelProps) {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const canSeeAllLists = WAITLIST_ALL_LISTS_ROLES.includes(userRole);

  const [selectedId, setSelectedId] = useState<string | undefined>(filterPractitionerId);
  // El panel sigue el filtro de profesional de la agenda.
  useEffect(() => {
    if (filterPractitionerId) setSelectedId(filterPractitionerId);
  }, [filterPractitionerId]);

  const practitionerId = resolveWaitlistPractitionerId(userRole, ownPractitionerId, selectedId);
  const practitionerName = practitioners.find(p => p.id === practitionerId)?.name;

  const { data: entries = [], isLoading, isError, refetch, isFetching } = useWaitlist(clinicId, practitionerId);

  const [dialog, setDialog] = useState<DialogState>(null);
  const [removeTarget, setRemoveTarget] = useState<WaitlistEntry | null>(null);
  const [removing, setRemoving] = useState(false);

  const refresh = (id: string | undefined) => queryClient.invalidateQueries({ queryKey: waitlistKey(clinicId, id) });

  const handleRemove = async () => {
    if (!removeTarget) return;
    setRemoving(true);
    try {
      await removeWaitlistEntry(removeTarget.id, clinicId);
      toast({ title: 'Paciente retirado', description: `${removeTarget.patientName} ya no está en la lista de espera.` });
      setRemoveTarget(null);
    } catch (err) {
      if (!(err instanceof WaitlistEntryNotActiveError)) console.error('Error removing waitlist entry:', err);
      toast({
        title: 'No se pudo retirar',
        description: err instanceof WaitlistEntryNotActiveError ? err.message : 'Inténtalo de nuevo.',
        variant: 'destructive',
      });
    } finally {
      setRemoving(false);
      await refresh(practitionerId);
    }
  };

  const renderBody = () => {
    if (!practitionerId) {
      return (
        <p className="py-6 text-center text-sm text-muted-foreground">
          {canSeeAllLists
            ? 'Elige un profesional para ver su lista de espera.'
            : 'Tu usuario no está vinculado a un profesional, por eso no tienes una lista de espera.'}
        </p>
      );
    }
    if (isLoading) {
      return (
        <div className="space-y-2" aria-busy="true" aria-label="Cargando lista de espera">
          <Skeleton className="h-16 w-full" />
          <Skeleton className="h-16 w-full" />
        </div>
      );
    }
    if (isError) {
      return (
        <div className="space-y-3 py-4 text-center">
          <p className="text-sm text-destructive">No se pudo cargar la lista de espera.</p>
          <Button variant="outline" size="sm" onClick={() => refetch()} disabled={isFetching}>
            <RefreshCw className={cn('mr-2 h-4 w-4', isFetching && 'animate-spin')} />
            Reintentar
          </Button>
        </div>
      );
    }
    if (entries.length === 0) {
      return (
        <p className="py-6 text-center text-sm text-muted-foreground">Nadie en espera para este profesional.</p>
      );
    }
    return (
      <ol className="space-y-2" aria-label={`Lista de espera de ${practitionerName ?? 'este profesional'}`}>
        {entries.map((entry, index) => (
          <li key={entry.id} className="rounded-lg border p-3" data-testid="waitlist-row">
            <div className="flex items-start gap-2">
              <span className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-muted text-xs font-medium" aria-hidden="true">
                {index + 1}
              </span>
              <div className="min-w-0 flex-1 space-y-1">
                <p className="break-words text-sm font-medium leading-tight">{entry.patientName}</p>
                <p className="text-sm text-muted-foreground">
                  {summarizePreference({
                    weekdays: entry.preferredWeekdays,
                    fromTime: entry.preferredFromTime,
                    toTime: entry.preferredToTime,
                    treatmentName: entry.treatmentName,
                  })}
                </p>
                <p className="text-xs text-muted-foreground">Anotado el {formatEntryDate(entry.createdAt)}</p>
                <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                  <Badge variant={entry.status === 'offered' ? 'default' : 'secondary'}>
                    {waitlistStatusLabel(entry.status)}
                  </Badge>
                  {entry.silenceCount > 0 && (
                    <Badge variant="outline">
                      {entry.silenceCount === 1 ? '1 silencio' : `${entry.silenceCount} silencios`}
                    </Badge>
                  )}
                  {!entry.patientEmail && (
                    <Badge variant="outline" className="gap-1 text-muted-foreground">
                      <MailX className="h-3 w-3" aria-hidden="true" />
                      Sin email
                    </Badge>
                  )}
                </div>
                {entry.notes && (
                  <p className="whitespace-pre-wrap break-words rounded bg-muted/50 px-2 py-1 text-xs">{entry.notes}</p>
                )}
              </div>
              <div className="flex shrink-0 flex-col gap-1">
                <Button
                  variant="ghost"
                  size="icon"
                  className="h-11 w-11"
                  aria-label={`Editar anotación de ${entry.patientName}`}
                  onClick={() => setDialog({ mode: 'edit', entry })}
                >
                  <Pencil className="h-4 w-4" />
                </Button>
                <Button
                  variant="ghost"
                  size="icon"
                  className="h-11 w-11 text-destructive hover:text-destructive"
                  aria-label={`Retirar a ${entry.patientName} de la lista de espera`}
                  onClick={() => setRemoveTarget(entry)}
                >
                  <UserMinus className="h-4 w-4" />
                </Button>
              </div>
            </div>
          </li>
        ))}
      </ol>
    );
  };

  return (
    <Card className={className} role="region" aria-label="Lista de espera">
      <CardHeader className="space-y-3 pb-3">
        <div className="flex items-center justify-between gap-2">
          <CardTitle className="flex items-center gap-2 text-lg">
            <ListOrdered className="h-5 w-5 text-primary" aria-hidden="true" />
            Lista de espera
            {practitionerId && !isLoading && !isError && entries.length > 0 && (
              <Badge variant="secondary">{entries.length}</Badge>
            )}
          </CardTitle>
          <Button variant="ghost" size="icon" className="h-9 w-9" aria-label="Cerrar lista de espera" onClick={onClose}>
            <X className="h-4 w-4" />
          </Button>
        </div>

        {canSeeAllLists ? (
          <Select value={selectedId ?? ''} onValueChange={setSelectedId}>
            <SelectTrigger aria-label="Profesional de la lista de espera">
              <SelectValue placeholder="Elige un profesional" />
            </SelectTrigger>
            <SelectContent>
              {practitioners.map(p => (
                <SelectItem key={p.id} value={p.id}>{p.name}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        ) : (
          practitionerName && <p className="text-sm text-muted-foreground">{practitionerName}</p>
        )}

        {practitionerId && (
          <Button className="w-full" onClick={() => setDialog({ mode: 'create' })}>
            <Plus className="mr-2 h-4 w-4" />
            Anotar paciente
          </Button>
        )}
      </CardHeader>
      <CardContent className="xl:max-h-[70vh] xl:overflow-y-auto">{renderBody()}</CardContent>

      {dialog && practitionerId && (
        <WaitlistEntryDialog
          open
          onOpenChange={open => !open && setDialog(null)}
          clinicId={clinicId}
          practitioners={practitioners}
          practitionerLocked={!canSeeAllLists}
          defaultPractitionerId={practitionerId}
          patients={patients}
          activeEntries={entries}
          entry={dialog.mode === 'edit' ? dialog.entry : null}
          createdBy={currentUserId}
          onSaved={async ({ mode, patientName, practitionerId: savedFor }) => {
            const savedName = practitioners.find(p => p.id === savedFor)?.name;
            toast(
              mode === 'edit'
                ? { title: 'Anotación actualizada', description: `Se guardaron los cambios de ${patientName}.` }
                : {
                    title: 'Paciente anotado',
                    description: `${patientName} quedó en la lista de espera${savedName ? ` de ${savedName}` : ''}.`,
                  },
            );
            await refresh(savedFor);
            if (savedFor !== practitionerId) await refresh(practitionerId);
          }}
        />
      )}

      <AlertDialog open={!!removeTarget} onOpenChange={open => !open && !removing && setRemoveTarget(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>¿Retirar de la lista de espera?</AlertDialogTitle>
            <AlertDialogDescription>
              {removeTarget?.patientName} dejará de estar en la lista de espera
              {practitionerName ? ` de ${practitionerName}` : ''} y perderá su lugar. Si más adelante vuelves a
              anotarlo, entrará al final.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={removing}>Cancelar</AlertDialogCancel>
            <AlertDialogAction
              onClick={e => {
                e.preventDefault();
                handleRemove();
              }}
              disabled={removing}
            >
              {removing && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              Retirar
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Card>
  );
}
