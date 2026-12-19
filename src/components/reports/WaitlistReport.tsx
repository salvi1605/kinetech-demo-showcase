import { useWaitlistReport } from '@/hooks/useReportData';
import { Skeleton } from '@/components/ui/skeleton';
import { Info } from 'lucide-react';
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from '@/components/ui/table';
import { formatResponseTime } from '@/utils/reportMetrics';

interface Props {
  dateFrom: string;
  dateTo: string;
  practitionerId?: string;
}

export default function WaitlistReport({ dateFrom, dateTo, practitionerId }: Props) {
  const { data, isLoading, isError } = useWaitlistReport({ dateFrom, dateTo, practitionerId });

  if (isLoading) {
    return <div className="space-y-4"><Skeleton className="h-28 w-full" /><Skeleton className="h-48 w-full" /></div>;
  }

  if (isError) {
    return <p role="alert" className="text-destructive text-center py-12">No se pudo cargar el reporte. Intenta de nuevo.</p>;
  }

  if (!data || data.totalOffers === 0) {
    return (
      <p className="text-muted-foreground text-center py-12">
        No hay ofertas de lista de espera en el período seleccionado.
      </p>
    );
  }

  return (
    <div className="report-printable space-y-6">
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <KPICard label="Huecos recuperados" value={data.recovered.toLocaleString()} tone="success" hint="Ofertas confirmadas con su turno creado" />
        <KPICard
          label="Tiempo medio de respuesta"
          value={formatResponseTime(data.avgResponseMinutes)}
          tone="accent"
          hint={data.respondedCount === 0 ? 'Todavía sin respuestas' : `Sobre ${data.respondedCount} ${data.respondedCount === 1 ? 'respuesta' : 'respuestas'}`}
        />
        <KPICard label="Ofertas caducadas" value={data.expired.toLocaleString()} tone="warn" hint="Sin respuesta en 2 horas" />
        <KPICard label="Ofertas rechazadas" value={data.rejected.toLocaleString()} hint="El paciente respondió que no" />
      </div>

      <p className="flex items-start gap-2 text-xs text-muted-foreground">
        <Info className="h-4 w-4 shrink-0" aria-hidden="true" />
        <span>
          Ofertas hechas en el período: <span className="tabular-nums font-medium text-foreground">{data.totalOffers}</span>
          {data.pending > 0 && <> · Pendientes de respuesta: <span className="tabular-nums">{data.pending}</span></>}
          {data.cancelled > 0 && <> · Canceladas por la clínica: <span className="tabular-nums">{data.cancelled}</span></>}
          . El período se toma por la fecha en que se hizo la oferta. El tiempo de respuesta promedia las ofertas
          confirmadas y rechazadas; las canceladas no cuentan como respuesta ni como caducadas.
        </span>
      </p>

      <section aria-labelledby="waitlist-by-practitioner" className="bg-card rounded-lg border min-w-0">
        <h3 id="waitlist-by-practitioner" className="font-semibold text-foreground p-4 border-b">Detalle por profesional</h3>
        <div className="overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Profesional</TableHead>
                <TableHead className="text-right">Ofertas</TableHead>
                <TableHead className="text-right">Recuperados</TableHead>
                <TableHead className="text-right">Rechazadas</TableHead>
                <TableHead className="text-right">Caducadas</TableHead>
                <TableHead className="text-right whitespace-nowrap">Tiempo medio</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {data.practitioners.map(row => (
                <TableRow key={row.practitionerId ?? 'unknown'}>
                  <TableCell className="font-medium">
                    <span className="flex items-center">
                      <span
                        aria-hidden="true"
                        className={`inline-block w-3 h-3 rounded-full mr-2 shrink-0 ${row.color ? '' : 'bg-muted-foreground/40'}`}
                        style={row.color ? { backgroundColor: row.color } : undefined}
                      />
                      {row.practitionerName}
                      {row.isInactive && <span className="ml-2 font-normal text-muted-foreground">(inactivo)</span>}
                    </span>
                  </TableCell>
                  <TableCell className="text-right tabular-nums">{row.offers}</TableCell>
                  <TableCell className="text-right tabular-nums">{row.recovered}</TableCell>
                  <TableCell className="text-right tabular-nums">{row.rejected}</TableCell>
                  <TableCell className="text-right tabular-nums">{row.expired}</TableCell>
                  <TableCell className="text-right tabular-nums whitespace-nowrap">{formatResponseTime(row.avgResponseMinutes)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      </section>
    </div>
  );
}

function KPICard({ label, value, hint, tone }: { label: string; value: string; hint: string; tone?: 'accent' | 'warn' | 'success' }) {
  const color = tone === 'warn' ? 'text-destructive' : tone === 'success' ? 'text-accent' : tone === 'accent' ? 'text-primary' : 'text-foreground';
  return (
    <div className="bg-card rounded-lg border p-4">
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className={`text-2xl font-bold ${color}`}>{value}</p>
      <p className="text-xs text-muted-foreground">{hint}</p>
    </div>
  );
}
