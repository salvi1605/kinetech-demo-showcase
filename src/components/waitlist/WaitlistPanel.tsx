import { useCallback, useEffect, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Check, ChevronDown, Clock, History, ListOrdered, Loader2, MailX, Pencil, Plus, RefreshCw, Send, UserMinus, X } from 'lucide-react';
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
import { useWaitlist, waitlistCountsKey, waitlistKey } from '@/hooks/useWaitlist';
import { cn } from '@/lib/utils';
import { offerResultLabel, summarizePreference, waitlistStatusLabel, type WaitlistEntry } from '@/utils/waitlist';
import { formatOfferDeadline, formatOfferSlot } from '@/utils/waitlistOffers';
import {
  WaitlistEntryNotActiveError,
  WaitlistOfferError,
  confirmWaitlistOffer,
  expireWaitlistOffers,
  removeWaitlistEntry,
  resolveWaitlistOffer,
} from '@/utils/waitlistStorage';
import { WaitlistEntryDialog } from './WaitlistEntryDialog';
import { WaitlistOfferDialog } from './WaitlistOfferDialog';

/** Cada cuánto se materializan las ofertas vencidas mientras el panel está abierto. */
const EXPIRY_CHECK_MS = 60_000;

type OfferAction = 'confirm' | 'rejected' | 'cancelled';
const OFFER_ACTION_COPY: Record<OfferAction, { title: string; button: string; description: (name: string, slot: string) => string }> = {
  confirm: {
    title: '¿Confirmar el turno?',
    button: 'Confirmar turno',
    description: (name, slot) =>
      `${name} respondió que acepta. Se creará su turno del ${slot} y saldrá de la lista de espera.`,
  },
  rejected: {
    title: '¿Marcar que rechazó la oferta?',
    button: 'Marcar rechazo',
    description: (name, slot) =>
      `${name} respondió que no puede el ${slot}. Vuelve a En espera, conserva su lugar y sus silencios se reinician.`,
  },
  cancelled: {
    title: '¿Cancelar la oferta?',
    button: 'Cancelar oferta',
    description: (name, slot) =>
      `Se anula la oferta del ${slot} a ${name} por un error de la clínica. Vuelve a En espera y sus silencios no cambian. No se le envía ningún correo de aviso.`,
  },
};

/** Roles que ven y operan las listas de todos los profesionales de la clínica. */
export const WAITLIST_ALL_LISTS_ROLES: UserRole[] = ['receptionist', 'admin_clinic', 'tenant_owner', 'super_admin'];

/** Profesional cuya lista ve el usuario: el profesional solo la suya; el resto, la que elija. */
export const resolveWaitlistPractitionerId = (
  role: UserRole,
  ownPractitionerId: string | undefined,
  selectedPractitionerId: string | undefined,
): string | undefined => (role === 'health_pro' ? ownPractitionerId : selectedPractitionerId);

const pad = (n: number) => String(n).padStart(2, '0');
const formatEntryDate = (iso: string) => {
  const d = new Date(iso);
  return `${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear()}`;
};
const formatEntryDateTime = (iso: string) => {
  const d = new Date(iso);
  return `${formatEntryDate(iso)} a las ${pad(d.getHours())}:${pad(d.getMinutes())}`;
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
  /** Pedido de abrir la lista de un profesional (desde el indicador de la agenda). */
  focusRequest?: { practitionerId: string; at: number } | null;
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
  focusRequest,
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
  // El indicador de la agenda abre la lista del profesional elegido (gana sobre el filtro).
  useEffect(() => {
    if (focusRequest?.practitionerId) setSelectedId(focusRequest.practitionerId);
  }, [focusRequest]);
  const [historyOpen, setHistoryOpen] = useState<Set<string>>(new Set());
  const toggleHistory = (entryId: string) =>
    setHistoryOpen(prev => {
      const next = new Set(prev);
      if (next.has(entryId)) next.delete(entryId);
      else next.add(entryId);
      return next;
    });

  const practitionerId = resolveWaitlistPractitionerId(userRole, ownPractitionerId, selectedId);
  const practitionerName = practitioners.find(p => p.id === practitionerId)?.name;

  const { data: entries = [], isLoading, isError, refetch, isFetching } = useWaitlist(clinicId, practitionerId);

  const [dialog, setDialog] = useState<DialogState>(null);
  const [removeTarget, setRemoveTarget] = useState<WaitlistEntry | null>(null);
  const [removing, setRemoving] = useState(false);
  const [offerTarget, setOfferTarget] = useState<WaitlistEntry | null>(null);
  const [offerAction, setOfferAction] = useState<{ action: OfferAction; entry: WaitlistEntry } | null>(null);
  const [resolving, setResolving] = useState(false);

  const refresh = useCallback(
    async (id: string | undefined) => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: waitlistKey(clinicId, id) }),
        // El indicador de la agenda cuenta las mismas anotaciones.
        queryClient.invalidateQueries({ queryKey: waitlistCountsKey(clinicId) }),
      ]);
    },
    [queryClient, clinicId],
  );

  // Caducidad: al abrir el panel (o cambiar de profesional) y periódicamente mientras está abierto.
  // Solo devuelve a En espera y cuenta el silencio; nunca ofrece a nadie.
  const materializeExpired = useCallback(async () => {
    if (!practitionerId) return;
    try {
      const expired = await expireWaitlistOffers(clinicId, practitionerId);
      if (expired > 0) {
        toast({
          title: expired === 1 ? 'Una oferta caducó' : `${expired} ofertas caducaron`,
          description: 'Pasaron las 2 horas sin respuesta. Puedes ofrecer el hueco a la siguiente persona.',
        });
      }
    } catch (err) {
      console.error('Error expiring waitlist offers:', err);
    }
    await refresh(practitionerId);
  }, [clinicId, practitionerId, refresh, toast]);

  useEffect(() => {
    materializeExpired();
    const timer = window.setInterval(materializeExpired, EXPIRY_CHECK_MS);
    return () => window.clearInterval(timer);
  }, [materializeExpired]);

  const handleOfferAction = async () => {
    if (!offerAction?.entry.pendingOffer) return;
    const { action, entry } = offerAction;
    const offerId = entry.pendingOffer.id;
    setResolving(true);
    try {
      if (action === 'confirm') {
        await confirmWaitlistOffer(offerId);
        toast({ title: 'Turno confirmado', description: `Se creó el turno de ${entry.patientName} y salió de la lista de espera.` });
        window.dispatchEvent(new Event('appointmentUpdated'));
      } else {
        await resolveWaitlistOffer(offerId, action);
        toast(
          action === 'rejected'
            ? { title: 'Rechazo registrado', description: `${entry.patientName} vuelve a En espera y conserva su lugar.` }
            : { title: 'Oferta cancelada', description: `${entry.patientName} vuelve a En espera.` },
        );
      }
      setOfferAction(null);
    } catch (err) {
      if (!(err instanceof WaitlistOfferError)) console.error('Error resolving waitlist offer:', err);
      toast({
        title: action === 'confirm' ? 'No se pudo crear el turno' : 'No se pudo actualizar la oferta',
        description:
          err instanceof WaitlistOfferError
            ? action === 'confirm' && !['OFFER_EXPIRED', 'OFFER_NOT_PENDING'].includes(err.code)
              ? `${err.message.replace(/\.$/, '')}. La oferta sigue pendiente: puedes cancelarla y ofrecer otro hueco.`
              : err.message
            : 'Inténtalo de nuevo.',
        variant: 'destructive',
      });
      setOfferAction(null);
    } finally {
      setResolving(false);
      await refresh(practitionerId);
    }
  };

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
                {entry.status === 'offered' && entry.pendingOffer && (
                  <div className="rounded-md border border-primary/30 bg-primary/5 px-2 py-1.5 text-xs" data-testid="waitlist-offer">
                    <p className="font-medium">
                      Hueco ofrecido: {formatOfferSlot(entry.pendingOffer)}
                      {entry.pendingOffer.treatmentName ? ` · ${entry.pendingOffer.treatmentName}` : ''}
                    </p>
                    <p className="flex items-center gap-1 text-muted-foreground">
                      <Clock className="h-3 w-3" aria-hidden="true" />
                      Responde hasta {formatOfferDeadline(entry.pendingOffer.expiresAt, new Date())}
                    </p>
                  </div>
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
                {entry.status === 'waiting' && (
                  <Button
                    variant="ghost"
                    size="icon"
                    className="h-11 w-11 text-destructive hover:text-destructive"
                    aria-label={`Retirar a ${entry.patientName} de la lista de espera`}
                    onClick={() => setRemoveTarget(entry)}
                  >
                    <UserMinus className="h-4 w-4" />
                  </Button>
                )}
              </div>
            </div>
            {entry.offerHistory.length > 0 && (
              <div className="pt-2">
                <Button
                  variant="ghost"
                  className="h-11 w-full justify-between px-2 text-xs text-muted-foreground hover:bg-muted hover:text-foreground"
                  aria-expanded={historyOpen.has(entry.id)}
                  aria-controls={`waitlist-history-${entry.id}`}
                  aria-label={`Ofertas anteriores de ${entry.patientName}: ${entry.offerHistory.length}`}
                  onClick={() => toggleHistory(entry.id)}
                >
                  <span className="flex items-center gap-1.5">
                    <History className="h-3.5 w-3.5" aria-hidden="true" />
                    Ofertas anteriores ({entry.offerHistory.length})
                  </span>
                  <ChevronDown
                    className={cn('h-4 w-4 transition-transform', historyOpen.has(entry.id) && 'rotate-180')}
                    aria-hidden="true"
                  />
                </Button>
                {historyOpen.has(entry.id) && (
                  <ul id={`waitlist-history-${entry.id}`} className="space-y-1.5 pt-1" data-testid="waitlist-history">
                    {entry.offerHistory.map(item => (
                      <li key={item.id} className="rounded-md bg-muted/50 px-2 py-1.5 text-xs">
                        <div className="flex items-start justify-between gap-2">
                          <span className="font-medium">{formatOfferSlot(item)}</span>
                          <Badge variant={item.result === 'confirmed' ? 'default' : 'outline'} className="shrink-0">
                            {offerResultLabel(item.result)}
                          </Badge>
                        </div>
                        <p className="text-muted-foreground">Ofrecido el {formatEntryDateTime(item.offeredAt)}</p>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}
            {entry.status === 'waiting' && (
              <div className="pt-2">
                <Button
                  variant="outline"
                  className="h-11 w-full"
                  aria-label={`Ofrecer un hueco a ${entry.patientName}`}
                  onClick={() => setOfferTarget(entry)}
                >
                  <Send className="mr-2 h-4 w-4" />
                  Ofrecer
                </Button>
              </div>
            )}
            {entry.status === 'offered' && entry.pendingOffer && (
              <div className="flex flex-wrap gap-2 pt-2">
                <Button
                  className="h-11 flex-1"
                  aria-label={`Confirmar el turno de ${entry.patientName}`}
                  onClick={() => setOfferAction({ action: 'confirm', entry })}
                >
                  <Check className="mr-2 h-4 w-4" />
                  Confirmar
                </Button>
                <Button
                  variant="outline"
                  className="h-11 flex-1"
                  aria-label={`Marcar que ${entry.patientName} rechazó la oferta`}
                  onClick={() => setOfferAction({ action: 'rejected', entry })}
                >
                  Rechazó
                </Button>
                <Button
                  variant="ghost"
                  className="h-11 w-full"
                  aria-label={`Cancelar la oferta a ${entry.patientName}`}
                  onClick={() => setOfferAction({ action: 'cancelled', entry })}
                >
                  Cancelar oferta
                </Button>
              </div>
            )}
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

      {offerTarget && (
        <WaitlistOfferDialog
          open
          onOpenChange={open => !open && setOfferTarget(null)}
          clinicId={clinicId}
          practitionerName={practitionerName ?? ''}
          entry={offerTarget}
          onOffered={async ({ expiresAt }) => {
            toast({
              title: 'Oferta enviada',
              description: `${offerTarget.patientName} tiene hasta ${formatOfferDeadline(expiresAt, new Date())} para responder el correo.`,
            });
            await refresh(practitionerId);
          }}
          onListChanged={() => refresh(practitionerId)}
        />
      )}

      <AlertDialog open={!!offerAction} onOpenChange={open => !open && !resolving && setOfferAction(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{offerAction ? OFFER_ACTION_COPY[offerAction.action].title : ''}</AlertDialogTitle>
            <AlertDialogDescription>
              {offerAction?.entry.pendingOffer
                ? OFFER_ACTION_COPY[offerAction.action].description(
                    offerAction.entry.patientName,
                    formatOfferSlot(offerAction.entry.pendingOffer),
                  )
                : ''}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={resolving}>Volver</AlertDialogCancel>
            <AlertDialogAction
              onClick={e => {
                e.preventDefault();
                handleOfferAction();
              }}
              disabled={resolving}
            >
              {resolving && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              {offerAction ? OFFER_ACTION_COPY[offerAction.action].button : ''}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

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
