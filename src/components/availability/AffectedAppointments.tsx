import { useState } from 'react';
import { AlertTriangle, CheckCircle2, ChevronDown } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';
import { useAffectedAppointments, type AffectedParams } from '@/hooks/useAffectedAppointments';
import { cn } from '@/lib/utils';
import { formatDateEs } from '@/utils/availabilityVersions';

const STATUS_LABELS: Record<string, string> = {
  scheduled: 'Reservado',
  confirmed: 'Confirmado',
  completed: 'Asistió',
  no_show: 'No Asistió',
};

export const affectedCountText = (count: number) =>
  count === 1 ? '1 turno queda fuera de este horario' : `${count} turnos quedan fuera de este horario`;

interface AffectedAppointmentsProps extends AffectedParams {
  versionId: string;
}

/** Conteo y listado de turnos que quedan fuera del horario de un cambio programado. Solo informa. */
export function AffectedAppointments({ versionId, ...params }: AffectedAppointmentsProps) {
  const [open, setOpen] = useState(false);
  const { data, isLoading, isError } = useAffectedAppointments(versionId, params);

  if (isLoading) {
    return <p className="text-sm text-muted-foreground">Calculando turnos afectados…</p>;
  }
  if (isError || !data) {
    return (
      <p className="text-sm text-destructive" role="alert">
        No se pudieron calcular los turnos afectados. Recarga la página para intentarlo de nuevo.
      </p>
    );
  }
  if (data.length === 0) {
    return (
      <p className="flex items-center gap-2 text-sm text-muted-foreground">
        <CheckCircle2 className="h-4 w-4 shrink-0 text-green-600" aria-hidden="true" />
        Turnos afectados: 0. Ningún turno queda fuera de este horario.
      </p>
    );
  }

  return (
    <Collapsible open={open} onOpenChange={setOpen} className="rounded-md border border-amber-300 bg-amber-50 p-3">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <p className="flex items-start gap-2 text-sm font-medium text-amber-900">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <span>Turnos afectados: {affectedCountText(data.length)}.</span>
        </p>
        <CollapsibleTrigger asChild>
          <Button type="button" variant="outline" className="h-11 shrink-0 bg-background">
            {open ? 'Ocultar listado' : 'Ver listado'}
            <ChevronDown className={cn('ml-2 h-4 w-4 transition-transform', open && 'rotate-180')} />
          </Button>
        </CollapsibleTrigger>
      </div>
      <CollapsibleContent>
        <p className="mt-2 text-xs text-amber-900">
          Estos turnos no se mueven ni se cancelan automáticamente. Reprográmalos desde la agenda si corresponde.
        </p>
        <ul className="mt-2 max-h-80 divide-y overflow-y-auto rounded-md border bg-background" aria-label="Turnos afectados">
          {data.map(a => (
            <li key={a.id} className="flex flex-col gap-1 p-3 text-sm sm:flex-row sm:items-center sm:justify-between sm:gap-4">
              <div className="min-w-0">
                <p className="font-medium">
                  {formatDateEs(a.date)} · {a.startTime}
                </p>
                <p className="break-words text-muted-foreground">
                  Paciente: {a.patientName} · Profesional: {a.practitionerName}
                </p>
              </div>
              <Badge variant="secondary" className="w-fit shrink-0">
                {STATUS_LABELS[a.status] || a.status}
              </Badge>
            </li>
          ))}
        </ul>
      </CollapsibleContent>
    </Collapsible>
  );
}
