import { useQuery } from '@tanstack/react-query';
import { useSearchParams } from 'react-router-dom';
import { format } from 'date-fns';
import { ChevronLeft, ChevronRight, Inbox, RefreshCw } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { cn } from '@/lib/utils';
import { parseLocalDate } from '@/utils/dateUtils';
import { formatPatientFullName } from '@/utils/formatters';
import { reminderReasonLabel, reminderResult, type ReminderResultTone } from '@/utils/autoReminderSettings';
import { fetchAutoReminderLog, totalPages, type AutoReminderLogRow } from '@/utils/autoReminderLogStorage';

const PAGE_PARAM = 'registro';

const TONE_CLASS: Record<ReminderResultTone, string> = {
  success: 'border-accent/60 bg-accent/10 text-foreground',
  muted: 'border-border bg-muted text-foreground',
  destructive: 'border-destructive/60 bg-destructive/10 text-foreground',
  pending: 'border-primary/50 bg-primary/10 text-foreground',
};

const patientName = (row: AutoReminderLogRow): string =>
  row.patient
    ? formatPatientFullName({ ...row.patient, full_name: row.patient.full_name ?? undefined })
    : 'Paciente no disponible';

const appointmentLabel = (row: AutoReminderLogRow): string =>
  row.appointment
    ? `${format(parseLocalDate(row.appointment.date), 'dd/MM/yyyy')} ${row.appointment.start_time.slice(0, 5)}`
    : 'Turno no disponible';

const loggedAt = (row: AutoReminderLogRow): string => format(new Date(row.created_at), 'dd/MM/yyyy HH:mm');

function ResultBadge({ result }: { result: string }) {
  const { label, tone } = reminderResult(result);
  return <Badge variant="outline" className={cn('whitespace-nowrap', TONE_CLASS[tone])}>{label}</Badge>;
}

/** Registro de solo lectura de los recordatorios automáticos de una clínica. */
export function AutoReminderLogCard({ clinicId }: { clinicId: string }) {
  const [searchParams, setSearchParams] = useSearchParams();
  const parsed = Number.parseInt(searchParams.get(PAGE_PARAM) ?? '1', 10);
  const page = Number.isFinite(parsed) && parsed >= 1 ? parsed : 1;

  const { data, isLoading, isError, isFetching, refetch } = useQuery({
    queryKey: ['auto-reminder-log', clinicId, page],
    queryFn: () => fetchAutoReminderLog(clinicId, page),
    enabled: !!clinicId,
  });

  const goTo = (next: number) =>
    setSearchParams((prev) => {
      const params = new URLSearchParams(prev);
      if (next <= 1) params.delete(PAGE_PARAM);
      else params.set(PAGE_PARAM, String(next));
      return params;
    }, { replace: true });

  const rows = data?.rows ?? [];
  const pages = totalPages(data?.total ?? 0);

  return (
    <Card data-testid="auto-reminder-log-card">
      <CardHeader>
        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div className="space-y-1.5">
            <CardTitle>Registro de recordatorios automáticos</CardTitle>
            <CardDescription>
              Cada recordatorio automático que se envió, se omitió o falló, con su motivo. Es solo de consulta:
              no se puede crear, editar ni borrar.
            </CardDescription>
          </div>
          <Button type="button" variant="outline" onClick={() => void refetch()} disabled={isFetching} className="min-h-11 shrink-0">
            <RefreshCw className={cn('mr-2 h-4 w-4', isFetching && 'animate-spin')} aria-hidden="true" />
            Actualizar
          </Button>
        </div>
      </CardHeader>
      <CardContent>
        {isLoading ? (
          <div className="space-y-2" aria-busy="true">
            <Skeleton className="h-10 w-full" />
            <Skeleton className="h-10 w-full" />
            <Skeleton className="h-10 w-full" />
          </div>
        ) : isError ? (
          <p role="alert" className="py-8 text-center text-destructive">
            No se pudo cargar el registro. Intenta de nuevo.
          </p>
        ) : rows.length === 0 ? (
          <div className="py-10 text-center" data-testid="auto-reminder-log-empty">
            <Inbox className="mx-auto mb-3 h-10 w-10 text-muted-foreground" aria-hidden="true" />
            <p className="font-medium">Todavía no hay recordatorios automáticos registrados</p>
            <p className="mt-1 text-sm text-muted-foreground">
              Cuando el interruptor esté encendido, aquí verás cada recordatorio enviado, omitido o fallido.
            </p>
          </div>
        ) : (
          <>
            {/* Escritorio y tablet */}
            <div className="hidden md:block">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Fecha</TableHead>
                    <TableHead>Paciente</TableHead>
                    <TableHead>Turno</TableHead>
                    <TableHead>Resultado</TableHead>
                    <TableHead>Motivo</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {rows.map((row) => (
                    <TableRow key={row.id}>
                      <TableCell className="whitespace-nowrap tabular-nums">{loggedAt(row)}</TableCell>
                      <TableCell className="font-medium">{patientName(row)}</TableCell>
                      <TableCell className="whitespace-nowrap tabular-nums">{appointmentLabel(row)}</TableCell>
                      <TableCell><ResultBadge result={row.result} /></TableCell>
                      <TableCell className="text-muted-foreground">{reminderReasonLabel(row.result, row.reason)}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>

            {/* Móvil */}
            <ul className="space-y-3 md:hidden">
              {rows.map((row) => (
                <li key={row.id} className="rounded-lg border p-3 text-sm">
                  <div className="flex items-start justify-between gap-2">
                    <span className="font-medium">{patientName(row)}</span>
                    <ResultBadge result={row.result} />
                  </div>
                  <dl className="mt-2 space-y-1 text-muted-foreground">
                    <div className="flex gap-1"><dt>Turno:</dt><dd className="tabular-nums">{appointmentLabel(row)}</dd></div>
                    <div className="flex gap-1"><dt>Registrado:</dt><dd className="tabular-nums">{loggedAt(row)}</dd></div>
                    <div><dt className="sr-only">Motivo</dt><dd>{reminderReasonLabel(row.result, row.reason)}</dd></div>
                  </dl>
                </li>
              ))}
            </ul>

            {pages > 1 && (
              <nav aria-label="Páginas del registro" className="mt-4 flex items-center justify-between gap-3">
                <Button type="button" variant="outline" onClick={() => goTo(page - 1)} disabled={page <= 1} className="min-h-11">
                  <ChevronLeft className="mr-1 h-4 w-4" aria-hidden="true" />
                  Anterior
                </Button>
                <span className="text-sm text-muted-foreground tabular-nums">Página {page} de {pages}</span>
                <Button type="button" variant="outline" onClick={() => goTo(page + 1)} disabled={page >= pages} className="min-h-11">
                  Siguiente
                  <ChevronRight className="ml-1 h-4 w-4" aria-hidden="true" />
                </Button>
              </nav>
            )}
          </>
        )}
      </CardContent>
    </Card>
  );
}
