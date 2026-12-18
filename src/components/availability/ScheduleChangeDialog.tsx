import { useState } from 'react';
import { format } from 'date-fns';
import { es } from 'date-fns/locale';
import { AlertCircle, CalendarIcon, Loader2, Save, X } from 'lucide-react';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Calendar } from '@/components/ui/calendar';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Label } from '@/components/ui/label';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { AvailabilityEditor, type AvailabilityDay } from '@/components/practitioners/AvailabilityEditor';
import { cn } from '@/lib/utils';
import { parseLocalDate, toISODate, todayISO } from '@/utils/dateUtils';
import {
  formatDateEs,
  summarizeTemplate,
  validateVersionDates,
  validateVersionEndDate,
  validateWeeklyTemplate,
  type VersionRange,
} from '@/utils/availabilityVersions';

export interface ScheduleChangeValues {
  validFrom: string;
  validUntil: string | null;
  days: AvailabilityDay[];
}

interface ScheduleChangeDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  practitionerName: string;
  /** Si viene, se edita ese cambio; si no, se crea uno nuevo. */
  editingId?: string;
  /**
   * El horario ya empezó a regir: solo se puede poner o quitar su fecha de fin.
   * La fecha de inicio y las horas quedan fijas (nada retroactivo).
   */
  endOnly?: boolean;
  initialValidFrom: string | null;
  initialValidUntil: string | null;
  initialDays: AvailabilityDay[];
  /** Los demás cambios programados del mismo profesional. */
  otherVersions: VersionRange[];
  onSubmit: (values: ScheduleChangeValues) => Promise<void>;
}

const cloneDays = (days: AvailabilityDay[]): AvailabilityDay[] =>
  days.map(d => ({ ...d, slots: d.slots.map(s => ({ ...s })) }));

interface DateFieldProps {
  id: string;
  label: string;
  value: string | null;
  onChange: (iso: string | null) => void;
  isDisabled: (date: Date) => boolean;
  placeholder: string;
  clearable?: boolean;
  hint?: string;
}

const DateField = ({ id, label, value, onChange, isDisabled, placeholder, clearable, hint }: DateFieldProps) => {
  const [open, setOpen] = useState(false);
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id}>{label}</Label>
      <div className="flex items-center gap-1">
        <Popover open={open} onOpenChange={setOpen}>
          <PopoverTrigger asChild>
            <Button
              id={id}
              type="button"
              variant="outline"
              className={cn('h-11 w-full justify-start font-normal', !value && 'text-muted-foreground')}
            >
              <CalendarIcon className="mr-2 h-4 w-4 shrink-0" />
              {value ? format(parseLocalDate(value), 'dd/MM/yyyy') : placeholder}
            </Button>
          </PopoverTrigger>
          <PopoverContent className="w-auto p-0" align="start">
            <Calendar
              mode="single"
              locale={es}
              weekStartsOn={1}
              selected={value ? parseLocalDate(value) : undefined}
              defaultMonth={value ? parseLocalDate(value) : undefined}
              onSelect={date => {
                onChange(date ? toISODate(date) : null);
                setOpen(false);
              }}
              disabled={isDisabled}
              initialFocus
              className="pointer-events-auto p-3"
            />
          </PopoverContent>
        </Popover>
        {clearable && value && (
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="h-11 w-11 shrink-0"
            onClick={() => onChange(null)}
            aria-label={`Quitar fecha «${label}»`}
          >
            <X className="h-4 w-4" />
          </Button>
        )}
      </div>
      {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
    </div>
  );
};

export function ScheduleChangeDialog({
  open,
  onOpenChange,
  practitionerName,
  editingId,
  endOnly = false,
  initialValidFrom,
  initialValidUntil,
  initialDays,
  otherVersions,
  onSubmit,
}: ScheduleChangeDialogProps) {
  const [validFrom, setValidFrom] = useState<string | null>(initialValidFrom);
  const [validUntil, setValidUntil] = useState<string | null>(initialValidUntil);
  const [days, setDays] = useState<AvailabilityDay[]>(() => cloneDays(initialDays));
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const today = todayISO();

  const handleSave = async () => {
    const validationError =
      endOnly && editingId && validFrom
        ? validateVersionEndDate({ id: editingId, validFrom, validUntil, today, others: otherVersions })
        : validateVersionDates({ id: editingId, validFrom, validUntil, today, others: otherVersions }) ||
          validateWeeklyTemplate(days);
    if (validationError) {
      setError(validationError);
      return;
    }
    setError(null);
    setSaving(true);
    try {
      await onSubmit({ validFrom: validFrom as string, validUntil, days });
      onOpenChange(false);
    } catch (err: any) {
      console.error('Error saving scheduled availability change:', err);
      setError('No se pudo guardar el cambio programado. Recarga la página e inténtalo de nuevo.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={next => !saving && onOpenChange(next)}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-3xl">
        <DialogHeader className="min-w-0">
          <DialogTitle>
            {endOnly ? 'Fecha de fin del horario' : editingId ? 'Editar cambio programado' : 'Programar cambio'}
          </DialogTitle>
          <DialogDescription>
            {endOnly
              ? `Este horario de ${practitionerName} ya empezó a regir: solo puedes ponerle o quitarle la fecha de fin. Su fecha de inicio y sus horas no se modifican.`
              : `Horario de ${practitionerName} que empezará a regir en la fecha que elijas. La plantilla actual no se modifica.`}
          </DialogDescription>
        </DialogHeader>

        <div className="min-w-0 space-y-5">
          <div className="grid gap-4 sm:grid-cols-2">
            {endOnly ? (
              <div className="space-y-1.5">
                <p className="text-sm font-medium leading-none">Válido desde</p>
                <p className="flex h-11 items-center rounded-md border bg-muted px-3 text-sm">
                  {validFrom ? formatDateEs(validFrom) : ''}
                </p>
                <p className="text-xs text-muted-foreground">Ya empezó a regir: no se puede cambiar.</p>
              </div>
            ) : (
              <DateField
                id="schedule-valid-from"
                label="Válido desde"
                value={validFrom}
                onChange={setValidFrom}
                isDisabled={date => toISODate(date) <= today}
                placeholder="Elige una fecha"
                hint="Solo fechas futuras, a partir de mañana."
              />
            )}
            <DateField
              id="schedule-valid-until"
              label="Válido hasta (opcional)"
              value={validUntil}
              onChange={setValidUntil}
              isDisabled={date =>
                endOnly
                  ? toISODate(date) < today
                  : toISODate(date) <= (validFrom && validFrom > today ? validFrom : today)
              }
              placeholder="Sin fecha de fin"
              clearable
              hint={
                endOnly
                  ? 'Desde hoy en adelante. Sin fecha de fin, el horario rige indefinidamente.'
                  : 'Sin fecha de fin, el horario rige indefinidamente.'
              }
            />
          </div>

          <div className="space-y-2">
            <h3 className="text-sm font-medium">Horario semanal</h3>
            {endOnly ? (
              <ul className="rounded-md border bg-muted p-3 text-sm text-muted-foreground">
                {summarizeTemplate(days).map(line => (
                  <li key={line}>{line}</li>
                ))}
              </ul>
            ) : (
              <AvailabilityEditor value={days} onChange={setDays} showCapacity idPrefix="schedule-change-" />
            )}
          </div>

          {error && (
            <Alert variant="destructive" role="alert">
              <AlertCircle className="h-4 w-4" />
              <AlertDescription>{error}</AlertDescription>
            </Alert>
          )}
        </div>

        <DialogFooter className="gap-2 sm:gap-0">
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)} disabled={saving}>
            Cancelar
          </Button>
          <Button type="button" onClick={handleSave} disabled={saving}>
            {saving ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Save className="mr-2 h-4 w-4" />}
            {endOnly ? 'Guardar fecha de fin' : editingId ? 'Guardar cambio' : 'Programar cambio'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
