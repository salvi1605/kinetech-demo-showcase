import { useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, CheckCircle2, Copy, Loader2, XCircle } from 'lucide-react';
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Checkbox } from '@/components/ui/checkbox';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { EmptyState } from '@/components/shared/EmptyState';
import { usePractitioners } from '@/hooks/usePractitioners';
import { toast } from '@/hooks/use-toast';
import { dbAvailabilityToEditor } from '@/utils/availabilityHelpers';
import { summarizeTemplate } from '@/utils/availabilityVersions';
import {
  COPY_SOURCE_EMPTY,
  copyBaseSchedule,
  fetchBaseSlotRows,
  type BaseSlotRow,
  type CopyTargetResult,
} from '@/utils/availabilityVersionsStorage';

const baseSchedulesKey = (clinicId: string) => ['base-schedules', clinicId] as const;

const summaryOf = (rows: BaseSlotRow[] | undefined) => summarizeTemplate(dbAvailabilityToEditor(rows || []));

/** Herramienta para copiar el horario base de un profesional a otros. El acceso por rol lo decide la página. */
export function CopyScheduleTool({ clinicId }: { clinicId: string }) {
  const queryClient = useQueryClient();

  const { practitioners, loading: loadingPractitioners } = usePractitioners(clinicId);
  const {
    data: baseSchedules = {},
    isLoading: loadingSchedules,
    isError: schedulesError,
  } = useQuery({
    queryKey: baseSchedulesKey(clinicId),
    queryFn: () => fetchBaseSlotRows(clinicId),
  });

  const [sourceId, setSourceId] = useState('');
  const [targetIds, setTargetIds] = useState<string[]>([]);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [copying, setCopying] = useState(false);
  const [results, setResults] = useState<CopyTargetResult[] | null>(null);

  const nameOf = useMemo(() => {
    const map = new Map(practitioners.map(p => [p.id, p.name]));
    return (id: string) => map.get(id) || 'Profesional';
  }, [practitioners]);

  const sourceRows = sourceId ? baseSchedules[sourceId] || [] : [];
  const sourceIsEmpty = !!sourceId && sourceRows.length === 0;
  const targets = practitioners.filter(p => p.id !== sourceId);
  const selectedTargets = targets.filter(p => targetIds.includes(p.id));
  const canCopy = !!sourceId && !sourceIsEmpty && selectedTargets.length > 0 && !copying;

  const handleSourceChange = (id: string) => {
    setSourceId(id);
    setTargetIds(prev => prev.filter(t => t !== id));
    setResults(null);
  };

  const toggleTarget = (id: string, checked: boolean) => {
    setTargetIds(prev => (checked ? [...prev, id] : prev.filter(t => t !== id)));
    setResults(null);
  };

  const handleCopy = async () => {
    if (!canCopy) return;
    setCopying(true);
    try {
      const res = await copyBaseSchedule({ clinicId, sourceId, targetIds: selectedTargets.map(p => p.id) });
      setResults(res);
      const copied = res.filter(r => r.status === 'copied').length;
      if (copied === res.length) {
        toast({
          title: 'Horario copiado',
          description:
            copied === 1
              ? '1 profesional recibió el horario.'
              : `${copied} profesionales recibieron el horario.`,
        });
        setTargetIds([]);
      } else {
        toast({
          title: 'La copia no se completó',
          description: `${copied} de ${res.length} profesionales recibieron el horario. Revisa el detalle en la página.`,
          variant: 'destructive',
        });
        // Quedan seleccionados solo los que no recibieron la copia, para reintentar
        setTargetIds(res.filter(r => r.status !== 'copied').map(r => r.practitionerId));
      }
    } catch (err: any) {
      console.error('Error copying schedule:', err);
      toast({
        title: 'No se pudo copiar el horario',
        description:
          err?.message === COPY_SOURCE_EMPTY
            ? 'El profesional de origen no tiene horario cargado. No se modificó ningún horario.'
            : 'No se modificó ningún horario. Inténtalo de nuevo.',
        variant: 'destructive',
      });
    } finally {
      setCopying(false);
      setConfirmOpen(false);
      await queryClient.invalidateQueries({ queryKey: baseSchedulesKey(clinicId) });
    }
  };

  const isLoading = loadingPractitioners || loadingSchedules;
  const byStatus = (status: CopyTargetResult['status']) => (results || []).filter(r => r.status === status);

  return (
    <div className="space-y-6">
      {isLoading ? (
        <div className="space-y-4">
          <Skeleton className="h-40 w-full rounded-lg" />
          <Skeleton className="h-40 w-full rounded-lg" />
        </div>
      ) : schedulesError ? (
        <Alert variant="destructive">
          <AlertTriangle className="h-4 w-4" />
          <AlertTitle>No se pudieron cargar los horarios</AlertTitle>
          <AlertDescription>Recarga la página para intentarlo de nuevo.</AlertDescription>
        </Alert>
      ) : practitioners.length < 2 ? (
        <EmptyState
          icon={<Copy className="h-12 w-12" />}
          title="Faltan profesionales"
          description="Para copiar un horario se necesitan al menos dos profesionales activos en la clínica."
        />
      ) : (
        <>
          <Card>
            <CardHeader>
              <CardTitle className="text-lg">1. Profesional de origen</CardTitle>
              <CardDescription>
                Se copia su horario semanal actual. Sus cambios programados no se copian ni se modifican.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="max-w-md space-y-1.5">
                <Label htmlFor="copy-source">Copiar el horario de</Label>
                <Select value={sourceId} onValueChange={handleSourceChange}>
                  <SelectTrigger id="copy-source" className="h-11">
                    <SelectValue placeholder="Elige un profesional" />
                  </SelectTrigger>
                  <SelectContent>
                    {practitioners.map(p => (
                      <SelectItem key={p.id} value={p.id}>
                        {p.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              {sourceId &&
                (sourceIsEmpty ? (
                  <Alert variant="destructive">
                    <AlertTriangle className="h-4 w-4" />
                    <AlertTitle>{nameOf(sourceId)} no tiene horario cargado</AlertTitle>
                    <AlertDescription>
                      No hay nada para copiar. Elige otro profesional o carga su horario en Disponibilidad.
                    </AlertDescription>
                  </Alert>
                ) : (
                  <div className="rounded-lg border bg-muted/40 p-4">
                    <p className="text-sm font-medium">Horario que se copiará</p>
                    <ul className="mt-1 text-sm text-muted-foreground" aria-label="Horario del profesional de origen">
                      {summaryOf(sourceRows).map(line => (
                        <li key={line}>{line}</li>
                      ))}
                    </ul>
                  </div>
                ))}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="text-lg">2. Profesionales de destino</CardTitle>
              <CardDescription>
                El horario actual de cada profesional que elijas se reemplaza por el del origen.
              </CardDescription>
            </CardHeader>
            <CardContent>
              {!sourceId ? (
                <p className="text-sm text-muted-foreground">Elige primero el profesional de origen.</p>
              ) : (
                <ul className="space-y-2">
                  {targets.map(p => {
                    const checked = targetIds.includes(p.id);
                    return (
                      <li key={p.id}>
                        <label
                          htmlFor={`copy-target-${p.id}`}
                          className="flex min-h-11 cursor-pointer items-start gap-3 rounded-lg border p-3 hover:bg-muted/40"
                        >
                          <Checkbox
                            id={`copy-target-${p.id}`}
                            checked={checked}
                            onCheckedChange={value => toggleTarget(p.id, value === true)}
                            disabled={copying}
                            className="mt-0.5"
                          />
                          <span className="min-w-0">
                            <span className="flex items-center gap-2 font-medium">
                              <span
                                className="h-3 w-3 shrink-0 rounded-full"
                                style={{ backgroundColor: p.color }}
                                aria-hidden="true"
                              />
                              {p.name}
                            </span>
                            <span className="block break-words text-sm text-muted-foreground">
                              Horario actual: {summaryOf(baseSchedules[p.id]).join(' · ')}
                            </span>
                          </span>
                        </label>
                      </li>
                    );
                  })}
                </ul>
              )}
            </CardContent>
          </Card>

          {results && (
            <div className="space-y-3" role="status">
              {byStatus('copied').length > 0 && (
                <Alert>
                  <CheckCircle2 className="h-4 w-4 text-green-600" />
                  <AlertTitle>Recibieron el horario ({byStatus('copied').length})</AlertTitle>
                  <AlertDescription>{byStatus('copied').map(r => nameOf(r.practitionerId)).join(', ')}</AlertDescription>
                </Alert>
              )}
              {byStatus('failed').length > 0 && (
                <Alert variant="destructive">
                  <XCircle className="h-4 w-4" />
                  <AlertTitle>No recibieron el horario ({byStatus('failed').length})</AlertTitle>
                  <AlertDescription>
                    {byStatus('failed').map(r => nameOf(r.practitionerId)).join(', ')}. Conservan su horario anterior,
                    sin cambios. Quedaron seleccionados para que puedas reintentar.
                  </AlertDescription>
                </Alert>
              )}
              {byStatus('needs_review').length > 0 && (
                <Alert variant="destructive">
                  <AlertTriangle className="h-4 w-4" />
                  <AlertTitle>Requieren revisión ({byStatus('needs_review').length})</AlertTitle>
                  <AlertDescription>
                    {byStatus('needs_review').map(r => nameOf(r.practitionerId)).join(', ')}. La copia no terminó de
                    limpiarse y su horario puede tener franjas repetidas. Vuelve a copiar o revisa su horario en
                    Disponibilidad.
                  </AlertDescription>
                </Alert>
              )}
            </div>
          )}

          <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-end">
            {sourceId && !sourceIsEmpty && selectedTargets.length === 0 && (
              <p className="text-sm text-muted-foreground">Elige al menos un profesional de destino.</p>
            )}
            <Button type="button" className="h-11" disabled={!canCopy} onClick={() => setConfirmOpen(true)}>
              <Copy className="mr-2 h-4 w-4" />
              Copiar horario
            </Button>
          </div>
        </>
      )}

      <AlertDialog open={confirmOpen} onOpenChange={open => !copying && setConfirmOpen(open)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>¿Copiar el horario de {nameOf(sourceId)}?</AlertDialogTitle>
            <AlertDialogDescription asChild>
              <div className="space-y-2 text-sm text-muted-foreground">
                <p>
                  Se reemplazará el horario actual de{' '}
                  {selectedTargets.length === 1 ? 'este profesional' : `estos ${selectedTargets.length} profesionales`}:
                </p>
                <ul className="list-disc pl-5 font-medium text-foreground">
                  {selectedTargets.map(p => (
                    <li key={p.id}>{p.name}</li>
                  ))}
                </ul>
                <p>
                  Su horario anterior se pierde y el cambio aplica de inmediato. No se mueve ni se cancela ningún
                  turno, y los cambios programados no se modifican.
                </p>
              </div>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={copying}>Cancelar</AlertDialogCancel>
            <AlertDialogAction
              onClick={e => {
                e.preventDefault();
                handleCopy();
              }}
              disabled={copying}
            >
              {copying && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              Sí, reemplazar y copiar
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
