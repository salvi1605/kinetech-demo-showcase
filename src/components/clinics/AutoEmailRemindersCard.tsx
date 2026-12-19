import { useEffect, useId, useState } from 'react';
import { BellRing, Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import { supabase } from '@/integrations/supabase/client';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { TimePicker } from '@/components/shared/TimePicker';
import {
  DEFAULT_QUIET_END, DEFAULT_QUIET_START, describeQuietHours, toHHmm, validateQuietHours,
  type QuietHoursErrors,
} from '@/utils/autoReminderSettings';

interface AutoEmailRemindersCardProps {
  clinicId: string;
  clinicName: string;
  settings: {
    auto_email_reminders_enabled?: boolean | null;
    reminder_quiet_start?: string | null;
    reminder_quiet_end?: string | null;
  } | null;
  onSaved: () => void;
}

/**
 * Configuración del recordatorio AUTOMÁTICO de 24 h. Es independiente del envío
 * manual (`email_reminders_enabled`): esta tarjeta nunca lee ni escribe ese ajuste.
 */
export function AutoEmailRemindersCard({ clinicId, clinicName, settings, onSaved }: AutoEmailRemindersCardProps) {
  const savedEnabled = settings?.auto_email_reminders_enabled === true;
  const savedStart = toHHmm(settings?.reminder_quiet_start, DEFAULT_QUIET_START);
  const savedEnd = toHHmm(settings?.reminder_quiet_end, DEFAULT_QUIET_END);

  const [enabled, setEnabled] = useState(savedEnabled);
  const [start, setStart] = useState(savedStart);
  const [end, setEnd] = useState(savedEnd);
  const [errors, setErrors] = useState<QuietHoursErrors>({});
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const ids = useId();

  // Al cambiar de clínica o al recargar lo guardado, la tarjeta vuelve a lo que hay en la base.
  useEffect(() => {
    setEnabled(savedEnabled);
    setStart(savedStart);
    setEnd(savedEnd);
    setErrors({});
  }, [clinicId, savedEnabled, savedStart, savedEnd]);

  const isDirty = enabled !== savedEnabled || start !== savedStart || end !== savedEnd;
  const quietValid = Object.keys(validateQuietHours(start, end)).length === 0;

  const persist = async () => {
    setIsSaving(true);
    try {
      const { data, error } = await supabase
        .from('clinic_settings')
        .upsert(
          {
            clinic_id: clinicId,
            auto_email_reminders_enabled: enabled,
            reminder_quiet_start: start,
            reminder_quiet_end: end,
            updated_at: new Date().toISOString(),
          },
          { onConflict: 'clinic_id' },
        )
        .select('auto_email_reminders_enabled')
        .single();
      if (error) throw error;

      // La base apaga el interruptor en una configuración recién creada: se informa lo que quedó de verdad.
      if (enabled && data?.auto_email_reminders_enabled !== true) {
        toast.warning('Se guardó el horario de silencio, pero el interruptor quedó apagado. Enciéndelo de nuevo y guarda.');
      } else if (enabled !== savedEnabled) {
        toast.success(enabled ? 'Recordatorios automáticos encendidos' : 'Recordatorios automáticos apagados');
      } else {
        toast.success('Horario de silencio guardado');
      }
      onSaved();
    } catch (err: unknown) {
      console.error('Error saving automatic reminder settings:', err);
      toast.error('No se pudo guardar la configuración de recordatorios automáticos. Intenta de nuevo.');
    } finally {
      setIsSaving(false);
    }
  };

  const handleSave = () => {
    const found = validateQuietHours(start, end);
    setErrors(found);
    if (Object.keys(found).length > 0) return;
    if (enabled && !savedEnabled) {
      setConfirmOpen(true);
      return;
    }
    void persist();
  };

  return (
    <Card data-testid="auto-email-reminders-card">
      <CardHeader>
        <div className="flex flex-wrap items-center gap-2">
          <BellRing className="h-5 w-5 text-primary" aria-hidden="true" />
          <CardTitle>Recordatorios automáticos por email</CardTitle>
          <Badge variant={savedEnabled ? 'default' : 'secondary'} data-testid="auto-reminders-state">
            {savedEnabled ? 'Encendido' : 'Apagado'}
          </Badge>
        </div>
        <CardDescription>
          AgendixPro envía por su cuenta un único recordatorio 24 horas antes de cada turno. Es independiente del
          envío manual por correo de la tarjeta anterior: encender uno no enciende el otro.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-6">
        <div className="flex flex-row items-start justify-between gap-4 rounded-lg border p-3">
          <div className="space-y-2">
            <Label htmlFor={`${ids}-switch`} className="text-sm font-medium">
              Enviar recordatorios automáticos por email
            </Label>
            <ul className="list-disc space-y-1 pl-5 text-sm text-muted-foreground">
              <li>Solo envía el recordatorio del turno, 24 horas antes. No envía ningún otro correo.</li>
              <li>Solo lo reciben los pacientes con autorización de contacto por email en su ficha.</li>
              <li>Respeta el horario de silencio: si el envío caería dentro, se adelanta a antes de que empiece.</li>
              <li>Nace apagado y nunca se enciende solo: solo cambia cuando lo guardas aquí.</li>
            </ul>
          </div>
          <Switch
            id={`${ids}-switch`}
            checked={enabled}
            onCheckedChange={setEnabled}
            disabled={isSaving}
            className="mt-1 shrink-0"
          />
        </div>

        <fieldset className="space-y-3">
          <legend className="text-sm font-medium">Horario de silencio</legend>
          <p className="text-sm text-muted-foreground">
            Hora de {clinicName}. Puede cruzar la medianoche, como 21:00 a 08:00.
          </p>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div className="space-y-2">
              <p className="text-sm font-medium leading-none" aria-hidden="true">Inicio del silencio</p>
              <TimePicker value={start} onChange={setStart} ariaLabel="Inicio del silencio" />
              {errors.start && (
                <p role="alert" className="text-sm font-medium text-destructive" data-testid="quiet-start-error">
                  {errors.start}
                </p>
              )}
            </div>
            <div className="space-y-2">
              <p className="text-sm font-medium leading-none" aria-hidden="true">Fin del silencio</p>
              <TimePicker value={end} onChange={setEnd} ariaLabel="Fin del silencio" />
              {errors.end && (
                <p role="alert" className="text-sm font-medium text-destructive" data-testid="quiet-end-error">
                  {errors.end}
                </p>
              )}
            </div>
          </div>
          {quietValid && (
            <p className="text-sm text-muted-foreground" data-testid="quiet-summary">
              {describeQuietHours(start, end)}
            </p>
          )}
        </fieldset>

        <div className="flex flex-col-reverse gap-3 sm:flex-row sm:items-center sm:justify-end">
          {isDirty && <p className="text-sm text-muted-foreground">Tienes cambios sin guardar.</p>}
          <Button type="button" onClick={handleSave} disabled={isSaving || !isDirty} className="min-h-11">
            {isSaving && <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />}
            Guardar recordatorios automáticos
          </Button>
        </div>
      </CardContent>

      <AlertDialog open={confirmOpen} onOpenChange={setConfirmOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>¿Encender los recordatorios automáticos?</AlertDialogTitle>
            <AlertDialogDescription>
              A partir de ahora, {clinicName} enviará por email un recordatorio 24 horas antes de cada turno a los
              pacientes con autorización de contacto por email, sin que nadie tenga que pulsar un botón.{' '}
              {describeQuietHours(start, end)} Puedes apagarlo cuando quieras.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancelar</AlertDialogCancel>
            <AlertDialogAction onClick={() => void persist()}>Sí, encender</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Card>
  );
}
