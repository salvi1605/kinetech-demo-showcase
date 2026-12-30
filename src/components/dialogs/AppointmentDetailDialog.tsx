import { useState, useEffect } from 'react';
import { NoShowChargeButton } from '@/components/shared/NoShowChargeButton';
import { canEditCharge } from '@/lib/noShowCharge';
import { format, parseISO, startOfWeek } from 'date-fns';
import { parseLocalDate, formatForClipboard, copyToClipboard, isPastDay } from '@/utils/dateUtils';
import { es } from 'date-fns/locale';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import * as z from 'zod';
import type { TreatmentType } from '@/types/appointments';
import { treatmentLabel, formatPatientFullName } from '@/utils/formatters';
import { usePractitionerTreatments } from '@/hooks/useTreatments';
import { DynamicTreatmentSelect } from '@/components/shared/DynamicTreatmentSelect';
import { 
  Calendar, 
  Clock, 
  User, 
  NotebookPen, 
  Copy, 
  Trash2, 
  CalendarClock,
  CheckCircle2,
  XCircle,
  AlertCircle,
  History,
  Pencil,
  Check,
  X,
  Mail,
  Send
} from 'lucide-react';
import { FreeAppointmentDialog } from './FreeAppointmentDialog';
import { RoleGuard } from '@/components/shared/RoleGuard';
import { ReminderActions } from '@/components/shared/ReminderActions';
import { MessageCircle } from 'lucide-react';
import { getPatientFirstName } from '@/utils/whatsapp';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from '@/components/ui/dialog';
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger } from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Separator } from '@/components/ui/separator';
import { TreatmentMultiSelect } from '@/components/shared/TreatmentMultiSelect';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import { Form, FormControl, FormField, FormItem, FormLabel, FormMessage } from '@/components/ui/form';
import { useToast } from '@/hooks/use-toast';
import { useApp } from '@/contexts/AppContext';
import { usePatientAppointments, formatAppointmentDisplay } from '@/hooks/usePatientAppointments';
import type { Appointment } from '@/contexts/AppContext';
import { displaySubSlot } from '@/utils/slotUtils';
import { ClinicalHistoryDialog } from '@/components/patients/ClinicalHistoryDialog';
import { canViewClinicalHistory } from '@/lib/clinicalHistoryAccess';
import { RescheduleSlotPicker } from '@/components/shared/RescheduleSlotPicker';
import { SendAppointmentInfoDialog } from '@/components/dialogs/SendAppointmentInfoDialog';
import { SendUpcomingAppointmentsDialog } from '@/components/dialogs/SendUpcomingAppointmentsDialog';

import { checkPractitionerAvailability } from '@/utils/appointments/checkPractitionerAvailability';
import { updateAppointment as updateAppointmentInDb, deleteAppointment as deleteAppointmentInDb, updateAppointmentRpc } from '@/lib/appointmentService';
import type { RpcUpdateResult } from '@/lib/appointmentService';
import { supabase } from '@/integrations/supabase/client';
import { useClinicSettings, generateTimeSlots as generateTimeSlotsFromSettings, formatTimeShort } from '@/hooks/useClinicSettings';
const editAppointmentSchema = z.object({
  date: z.string().min(1, 'La fecha es requerida'),
  startTime: z.string().min(1, 'La hora de inicio es requerida'),
  practitionerId: z.string().min(1, 'Selecciona un kinesiólogo'),
  status: z.enum(['scheduled', 'completed', 'no_show', 'cancelled']),
  treatmentType: z.string().min(1, 'Selecciona un tipo de tratamiento'),
  notes: z.string().optional(),
});

type EditAppointmentForm = z.infer<typeof editAppointmentSchema>;

interface AppointmentDetailDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  appointmentId: string | null;
  onAppointmentChange?: (appointmentId: string) => void;
}

export const AppointmentDetailDialog = ({ open, onOpenChange, appointmentId, onAppointmentChange }: AppointmentDetailDialogProps) => {
  const { state, dispatch } = useApp();
  const { toast } = useToast();
  const [isEditing, setIsEditing] = useState(false);
  const [chargedLocal, setChargedLocal] = useState<boolean | null>(null);
  const [showFreeDialog, setShowFreeDialog] = useState(false);
  const [showHistoryDialog, setShowHistoryDialog] = useState(false);
  const [selectedSubSlot, setSelectedSubSlot] = useState<number | undefined>(undefined);
  const [isEditingTreatment, setIsEditingTreatment] = useState(false);
  const [tempTreatment, setTempTreatment] = useState('');
  const [isSavingTreatment, setIsSavingTreatment] = useState(false);
  const [currentPractitionerId, setCurrentPractitionerId] = useState<string | undefined>();
  const [sendEmailOpen, setSendEmailOpen] = useState(false);
  const [sendReminderOpen, setSendReminderOpen] = useState(false);
  const [sendUpcomingOpen, setSendUpcomingOpen] = useState(false);
  const { settings: clinicSettings } = useClinicSettings();

  // Resolve current practitioner ID for health_pro permission check
  useEffect(() => {
    if (state.userRole !== 'health_pro') {
      setCurrentPractitionerId(undefined);
      return;
    }
    supabase.rpc('current_practitioner_id').then(({ data, error }) => {
      if (!error && data) setCurrentPractitionerId(data);
    });
  }, [state.userRole]);

  // Get appointment from store by ID
  const appointment = appointmentId ? state.appointmentsById[appointmentId] : null;
  
  // Hook para obtener citas del paciente
  const { futuras, pasadas } = usePatientAppointments(appointment?.patientId || '');

  const form = useForm<EditAppointmentForm>({
    resolver: zodResolver(editAppointmentSchema),
    defaultValues: {
      date: '',
      startTime: '',
      practitionerId: '',
      status: 'scheduled',
      treatmentType: 'fkt',
      notes: '',
    }
  });

  const editPractitionerId = form.watch('practitionerId');
  const { filteredTreatments, hasAssignments } = usePractitionerTreatments(editPractitionerId);

  // Generar slots de tiempo desde configuración de clínica
  const timeSlots = clinicSettings
    ? generateTimeSlotsFromSettings(
        formatTimeShort(clinicSettings.workday_start),
        formatTimeShort(clinicSettings.workday_end),
        clinicSettings.min_slot_minutes
      )
    : [];

  // Actualizar formulario cuando cambia la cita
  useEffect(() => {
    if (appointment && open) {
      const dateStr = appointment.date.length === 10
        ? appointment.date
        : format(parseISO(appointment.date), 'yyyy-MM-dd');
      form.setValue('date', dateStr);
      form.setValue('startTime', appointment.startTime);
      form.setValue('practitionerId', appointment.practitionerId);
      form.setValue('status', appointment.status);
      form.setValue('treatmentType', treatmentLabel[appointment.treatmentType || 'fkt'] || appointment.treatmentType || 'FKT');
      form.setValue('notes', appointment.notes || '');
      setIsEditing(false);
      setSelectedSubSlot(undefined);
      setChargedLocal(null);
    }
  }, [appointment, open, form]);

  if (!appointment) return null;

  const patient = state.patients.find(p => p.id === appointment.patientId);
  const practitioner = state.practitioners.find(p => p.id === appointment.practitionerId);
  const appointmentDate = appointment.date.length === 10 ? parseLocalDate(appointment.date) : parseISO(appointment.date);
  
  // Check if appointment is in past day
  const appointmentDateISO = appointment.date.length === 10 ? appointment.date : format(parseISO(appointment.date), 'yyyy-MM-dd');
  const isPast = isPastDay(appointmentDateISO);
  const appointmentDateTime = (() => {
    const d = parseLocalDate(appointmentDateISO);
    const [hh, mm] = (appointment.startTime || '00:00').split(':').map(Number);
    d.setHours(hh || 0, mm || 0, 0, 0);
    return d;
  })();
  const msUntilAppointment = appointmentDateTime.getTime() - Date.now();
  const isWithin24h = msUntilAppointment > 0 && msUntilAppointment <= 24 * 60 * 60 * 1000;
  const upcomingEmailItems = futuras
    .filter((apt) => apt.status === 'scheduled')
    .map((apt) => {
      const d = apt.date.length === 10 ? parseLocalDate(apt.date) : parseISO(apt.date);
      return {
        id: apt.id,
        date: format(d, "EEEE d 'de' MMMM", { locale: es }),
        time: (apt.startTime || '').slice(0, 5),
        practitionerName: state.practitioners.find((p) => p.id === apt.practitionerId)?.name,
        treatmentName: apt.treatmentType
          ? (treatmentLabel[apt.treatmentType as keyof typeof treatmentLabel] || apt.treatmentType)
          : undefined,
      };
    });
  const upcomingWaItems = futuras
    .filter((apt) => apt.status === 'scheduled')
    .map((apt) => ({
      date: apt.date.length === 10 ? apt.date : format(parseISO(apt.date), 'yyyy-MM-dd'),
      startTime: apt.startTime,
      practitionerName: state.practitioners.find((p) => p.id === apt.practitionerId)?.name,
      treatmentName: apt.treatmentType
        ? (treatmentLabel[apt.treatmentType as keyof typeof treatmentLabel] || apt.treatmentType)
        : undefined,
    }));
  const canEdit = state.userRole === 'admin_clinic' || state.userRole === 'tenant_owner' || !isPast;

  const durationMinutes =
    appointment.durationMinutes && appointment.durationMinutes > 0
      ? appointment.durationMinutes
      : 30;
  const durationLabel = `${durationMinutes} min`;

  // Obtener hora de fin
  const getEndTime = (start: string, duration: number) => {
    const [hours, minutes] = start.split(':').map(Number);
    const totalMinutes = hours * 60 + minutes + duration;
    const endHours = Math.floor(totalMinutes / 60) % 24;
    const endMinutes = totalMinutes % 60;
    return `${endHours.toString().padStart(2, '0')}:${endMinutes.toString().padStart(2, '0')}`;
  };

  const endTime = getEndTime(appointment.startTime, durationMinutes);

  // Obtener estado y color
  const getStatusInfo = (status: string) => {
    switch (status) {
      case 'scheduled':
        return { 
          label: 'Reservado', 
          icon: CheckCircle2, 
          color: 'text-green-600',
          bgColor: 'bg-green-50',
          borderColor: 'border-green-200'
        };
      case 'cancelled':
        return { 
          label: 'Cancelado', 
          icon: XCircle, 
          color: 'text-gray-600',
          bgColor: 'bg-gray-50',
          borderColor: 'border-gray-200'
        };
      case 'completed':
        return { 
          label: 'Asistió', 
          icon: CheckCircle2, 
          color: 'text-green-600',
          bgColor: 'bg-green-50',
          borderColor: 'border-green-200'
        };
      case 'no_show':
        return { 
          label: 'No Asistió', 
          icon: XCircle, 
          color: 'text-red-600',
          bgColor: 'bg-red-50',
          borderColor: 'border-red-200'
        };
      default:
        return { 
          label: 'Desconocido', 
          icon: AlertCircle, 
          color: 'text-gray-600',
          bgColor: 'bg-gray-50',
          borderColor: 'border-gray-200'
        };
    }
  };

  const chargeBlock = appointment.status === 'no_show' && appointment.patientId && state.currentClinicId && (
                <div className="flex items-center justify-between gap-3 rounded-md border p-3">
                  <div>
                    <p className="text-sm font-medium">Cargo de la inasistencia</p>
                    <p className="text-xs text-muted-foreground">
                      {(chargedLocal ?? appointment.isCharged) ? 'Con cargo' : 'Sin cargo'}
                      {canEditCharge(state.userRole) ? ' · Pasa el cursor sobre «$» para ver la sugerencia' : ' · Solo recepción, administración o dueño pueden cambiarlo'}
                    </p>
                  </div>
                  <NoShowChargeButton
                    appointmentId={appointment.id}
                    clinicId={state.currentClinicId}
                    patientId={appointment.patientId}
                    treatmentTypeId={appointment.treatmentTypeId}
                    date={appointment.date}
                    isCharged={!!(chargedLocal ?? appointment.isCharged)}
                    canEdit={canEditCharge(state.userRole)}
                    onChanged={(v) => { (appointment as { isCharged?: boolean }).isCharged = v; setChargedLocal(v); }}
                  />
                </div>
              );
  const statusInfo = getStatusInfo(appointment.status);
  const StatusIcon = statusInfo.icon;

  // Copiar resumen al portapapeles
  const handleCopyToClipboard = async () => {
    // Normalizar HH:mm:ss → HH:mm para evitar confusiones de lectura.
    const startHHmm = (appointment.startTime || '').slice(0, 5);
    const summary = `
RESUMEN DE TURNO

Paciente: ${patient ? formatPatientFullName(patient) : 'Sin paciente'}
Kinesiólogo: ${practitioner?.name || 'Sin asignar'}
Fecha: ${format(appointmentDate, 'EEEE d \'de\' MMMM \'de\' yyyy', { locale: es })}
Horario: ${startHHmm}
Estado: ${statusInfo.label}
${appointment.notes ? `Notas: ${appointment.notes}` : ''}

Generado desde Sistema de Gestión de Turnos
${format(new Date(), 'dd/MM/yyyy HH:mm')}
    `.trim();

    try {
      await navigator.clipboard.writeText(summary);
      toast({
        title: "Copiado al portapapeles",
        description: "El resumen del turno ha sido copiado",
      });
    } catch (error) {
      toast({
        title: "Error al copiar",
        description: "No se pudo copiar el resumen al portapapeles",
        variant: "destructive",
      });
    }
  };

  // Eliminar cita - CONECTADO A BD
  const onDeleteAppointment = async (appt: Appointment) => {
    try {
      await deleteAppointmentInDb(appt.id);
      
      // Actualizar estado local inmediatamente para reflejar la eliminación
      dispatch({ type: 'DELETE_APPOINTMENT', payload: appt.id });
      
      toast({
        title: "Turno eliminado",
        description: `El turno de ${patient ? formatPatientFullName(patient) : 'Sin paciente'} ha sido eliminado`,
      });
      
      onOpenChange(false);
      window.dispatchEvent(new Event('appointmentUpdated'));
    } catch (error) {
      console.error('Error deleting appointment:', error);
      toast({
        title: "Error",
        description: "No se pudo eliminar el turno",
        variant: "destructive",
      });
    }
  };

  // Enviar formulario - CONECTADO A BD
  const onSubmit = async (data: EditAppointmentForm) => {
    if (!appointment) return;
    
    // Check permissions for past day appointments
    if (state.userRole !== 'admin_clinic' && state.userRole !== 'tenant_owner' && isPast) {
      toast({
        title: "Acceso denegado",
        description: "No puedes realizar cambios en días anteriores",
        variant: "destructive",
      });
      return; // Impedir persistencia
    }
    
    // Al cambiar fecha, hora o profesional, la hora debe caer dentro del horario vigente
    // del profesional en esa fecha (versión fechada o plantilla base, más horarios especiales).
    const movesAppointment =
      data.date !== appointmentDateISO ||
      data.startTime.substring(0, 5) !== (appointment.startTime || '').substring(0, 5) ||
      data.practitionerId !== appointment.practitionerId;
    if (movesAppointment && state.currentClinicId) {
      const availability = await checkPractitionerAvailability({
        practitionerId: data.practitionerId,
        date: data.date,
        startTime: data.startTime,
        clinicId: state.currentClinicId,
      });
      if (!availability.available) {
        const practitionerName = state.practitioners.find(p => p.id === data.practitionerId)?.name || 'El profesional';
        toast({
          title: "Fuera de horario",
          description: `${practitionerName}: ${availability.message}`,
          variant: "destructive",
        });
        return;
      }
    }

    // Usar RPC atómico: validación + update en 1 round-trip
    try {
      const result: RpcUpdateResult = await updateAppointmentRpc(appointment.id, {
        date: data.date,
        startTime: data.startTime,
        practitionerId: data.practitionerId,
        status: data.status,
        treatmentTypeKey: data.treatmentType,
        notes: data.notes || '',
        subSlot: selectedSubSlot,
      });

      if (!result.success) {
        const practitionerName = state.practitioners.find(p => p.id === data.practitionerId)?.name || 'El profesional';
        
        const errorMessages: Record<string, { title: string; description: string }> = {
          BLOCKED: { title: "Profesional no disponible", description: `${practitionerName}: ${result.error_message}` },
          OUT_OF_HOURS: { title: "Fuera de horario", description: `${practitionerName}: ${result.error_message}` },
          EXCLUSIVE_CONFLICT: { title: "Conflicto de disponibilidad", description: result.error_message || 'Conflicto de tratamiento exclusivo' },
          SLOT_FULL: { title: "Bloque completo", description: result.error_message || 'No hay sub-slots disponibles' },
          NOT_FOUND: { title: "Error", description: "Turno no encontrado" },
          TREATMENT_NOT_ALLOWED: { title: "Tratamiento no permitido", description: result.error_message || "El profesional no tiene asignado este tratamiento." },
        };

        const err = errorMessages[result.error_code || ''] || { title: "Error", description: result.error_message || "No se pudo actualizar el turno" };
        toast({ ...err, variant: "destructive" });
        return;
      }

      // Detectar si hubo reprogramación (cambio de fecha, hora o profesional)
      const isReschedule = data.date !== appointment.date || data.startTime !== appointment.startTime || data.practitionerId !== appointment.practitionerId;

      if (isReschedule) {
        const newDate = parseLocalDate(data.date);
        const formattedDate = format(newDate, "EEEE d 'de' MMMM", { locale: es });
        const capitalizedDate = formattedDate.charAt(0).toUpperCase() + formattedDate.slice(1);

        toast({
          title: "Turno reprogramado",
          description: `Reprogramado al ${capitalizedDate} a las ${data.startTime}`,
        });

        // Navegar el calendario a la semana de la nueva fecha
        const weekStart = startOfWeek(newDate, { weekStartsOn: 1 });
        const weekStartISO = format(weekStart, 'yyyy-MM-dd');
        dispatch({ type: 'SET_CALENDAR_WEEK', payload: weekStartISO });

        // Cerrar diálogo para que el usuario vea el calendario actualizado
        onOpenChange(false);

        // Disparar evento con la hora destino para scroll automático
        window.dispatchEvent(new CustomEvent('scrollToHour', { detail: data.startTime }));
      } else {
        const updatedPractitioner = state.practitioners.find(p => p.id === data.practitionerId);
        const statusLabel = getStatusInfo(data.status).label;

        toast({
          title: "Turno actualizado",
          description: `Turno de ${patient ? formatPatientFullName(patient) : 'Sin paciente'} con ${updatedPractitioner?.name} actualizado a ${statusLabel}`,
        });

        setIsEditing(false);
      }

      window.dispatchEvent(new Event('appointmentUpdated'));
    } catch (error: any) {
      console.error('Error updating appointment:', error);
      toast({
        title: "Error",
        description: "No se pudo actualizar el turno",
        variant: "destructive",
      });
    }
  };

  // Copiar todas las citas del paciente - consulta directa a BD
  const handleCopyAllPatientAppointments = async () => {
    if (!appointment || !state.currentClinicId) return;
    
    const today = format(new Date(), 'yyyy-MM-dd');
    
    const { data, error } = await supabase
      .from('appointments')
      .select('date, start_time, practitioner_id, treatment_type_id, treatment_types(name)')
      .eq('clinic_id', state.currentClinicId)
      .eq('patient_id', appointment.patientId)
      .eq('status', 'scheduled')
      .gte('date', today)
      .order('date')
      .order('start_time');
    
    if (error || !data || data.length === 0) {
      toast({
        title: "Sin turnos",
        description: "No se encontraron turnos futuros para este paciente",
      });
      return;
    }
    
    const { formatCopyLine } = await import('@/utils/copyFormat');
    
    const items = data.map(apt => {
      const doctor = state.practitioners.find(p => p.id === apt.practitioner_id);
      const treatmentName = (apt.treatment_types as any)?.name || undefined;
      return formatCopyLine(apt.date, apt.start_time, doctor ? { name: doctor.name } : null, treatmentName);
    });
    
    await copyToClipboard(items.join('\n'));
    
    const n = items.length;
    toast({
      title: "Horarios copiados",
      description: n === 1 ? 'Horario copiado al portapapeles' : `${n} horarios copiados al portapapeles`,
    });
  };

  // Permisos para enviar correo de información del turno
  const effectiveIsSuperAdmin = state.userRole === 'super_admin' && !state.isImpersonatingRole;
  const canSendEmail =
    effectiveIsSuperAdmin ||
    state.userRole === 'admin_clinic' ||
    state.userRole === 'tenant_owner' ||
    state.userRole === 'receptionist';
  const emailRemindersEnabled = clinicSettings?.email_reminders_enabled ?? false;
  // Requisitos del paciente para cualquier envío por email
  const patientHasEmail = !!patient?.email?.trim();
  const patientEmailConsent = !!patient?.seguro?.contactAuth?.email;
  const emailBlockedReason = !patientEmailConsent
    ? 'El paciente no autorizó recibir emails. Habilítalo desde su ficha.'
    : !patientHasEmail
      ? 'El paciente no tiene email registrado. Cárgalo desde su ficha.'
      : null;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[600px] max-h-[90vh] overflow-y-auto">

        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Calendar className="h-5 w-5 text-primary" />
            {isEditing ? 'Editar Turno' : 'Detalle del Turno'}
          </DialogTitle>
        </DialogHeader>

        {/* Vista de solo lectura */}
        {!isEditing && (
          <div className="space-y-6">
            {/* Estado del turno */}
            <div className={`p-4 rounded-lg border ${statusInfo.bgColor} ${statusInfo.borderColor}`}>
              <div className="flex items-center gap-2">
                <StatusIcon className={`h-5 w-5 ${statusInfo.color}`} />
                <span className={`font-medium ${statusInfo.color}`}>
                  {statusInfo.label}
                </span>
              </div>
            </div>
            {chargeBlock}

            {/* Información del paciente */}
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <Label className="flex items-center gap-2 text-base font-medium">
                  <User className="h-4 w-4" />
                  Paciente
                </Label>
                {patient && canViewClinicalHistory(state.userRole) && (
                  <Button 
                    size="sm" 
                    onClick={() => setShowHistoryDialog(true)}
                    className="flex items-center gap-1"
                  >
                    <History className="h-4 w-4" />
                    Historial del Paciente
                  </Button>
                )}
              </div>
              <div className="bg-muted/30 p-4 rounded-lg">
                <p className="font-medium">{patient ? formatPatientFullName(patient) : 'Sin paciente asignado'}</p>
                {patient && (
                  <div className="text-sm text-muted-foreground space-y-1 mt-2">
                    <p>📧 {patient.email}</p>
                    <p>📱 {patient.phone}</p>
                  </div>
                )}
              </div>
            </div>

            {/* Información del kinesiólogo */}
            <div className="space-y-3">
              <Label className="flex items-center gap-2 text-base font-medium">
                <User className="h-4 w-4" />
                Kinesiólogo
              </Label>
              <div className="bg-muted/30 p-4 rounded-lg">
                <div className="flex items-center gap-2">
                  <div className="w-3 h-3 rounded-full bg-primary" />
                  <p className="font-medium">{practitioner?.name}</p>
                </div>
                {practitioner && (
                  <p className="text-sm text-muted-foreground mt-1">{practitioner.specialty}</p>
                )}
              </div>
            </div>

            {/* Fecha y Hora */}
            <div className="space-y-3">
              <Label className="flex items-center gap-2 text-base font-medium">
                <Clock className="h-4 w-4" />
                Fecha y Horario
              </Label>
              <div className="bg-muted/30 p-4 rounded-lg">
                <p className="font-medium">
                  {format(appointmentDate, 'EEEE d \'de\' MMMM \'de\' yyyy', { locale: es })}
                  {isWithin24h && <Badge variant="secondary" className="ml-2">Dentro de 24 h</Badge>}
                </p>
                <p className="text-sm text-muted-foreground mt-1">
                  {appointment.startTime} - {endTime} ({durationLabel})
                </p>
              </div>
            </div>

            {/* Tipo de Tratamiento */}
            {(() => {
              const todayStr = format(new Date(), 'yyyy-MM-dd');
              const isToday = appointmentDateISO === todayStr;
              const isOwnAppointment = !!currentPractitionerId && appointment.practitionerId === currentPractitionerId;
              const canChangeTreatment =
                ['admin_clinic', 'tenant_owner', 'super_admin', 'receptionist'].includes(state.userRole) ||
                (state.userRole === 'health_pro' && isToday && isOwnAppointment);

              const handleSaveTreatment = async () => {
                if (!tempTreatment || tempTreatment === (appointment.treatmentType ? treatmentLabel[appointment.treatmentType] : '')) {
                  setIsEditingTreatment(false);
                  return;
                }
                setIsSavingTreatment(true);
                try {
                  const result = await updateAppointmentRpc(appointment.id, {
                    treatmentTypeKey: tempTreatment,
                  });
                  if (!result.success) {
                    toast({
                      title: (result.error_code as string) === 'TREATMENT_NOT_ALLOWED' ? 'Tratamiento no permitido' : 'Error',
                      description: result.error_message || 'No se pudo actualizar el tratamiento',
                      variant: 'destructive',
                    });
                    return;
                  }
                  // Actualización optimista del estado local
                  const reverseLabelMap = Object.entries(treatmentLabel).reduce<Record<string, string>>((acc, [k, v]) => { acc[v] = k; return acc; }, {});
                  const internalKey = reverseLabelMap[tempTreatment] || tempTreatment;
                  dispatch({
                    type: 'UPDATE_APPOINTMENT',
                    payload: {
                      id: appointment.id,
                      updates: { treatmentType: internalKey as TreatmentType },
                    },
                  });
                  window.dispatchEvent(new Event('appointmentUpdated'));
                  toast({ title: 'Tratamiento actualizado', description: `Cambiado a ${tempTreatment}` });
                  setIsEditingTreatment(false);
                } catch (error) {
                  console.error('Error updating treatment:', error);
                  toast({ title: 'Error', description: 'No se pudo actualizar el tratamiento', variant: 'destructive' });
                } finally {
                  setIsSavingTreatment(false);
                }
              };

              return (
                <div className="space-y-3">
                  <Label className="flex items-center gap-2 text-base font-medium">
                    <NotebookPen className="h-4 w-4" />
                    Tratamiento
                    {canChangeTreatment && !isEditingTreatment && (
                      <Button
                        variant="ghost"
                        size="icon"
                        className="h-6 w-6 ml-1"
                        onClick={() => {
                          setTempTreatment(appointment.treatmentType ? treatmentLabel[appointment.treatmentType] : '');
                          setIsEditingTreatment(true);
                        }}
                      >
                        <Pencil className="h-3.5 w-3.5" />
                      </Button>
                    )}
                  </Label>
                  <div className="bg-muted/30 p-4 rounded-lg">
                    {isEditingTreatment ? (
                      <div className="flex items-center gap-2">
                        <DynamicTreatmentSelect
                          value={tempTreatment}
                          onValueChange={setTempTreatment}
                          practitionerId={appointment.practitionerId}
                          className="flex-1"
                        />
                        <Button
                          variant="ghost"
                          size="icon"
                          className="h-8 w-8 text-green-600 hover:text-green-700"
                          disabled={isSavingTreatment}
                          onClick={handleSaveTreatment}
                        >
                          <Check className="h-4 w-4" />
                        </Button>
                        <Button
                          variant="ghost"
                          size="icon"
                          className="h-8 w-8 text-destructive hover:text-destructive/80"
                          disabled={isSavingTreatment}
                          onClick={() => setIsEditingTreatment(false)}
                        >
                          <X className="h-4 w-4" />
                        </Button>
                      </div>
                    ) : (
                      <p className="font-medium">
                        {appointment.treatmentType ? treatmentLabel[appointment.treatmentType] : 'Sin especificar'}
                      </p>
                    )}
                  </div>
                </div>
              );
            })()}

            {/* Citas del Paciente */}
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <Label className="flex items-center gap-2 text-base font-medium">
                  <Calendar className="h-4 w-4" />
                  Turnos del Paciente
                </Label>
                <div className="flex items-center gap-2 flex-wrap">
                <Button 
                  size="sm" 
                  onClick={handleCopyAllPatientAppointments}
                  className="flex items-center gap-1"
                >
                  <Copy className="h-4 w-4" />
                  Copiar Horarios
                </Button>
                </div>
              </div>
              <div className="bg-muted/30 p-4 rounded-lg max-h-96 overflow-auto">
                {/* Citas Futuras */}
                {futuras.length > 0 && (
                  <div className="mb-4">
                    <h4 className="font-medium text-sm text-muted-foreground mb-2 uppercase tracking-wider">
                      Próximos turnos ({futuras.length})
                    </h4>
                    <div className="space-y-2 divide-y">
                      {futuras.map((apt) => {
                        const display = formatAppointmentDisplay(apt, state.practitioners);
                        const isCurrentAppointment = apt.id === appointment.id;
                        const slotNumber = displaySubSlot(Number((apt as any).subSlot));
                        
                        return (
                          <div 
                            key={apt.id} 
                            className={`py-2 cursor-pointer hover:bg-muted/50 rounded px-2 transition-colors ${
                              isCurrentAppointment ? 'ring-2 ring-primary ring-offset-2 bg-primary/5' : ''
                            }`}
                            onClick={() => onAppointmentChange?.(apt.id)}
                          >
                             <div className="flex items-center justify-between gap-2">
                               <p className="text-sm">
                                {display.dayName} {display.dateStr} • {display.timeRange} • Slot {slotNumber} • {display.practitionerName}
                                {apt.treatmentType && (
                                  <span className="text-xs text-muted-foreground ml-2">
                                    • {treatmentLabel[apt.treatmentType]}
                                  </span>
                                )}
                              </p>
                              <div className="flex items-center gap-2">
                                <Badge variant="outline" className="text-xs">
                                  {display.statusLabel}
                                </Badge>
                                {isCurrentAppointment && (
                                  <Badge variant="default" className="text-xs">
                                    Actual
                                  </Badge>
                                )}
                              </div>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}

                {/* Citas Pasadas */}
                {pasadas.length > 0 && (
                  <div>
                    <h4 className="font-medium text-sm text-muted-foreground mb-2 uppercase tracking-wider">
                      Turnos anteriores ({pasadas.length})
                    </h4>
                    <div className="space-y-2 divide-y">
                      {pasadas.map((apt) => {
                        const display = formatAppointmentDisplay(apt, state.practitioners);
                        const isCurrentAppointment = apt.id === appointment.id;
                        const slotNumber = displaySubSlot(Number((apt as any).subSlot));
                        
                        return (
                          <div 
                            key={apt.id} 
                            className={`py-2 cursor-pointer hover:bg-muted/50 rounded px-2 transition-colors opacity-75 ${
                              isCurrentAppointment ? 'ring-2 ring-primary ring-offset-2 bg-primary/5' : ''
                            }`}
                            onClick={() => onAppointmentChange?.(apt.id)}
                          >
                            <div className="flex items-center justify-between gap-2">
                              <p className="text-sm">
                                {display.dayName} {display.dateStr} • {display.timeRange} • Slot {slotNumber} • {display.practitionerName}
                                {apt.treatmentType && (
                                  <span className="text-xs text-muted-foreground ml-2">
                                    • {treatmentLabel[apt.treatmentType]}
                                  </span>
                                )}
                              </p>
                              <div className="flex items-center gap-2">
                                <Badge variant="outline" className="text-xs">
                                  {display.statusLabel}
                                </Badge>
                                {isCurrentAppointment && (
                                  <Badge variant="default" className="text-xs">
                                    Actual
                                  </Badge>
                                )}
                              </div>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}

                {/* Sin citas */}
                {futuras.length === 0 && pasadas.length === 0 && (
                  <p className="text-sm text-muted-foreground text-center py-4">
                    No hay otros turnos para este paciente
                  </p>
                )}
              </div>
            </div>

            {/* Notas */}
            {appointment.notes && (
              <div className="space-y-3">
                <Label className="flex items-center gap-2 text-base font-medium">
                  <NotebookPen className="h-4 w-4" />
                  Notas
                </Label>
                <div className="bg-muted/30 p-4 rounded-lg">
                  <p className="whitespace-pre-wrap">{appointment.notes}</p>
                </div>
              </div>
            )}

            {/* Recordatorios manuales: canal (WhatsApp / Email / Ambos) + acción */}
            {canSendEmail && (
              <RoleGuard allowedRoles={['admin_clinic', 'receptionist', 'tenant_owner']}>
                <div className="space-y-3 pt-2">
                  <Label className="flex items-center gap-2 text-base font-medium">
                    <MessageCircle className="h-4 w-4" />
                    Recordatorios
                  </Label>
                  <div className="bg-muted/30 p-4 rounded-lg">
                    <ReminderActions
                      patientFirstName={patient ? getPatientFirstName(patient) : undefined}
                      patientPhone={patient?.phone}
                      whatsappConsent={!!patient?.seguro?.contactAuth?.whatsapp}
                      emailBlockedReason={
                        !emailRemindersEnabled
                          ? 'El envío de emails está desactivado en la configuración de la clínica.'
                          : emailBlockedReason
                      }
                      appointment={{
                        date: appointmentDateISO,
                        startTime: appointment.startTime,
                        endTime,
                        practitionerName: practitioner?.name,
                        treatmentName: appointment.treatmentType
                          ? (treatmentLabel[appointment.treatmentType as keyof typeof treatmentLabel] || appointment.treatmentType)
                          : undefined,
                      }}
                      appointmentBlockedReason={
                        appointment.status === 'cancelled'
                          ? 'El turno está cancelado.'
                          : isPast
                            ? 'El turno ya pasó.'
                            : null
                      }
                      upcoming={upcomingWaItems}
                      onEmail={(a) =>
                        a === 'reminder'
                          ? setSendReminderOpen(true)
                          : a === 'info'
                            ? setSendEmailOpen(true)
                            : setSendUpcomingOpen(true)
                      }
                    />
                  </div>
                </div>
              </RoleGuard>
            )}



            {/* Acciones */}
            <div className="flex flex-wrap gap-2 pt-4">
              {canEdit && (
                <Button
                  variant="outline"
                  onClick={() => setIsEditing(true)}
                  className="flex items-center gap-2"
                >
                  <CalendarClock className="h-4 w-4" />
                  Reprogramar
                </Button>
              )}
              
              <Button
                variant="outline"
                onClick={handleCopyToClipboard}
                className="flex items-center gap-2"
              >
                <Copy className="h-4 w-4" />
                Copiar resumen
              </Button>

              <RoleGuard allowedRoles={['admin_clinic', 'tenant_owner', 'receptionist']}>
                <Button
                  variant="outline"
                  onClick={() => setShowFreeDialog(true)}
                  className="flex items-center gap-2 text-red-600 border-red-200 hover:bg-red-600 hover:text-white"
                >
                  <Trash2 className="h-4 w-4" />
                  Liberar Turno
                </Button>
              </RoleGuard>
            </div>
          </div>
        )}

        {/* Vista de edición */}
        {isEditing && (
          <Form {...form}>
            <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-6">
              {/* Estado del turno */}
              <FormField
                control={form.control}
                name="status"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>Estado del turno</FormLabel>
                    <FormControl>
                      <Select value={field.value} onValueChange={field.onChange} disabled={!canEdit || state.userRole === 'health_pro'}>
                        <SelectTrigger>
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="scheduled">
                            <div className="flex items-center gap-2">
                              <CheckCircle2 className="h-4 w-4 text-green-600" />
                              Reservado
                            </div>
                          </SelectItem>
                          <SelectItem value="completed">
                            <div className="flex items-center gap-2">
                              <CheckCircle2 className="h-4 w-4 text-green-600" />
                              Asistió
                            </div>
                          </SelectItem>
                          <SelectItem value="no_show">
                            <div className="flex items-center gap-2">
                              <XCircle className="h-4 w-4 text-red-600" />
                              No Asistió
                            </div>
                          </SelectItem>
                        </SelectContent>
                      </Select>
                    </FormControl>
                    <FormMessage />
                    {state.userRole !== 'admin_clinic' && state.userRole !== 'tenant_owner' && isPast && (
                      <p className="text-sm text-red-600 mt-2">No se puede cambiar el estado de turnos de días anteriores</p>
                    )}
                  </FormItem>
                )}
              />

              {chargeBlock}

              {/* Fecha */}
              <FormField
                control={form.control}
                name="date"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>Fecha</FormLabel>
                    <FormControl>
                      <Input type="date" {...field} disabled={!canEdit} />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />

              {/* Kinesiólogo (moved before slot picker) */}
              <FormField
                control={form.control}
                name="practitionerId"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>Kinesiólogo</FormLabel>
                    <FormControl>
                      <Select value={field.value} onValueChange={field.onChange} disabled={!canEdit}>
                        <SelectTrigger>
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          {state.practitioners.map((practitioner) => (
                            <SelectItem key={practitioner.id} value={practitioner.id}>
                              <div className="flex items-center gap-2">
                                <div className="w-3 h-3 rounded-full bg-primary" />
                                {practitioner.name}
                              </div>
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />

              {/* Mini-grilla de disponibilidad */}
              {state.currentClinicId && form.watch('practitionerId') && form.watch('date') ? (
                <>
                  <RescheduleSlotPicker
                    clinicId={state.currentClinicId}
                    practitionerId={form.watch('practitionerId')}
                    date={form.watch('date')}
                    currentAppointmentId={appointment.id}
                    selectedTime={form.watch('startTime')}
                    selectedSubSlot={selectedSubSlot}
                    onSelectSlot={(time, subSlot) => {
                      form.setValue('startTime', time);
                      setSelectedSubSlot(subSlot);
                    }}
                  />
                </>
              ) : (
                /* Fallback: Select de hora cuando no hay picker */
                <div className="grid grid-cols-1 gap-4">
                  <FormField
                    control={form.control}
                    name="startTime"
                    render={({ field }) => (
                      <FormItem>
                        <FormLabel>Hora de inicio</FormLabel>
                         <FormControl>
                           <Select value={field.value} onValueChange={field.onChange} disabled={!canEdit}>
                             <SelectTrigger>
                               <SelectValue />
                             </SelectTrigger>
                             <SelectContent>
                               {timeSlots.map((time) => (
                                 <SelectItem key={time} value={time}>
                                   {time}
                                 </SelectItem>
                               ))}
                             </SelectContent>
                           </Select>
                         </FormControl>
                        <FormMessage />
                      </FormItem>
                    )}
                  />
                </div>
              )}


              {/* Tratamiento */}
              <FormField
                control={form.control}
                name="treatmentType"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>Tratamiento *</FormLabel>
                    <FormControl>
                      <DynamicTreatmentSelect
                        value={field.value}
                        onValueChange={field.onChange}
                        practitionerId={editPractitionerId || undefined}
                      />
                    </FormControl>
                    {hasAssignments && (
                      <p className="text-xs text-muted-foreground">Solo tratamientos asignados al profesional</p>
                    )}
                    <FormMessage />
                  </FormItem>
                )}
              />

              {/* Notas */}
              <FormField
                control={form.control}
                name="notes"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>Notas</FormLabel>
                    <FormControl>
                      <Textarea
                        placeholder="Observaciones, tratamientos especiales, etc..."
                        className="resize-none"
                        rows={3}
                        disabled={!canEdit}
                        {...field}
                      />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />

              <DialogFooter className="flex gap-2">
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setIsEditing(false)}
                >
                  Cancelar
                </Button>
                <Button type="submit">
                  Guardar cambios
                </Button>
              </DialogFooter>
            </form>
          </Form>
        )}

        {/* Footer para vista de solo lectura */}
        {!isEditing && (
          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => onOpenChange(false)}
            >
              Cerrar
            </Button>
          </DialogFooter>
        )}

        {/* Diálogo Liberar Cita */}
        {appointment && (
          <FreeAppointmentDialog
            open={showFreeDialog}
            onOpenChange={setShowFreeDialog}
            appointment={appointment}
          />
        )}

        {/* Diálogo Historial Clínico */}
        {patient && canViewClinicalHistory(state.userRole) && (
          <ClinicalHistoryDialog
            open={showHistoryDialog}
            onOpenChange={setShowHistoryDialog}
            patient={patient}
            scrollToDate={appointment?.date}
          />
        )}

        {/* Diálogo Envío manual de información del turno */}
        {appointment && (
          <SendAppointmentInfoDialog
            open={sendEmailOpen}
            onOpenChange={setSendEmailOpen}
            appointment={appointment}
            patient={patient}
            practitionerName={practitioner?.name}
          />
        )}
        {appointment && (
          <SendAppointmentInfoDialog
            open={sendReminderOpen}
            onOpenChange={setSendReminderOpen}
            appointment={appointment}
            patient={patient}
            practitionerName={practitioner?.name}
            templateName="appointment-reminder"
          />
        )}
        <SendUpcomingAppointmentsDialog
          open={sendUpcomingOpen}
          onOpenChange={setSendUpcomingOpen}
          patient={patient ?? null}
          appointments={upcomingEmailItems}
        />
      </DialogContent>
    </Dialog>
  );
};