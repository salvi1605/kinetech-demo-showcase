import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import * as z from 'zod';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Form, FormControl, FormField, FormItem, FormLabel, FormMessage, FormDescription } from '@/components/ui/form';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { Separator } from '@/components/ui/separator';
import { Textarea } from '@/components/ui/textarea';
import { toast } from 'sonner';
import { supabase } from '@/integrations/supabase/client';
import { Loader2, MailWarning } from 'lucide-react';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { clinicContactEmailSchema, normalizeClinicContactEmail } from '@/utils/clinicContactEmail';
import { TimePicker } from '@/components/shared/TimePicker';

const editClinicSchema = z.object({
  name: z.string().min(1, 'Nombre requerido'),
  country_code: z.string().min(1, 'País requerido'),
  timezone: z.string().min(1, 'Zona horaria requerida'),
  default_locale: z.string().min(1, 'Idioma requerido'),
  default_currency: z.string().min(1, 'Moneda requerida'),
  is_active: z.boolean(),
  address: z.string().max(300).optional().or(z.literal('')),
  contact_phone: z.string().max(50).optional().or(z.literal('')),
  contact_email: clinicContactEmailSchema,
  appointment_instructions: z.string().max(1000).optional().or(z.literal('')),
  min_slot_minutes: z.number().min(15).max(60),
  sub_slots_per_block: z.number().min(1, 'Mínimo 1').max(10, 'Máximo 10'),
  workday_start: z.string().regex(/^([01]\d|2[0-3]):([0-5]\d)$/, 'Formato inválido (HH:mm)'),
  workday_end: z.string().regex(/^([01]\d|2[0-3]):([0-5]\d)$/, 'Formato inválido (HH:mm)'),
  allow_professional_self_block: z.boolean(),
  auto_mark_no_show: z.boolean(),
  auto_mark_no_show_time: z.string().regex(/^([01]\d|2[0-3]):([0-5]\d)$/, 'Formato inválido (HH:mm)'),
  email_reminders_enabled: z.boolean(),
  email_subject_override: z.string().max(150).optional().or(z.literal('')),
  email_custom_message: z.string().max(500).optional().or(z.literal('')),
});

type EditClinicFormData = z.infer<typeof editClinicSchema>;

interface Clinic {
  id: string;
  name: string;
  country_code: string | null;
  timezone: string;
  default_locale: string | null;
  default_currency: string | null;
  is_active: boolean | null;
  address?: string | null;
  contact_phone?: string | null;
  contact_email?: string | null;
  appointment_instructions?: string | null;
}

interface ClinicSettings {
  id: string;
  clinic_id: string;
  min_slot_minutes: number | null;
  sub_slots_per_block: number | null;
  workday_start: string | null;
  workday_end: string | null;
  allow_professional_self_block: boolean | null;
  auto_mark_no_show: boolean | null;
  auto_mark_no_show_time: string | null;
  email_reminders_enabled?: boolean | null;
  email_subject_override?: string | null;
  email_custom_message?: string | null;
}

interface EditClinicFormProps {
  clinic: Clinic;
  settings: ClinicSettings | null;
  onSuccess: () => void;
}

const TIMEZONES = [
  { value: 'America/Argentina/Buenos_Aires', label: 'Argentina - Buenos Aires' },
  { value: 'America/Toronto', label: 'Canadá - Toronto' },
  { value: 'America/Vancouver', label: 'Canadá - Vancouver' },
  { value: 'America/New_York', label: 'EE.UU. - Nueva York' },
  { value: 'America/Los_Angeles', label: 'EE.UU. - Los Ángeles' },
  { value: 'America/Mexico_City', label: 'México - Ciudad de México' },
  { value: 'Europe/Madrid', label: 'España - Madrid' },
];

const COUNTRIES = [
  { value: 'AR', label: 'Argentina' },
  { value: 'CA', label: 'Canadá' },
  { value: 'US', label: 'Estados Unidos' },
  { value: 'MX', label: 'México' },
  { value: 'ES', label: 'España' },
];

const CURRENCIES = [
  { value: 'ARS', label: 'Peso Argentino (ARS)' },
  { value: 'CAD', label: 'Dólar Canadiense (CAD)' },
  { value: 'USD', label: 'Dólar Estadounidense (USD)' },
  { value: 'MXN', label: 'Peso Mexicano (MXN)' },
  { value: 'EUR', label: 'Euro (EUR)' },
];

export function EditClinicForm({ clinic, settings, onSuccess }: EditClinicFormProps) {
  const [isSaving, setIsSaving] = useState(false);

  // Asegurar formato HH:mm (5 caracteres) - elimina segundos si existen
  const formatTimeValue = (value: string | undefined | null, defaultValue: string): string => {
    if (!value) return defaultValue;
    const parts = value.split(':');
    if (parts.length >= 2) {
      const hours = String(Math.min(23, parseInt(parts[0] || '0', 10))).padStart(2, '0');
      const minutes = String(Math.min(59, parseInt(parts[1] || '0', 10))).padStart(2, '0');
      return `${hours}:${minutes}`;
    }
    return defaultValue;
  };

  const form = useForm<EditClinicFormData>({
    resolver: zodResolver(editClinicSchema),
    values: {
      name: clinic.name,
      country_code: clinic.country_code || 'AR',
      timezone: clinic.timezone,
      default_locale: clinic.default_locale || 'es',
      default_currency: clinic.default_currency || 'ARS',
      is_active: clinic.is_active ?? true,
      address: clinic.address || '',
      contact_phone: clinic.contact_phone || '',
      contact_email: clinic.contact_email || '',
      appointment_instructions: clinic.appointment_instructions || '',
      min_slot_minutes: settings?.min_slot_minutes || 30,
      sub_slots_per_block: settings?.sub_slots_per_block ?? 5,
      workday_start: formatTimeValue(settings?.workday_start, '08:00'),
      workday_end: formatTimeValue(settings?.workday_end, '19:00'),
      allow_professional_self_block: settings?.allow_professional_self_block ?? true,
      auto_mark_no_show: settings?.auto_mark_no_show ?? true,
      auto_mark_no_show_time: formatTimeValue(settings?.auto_mark_no_show_time, '00:00'),
      email_reminders_enabled: settings?.email_reminders_enabled ?? false,
      email_subject_override: settings?.email_subject_override || '',
      email_custom_message: settings?.email_custom_message || '',
    },
  });

  const onSubmit = async (data: EditClinicFormData) => {
    setIsSaving(true);
    try {
      // Normalizar valores de hora antes de guardar
      const workday_start = formatTimeValue(data.workday_start, "08:00");
      const workday_end = formatTimeValue(data.workday_end, "19:00");
      const auto_mark_no_show_time = formatTimeValue(data.auto_mark_no_show_time, "00:00");

      // Update clinic
      const { error: clinicError } = await supabase
        .from('clinics')
        .update({
          name: data.name,
          country_code: data.country_code,
          timezone: data.timezone,
          default_locale: data.default_locale,
          default_currency: data.default_currency,
          is_active: data.is_active,
          address: data.address?.trim() || null,
          contact_phone: data.contact_phone?.trim() || null,
          contact_email: normalizeClinicContactEmail(data.contact_email),
          appointment_instructions: data.appointment_instructions?.trim() || null,
          updated_at: new Date().toISOString(),
        })
        .eq('id', clinic.id);

      if (clinicError) throw clinicError;

      // Upsert clinic settings
      const { error: settingsError } = await supabase
        .from('clinic_settings')
        .upsert({
          clinic_id: clinic.id,
          min_slot_minutes: data.min_slot_minutes,
          sub_slots_per_block: data.sub_slots_per_block,
          workday_start,
          workday_end,
          allow_professional_self_block: data.allow_professional_self_block,
          auto_mark_no_show: data.auto_mark_no_show,
          auto_mark_no_show_time,
          email_reminders_enabled: data.email_reminders_enabled,
          email_subject_override: data.email_subject_override?.trim() || null,
          email_custom_message: data.email_custom_message?.trim() || null,
          updated_at: new Date().toISOString(),
        }, {
          onConflict: 'clinic_id'
        });

      if (settingsError) throw settingsError;

      toast.success('Configuración guardada correctamente');
      onSuccess();
    } catch (error: any) {
      console.error('Error saving clinic:', error);
      toast.error(error.message || 'Error al guardar configuración');
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <Form {...form}>
      <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-6">
        {/* Información Básica */}
        <Card>
          <CardHeader>
            <CardTitle>Información de la Clínica</CardTitle>
            <CardDescription>
              Datos básicos y configuración regional
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <FormField
              control={form.control}
              name="name"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>Nombre de la Clínica</FormLabel>
                  <FormControl>
                    <Input {...field} />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <FormField
                control={form.control}
                name="country_code"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>País</FormLabel>
                    <Select onValueChange={field.onChange} value={field.value}>
                      <FormControl>
                        <SelectTrigger>
                          <SelectValue />
                        </SelectTrigger>
                      </FormControl>
                      <SelectContent>
                        {COUNTRIES.map((country) => (
                          <SelectItem key={country.value} value={country.value}>
                            {country.label}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    <FormMessage />
                  </FormItem>
                )}
              />

              <FormField
                control={form.control}
                name="timezone"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>Zona Horaria</FormLabel>
                    <Select onValueChange={field.onChange} value={field.value}>
                      <FormControl>
                        <SelectTrigger>
                          <SelectValue />
                        </SelectTrigger>
                      </FormControl>
                      <SelectContent>
                        {TIMEZONES.map((tz) => (
                          <SelectItem key={tz.value} value={tz.value}>
                            {tz.label}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    <FormMessage />
                  </FormItem>
                )}
              />
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <FormField
                control={form.control}
                name="default_locale"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>Idioma</FormLabel>
                    <Select onValueChange={field.onChange} value={field.value}>
                      <FormControl>
                        <SelectTrigger>
                          <SelectValue />
                        </SelectTrigger>
                      </FormControl>
                      <SelectContent>
                        <SelectItem value="es">Español</SelectItem>
                        <SelectItem value="en">English</SelectItem>
                      </SelectContent>
                    </Select>
                    <FormMessage />
                  </FormItem>
                )}
              />

              <FormField
                control={form.control}
                name="default_currency"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>Moneda</FormLabel>
                    <Select onValueChange={field.onChange} value={field.value}>
                      <FormControl>
                        <SelectTrigger>
                          <SelectValue />
                        </SelectTrigger>
                      </FormControl>
                      <SelectContent>
                        {CURRENCIES.map((currency) => (
                          <SelectItem key={currency.value} value={currency.value}>
                            {currency.label}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    <FormMessage />
                  </FormItem>
                )}
              />
            </div>

            <FormField
              control={form.control}
              name="is_active"
              render={({ field }) => (
                <FormItem className="flex flex-row items-center justify-between rounded-lg border p-3">
                  <div className="space-y-0.5">
                    <FormLabel>Estado de la Clínica</FormLabel>
                    <FormDescription>
                      {field.value ? 'Clínica activa' : 'Clínica inactiva'}
                    </FormDescription>
                  </div>
                  <FormControl>
                    <Switch
                      checked={field.value}
                      onCheckedChange={field.onChange}
                    />
                  </FormControl>
                </FormItem>
              )}
            />

            <Separator />

            <div className="space-y-1">
              <h4 className="text-sm font-medium">Datos de contacto para pacientes</h4>
              <p className="text-xs text-muted-foreground">
                Aparecen en los correos manuales de "Información del turno".
              </p>
            </div>

            <FormField
              control={form.control}
              name="address"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>Dirección de la clínica</FormLabel>
                  <FormControl>
                    <Input placeholder="Av. Siempre Viva 123, Piso 2" {...field} />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />

            <FormField
              control={form.control}
              name="contact_phone"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>Teléfono de contacto</FormLabel>
                  <FormControl>
                    <Input placeholder="+54 11 1234-5678" {...field} />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />

            <FormField
              control={form.control}
              name="contact_email"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>Email de la clínica</FormLabel>
                  <FormControl>
                    <Input
                      type="email"
                      inputMode="email"
                      autoComplete="off"
                      placeholder="recepcion@tuclinica.com"
                      {...field}
                    />
                  </FormControl>
                  <FormDescription>
                    Aquí llegan las respuestas de los pacientes a las ofertas de la lista de espera.
                  </FormDescription>
                  <FormMessage />
                </FormItem>
              )}
            />

            {!clinic.contact_email && (
              <Alert className="border-warning/50 bg-warning/10" data-testid="clinic-email-missing">
                <MailWarning className="h-4 w-4" />
                <AlertTitle>Falta el email de la clínica</AlertTitle>
                <AlertDescription>
                  Carga el email de la clínica para recibir ahí las respuestas a las ofertas de la lista de
                  espera. Mientras esté vacío, cada respuesta llega al email personal de quien hizo la oferta.
                </AlertDescription>
              </Alert>
            )}

            <FormField
              control={form.control}
              name="appointment_instructions"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>Instrucciones para el turno (opcional)</FormLabel>
                  <FormControl>
                    <Textarea
                      rows={3}
                      placeholder="Ej: Llega 10 minutos antes con ropa cómoda."
                      {...field}
                    />
                  </FormControl>
                  <FormDescription>
                    Texto libre que se incluye en cada correo enviado a pacientes.
                  </FormDescription>
                  <FormMessage />
                </FormItem>
              )}
            />
          </CardContent>
        </Card>

        {/* Configuración de Agenda */}
        <Card>
          <CardHeader>
            <CardTitle>Configuración de Agenda</CardTitle>
            <CardDescription>
              Parámetros de funcionamiento de la agenda de turnos
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <FormField
              control={form.control}
              name="min_slot_minutes"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>Duración de Bloque Base (minutos)</FormLabel>
                  <FormControl>
                    <Input
                      type="number"
                      min={15}
                      max={60}
                      step={15}
                      {...field}
                      onChange={(e) => field.onChange(parseInt(e.target.value))}
                    />
                  </FormControl>
                  <FormDescription>
                    Duración estándar de cada bloque de tiempo (recomendado: 30)
                  </FormDescription>
                  <FormMessage />
                </FormItem>
              )}
            />

            <FormField
              control={form.control}
              name="sub_slots_per_block"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>Sub-slots por Bloque</FormLabel>
                  <FormControl>
                    <Input
                      type="number"
                      min={1}
                      max={10}
                      step={1}
                      {...field}
                      onChange={(e) => field.onChange(parseInt(e.target.value))}
                    />
                  </FormControl>
                  <FormDescription>
                    Número de turnos simultáneos permitidos en cada bloque de 30 minutos
                  </FormDescription>
                  <FormMessage />
                </FormItem>
              )}
            />

            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
              <FormField
                control={form.control}
                name="workday_start"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>Hora de Inicio</FormLabel>
                    <FormControl>
                      <TimePicker
                        value={field.value || "08:00"}
                        onChange={field.onChange}
                      />
                    </FormControl>
                    <FormDescription>
                      Primera hora disponible para turnos (formato 24h: 08:00)
                    </FormDescription>
                    <FormMessage />
                  </FormItem>
                )}
              />

              <FormField
                control={form.control}
                name="workday_end"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>Hora del último turno</FormLabel>
                    <FormControl>
                      <TimePicker
                        value={field.value || "19:00"}
                        onChange={field.onChange}
                      />
                    </FormControl>
                    <FormDescription>
                      Hora a la que puede empezar el último turno. Con bloques de 30 min, el último turno termina 30 min después (ej.: 19:00 → cierre 19:30)
                    </FormDescription>
                    <FormMessage />
                  </FormItem>
                )}
              />
            </div>

            <Separator />

            <FormField
              control={form.control}
              name="allow_professional_self_block"
              render={({ field }) => (
                <FormItem className="flex flex-row items-center justify-between rounded-lg border p-3">
                  <div className="space-y-0.5">
                    <FormLabel>Autobloqueo de Profesionales</FormLabel>
                    <FormDescription>
                      Permitir que los profesionales bloqueen sus propios horarios
                    </FormDescription>
                  </div>
                  <FormControl>
                    <Switch
                      checked={field.value}
                      onCheckedChange={field.onChange}
                    />
                  </FormControl>
                </FormItem>
              )}
            />

            <FormField
              control={form.control}
              name="auto_mark_no_show"
              render={({ field }) => (
                <FormItem className="flex flex-row items-center justify-between rounded-lg border p-3">
                  <div className="space-y-0.5">
                    <FormLabel>Auto-marcar No Asistió</FormLabel>
                    <FormDescription>
                      Marcar automáticamente turnos como "No Asistió" a cierta hora
                    </FormDescription>
                  </div>
                  <FormControl>
                    <Switch
                      checked={field.value}
                      onCheckedChange={field.onChange}
                    />
                  </FormControl>
                </FormItem>
              )}
            />

            {form.watch('auto_mark_no_show') && (
              <FormField
                control={form.control}
                name="auto_mark_no_show_time"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>Hora de Auto-marcado</FormLabel>
                    <FormControl>
                      <TimePicker
                        value={field.value || "00:00"}
                        onChange={field.onChange}
                      />
                    </FormControl>
                    <FormDescription>
                      Hora del día para ejecutar el auto-marcado (formato 24h: 00:00 = medianoche)
                    </FormDescription>
                    <FormMessage />
                  </FormItem>
                )}
              />
            )}
          </CardContent>
        </Card>

        {/* Recordatorios por correo (MVP manual) */}
        <Card>
          <CardHeader>
            <CardTitle>Envío manual por correo</CardTitle>
            <CardDescription>
              Habilita el envío manual de "Información del turno" a pacientes.
              No activa ningún envío automático: los recordatorios automáticos
              se configuran aparte, en su propia tarjeta más abajo.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <FormField
              control={form.control}
              name="email_reminders_enabled"
              render={({ field }) => (
                <FormItem className="flex flex-row items-center justify-between rounded-lg border p-3">
                  <div className="space-y-0.5">
                    <FormLabel>Envío manual de información de turnos</FormLabel>
                    <FormDescription>
                      Cuando está activo, el personal puede usar el botón
                      "Enviar información del turno" desde el detalle del turno.
                      Los cambios se guardan automáticamente.
                    </FormDescription>
                  </div>
                  <FormControl>
                    <Switch
                      checked={field.value}
                      disabled={isSaving}
                      onCheckedChange={async (checked) => {
                        // Optimistic UI
                        field.onChange(checked);
                        setIsSaving(true);
                        try {
                          const { error } = await supabase
                            .from('clinic_settings')
                            .upsert(
                              {
                                clinic_id: clinic.id,
                                email_reminders_enabled: checked,
                                updated_at: new Date().toISOString(),
                              },
                              { onConflict: 'clinic_id' }
                            );
                          if (error) throw error;
                          toast.success(
                            checked
                              ? 'Envío manual por correo activado'
                              : 'Envío manual por correo desactivado'
                          );
                          onSuccess();
                        } catch (err: any) {
                          console.error('Error toggling email reminders:', err);
                          // Revertir UI si falla
                          field.onChange(!checked);
                          toast.error(err.message || 'No se pudo actualizar el ajuste');
                        } finally {
                          setIsSaving(false);
                        }
                      }}
                    />
                  </FormControl>
                </FormItem>
              )}
            />

            <Separator />

            <FormField
              control={form.control}
              name="email_subject_override"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>Asunto personalizado (opcional)</FormLabel>
                  <FormControl>
                    <Input placeholder="Información de tu próximo turno" {...field} />
                  </FormControl>
                  <FormDescription>
                    Si se deja vacío, se usa el asunto por defecto.
                  </FormDescription>
                  <FormMessage />
                </FormItem>
              )}
            />

            <FormField
              control={form.control}
              name="email_custom_message"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>Mensaje personalizado (opcional)</FormLabel>
                  <FormControl>
                    <Textarea
                      rows={3}
                      placeholder="Ej: Recuerda traer tu orden médica actualizada."
                      {...field}
                    />
                  </FormControl>
                  <FormDescription>
                    Párrafo corto que aparece antes de los datos del turno.
                    La estructura visual del email la controla AgendixPro.
                  </FormDescription>
                  <FormMessage />
                </FormItem>
              )}
            />
          </CardContent>

        </Card>

        <div className="flex justify-end">
          <Button type="submit" disabled={isSaving}>
            {isSaving && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
            Guardar Configuración
          </Button>
        </div>
      </form>
    </Form>
  );
}
