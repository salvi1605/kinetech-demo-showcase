import { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { ArrowLeft, Edit, Phone, Mail, Calendar, CalendarPlus, FileText, Plus, Trash2, Eye, MoreHorizontal, User, CreditCard, FileCheck, Download, ChevronRight } from 'lucide-react';
import { format, subMonths, addMonths } from 'date-fns';
import { parseSmartDOB, formatDisplayDate, parseLocalDate } from '@/utils/dateUtils';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Avatar, AvatarFallback } from '@/components/ui/avatar';
import { Separator } from '@/components/ui/separator';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Checkbox } from '@/components/ui/checkbox';

import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from '@/components/ui/alert-dialog';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { useApp, Appointment } from '@/contexts/AppContext';
import { formatPatientFullName } from '@/utils/formatters';
import { useToast } from '@/hooks/use-toast';
import { usePatients } from '@/hooks/usePatients';
import { usePractitioners } from '@/hooks/usePractitioners';
import { EditPatientDialogV2 } from '@/components/patients/EditPatientDialogV2';
import { PatientUploadDocumentDialog, type PatientDocument } from '@/components/patients/PatientUploadDocumentDialog';
import { supabase } from '@/integrations/supabase/client';
import { usePatientDocuments } from '@/hooks/usePatientDocuments';
import { RoleGuard } from '@/components/shared/RoleGuard';
import { ReminderActions } from '@/components/shared/ReminderActions';
import { SendAppointmentInfoDialog } from '@/components/dialogs/SendAppointmentInfoDialog';
import { getPatientFirstName } from '@/utils/whatsapp';
import { AppointmentDetailDialog } from '@/components/dialogs/AppointmentDetailDialog';
import { SendUpcomingAppointmentsDialog, type UpcomingAppointmentEmailItem } from '@/components/dialogs/SendUpcomingAppointmentsDialog';
import { useClinicSettings } from '@/hooks/useClinicSettings';
import { useTreatments } from '@/hooks/useTreatments';
import { EmailConsentStatus, EmailInvalidNotice } from '@/components/patients/EmailConsentStatus';
import { es } from 'date-fns/locale';

export const PatientDetailTabs = () => {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const { state, dispatch } = useApp();
  const { toast } = useToast();
  const { patients: dbPatients, loading: loadingPatients, refetch: refetchPatients } = usePatients(state.currentClinicId);
  const { practitioners: dbPractitioners } = usePractitioners(state.currentClinicId);
  const { documents: patientDocuments, loading: loadingDocuments, refetch: refetchDocuments, deleteDocument, getSignedUrl } = usePatientDocuments(id, state.currentClinicId);
  const [showWizard, setShowWizard] = useState(false);
  const [editingData, setEditingData] = useState(false);
  const [editingInsurance, setEditingInsurance] = useState(false);
  const [showUploadDocument, setShowUploadDocument] = useState(false);
  const [patientAppointments, setPatientAppointments] = useState<Appointment[]>([]);
  const [selectedAppointmentId, setSelectedAppointmentId] = useState<string | null>(null);
  const [showAppointmentDetail, setShowAppointmentDetail] = useState(false);
  const [docToDelete, setDocToDelete] = useState<{ id: string; url: string; name: string } | null>(null);
  const [sendUpcomingOpen, setSendUpcomingOpen] = useState(false);
  const [sendInfoOpen, setSendInfoOpen] = useState(false);
  const [sendReminderOpen, setSendReminderOpen] = useState(false);
  const { settings: clinicSettings } = useClinicSettings();
  const { treatments } = useTreatments();

  const handleOpenAppointment = useCallback((apt: Appointment) => {
    // Inject into global store so AppointmentDetailDialog can find it
    dispatch({ type: 'ADD_APPOINTMENT', payload: apt });
    setSelectedAppointmentId(apt.id);
    setShowAppointmentDetail(true);
  }, [dispatch]);

  // Sincronizar pacientes de BD con AppContext
  useEffect(() => {
    if (dbPatients.length > 0) {
      dispatch({ type: 'SET_PATIENTS', payload: dbPatients });
    }
  }, [dbPatients, dispatch]);

  // Sincronizar practitioners de BD con AppContext
  useEffect(() => {
    if (dbPractitioners.length > 0) {
      dispatch({ type: 'SET_PRACTITIONERS', payload: dbPractitioners });
    }
  }, [dbPractitioners, dispatch]);

  // Función para cargar citas del paciente desde la BD
  const fetchPatientAppointments = async () => {
    if (!id || !state.currentClinicId) return;

    try {
      const { data, error } = await supabase
        .from('appointments')
        .select('id, date, start_time, sub_slot, status, notes, patient_id, practitioner_id, treatment_type_id, is_charged')
        .eq('clinic_id', state.currentClinicId)
        .eq('patient_id', id)
        .order('date', { ascending: false });

      if (error) throw error;

      const mapped: Appointment[] = (data || []).map(apt => ({
        id: apt.id,
        patientId: apt.patient_id || '',
        practitionerId: apt.practitioner_id,
        date: apt.date,
        startTime: apt.start_time.substring(0, 5), // Normalize to HH:MM
        subSlot: apt.sub_slot as 1 | 2 | 3 | 4 | 5,
        status: (['completed', 'no_show', 'cancelled'].includes(apt.status) ? apt.status : 'scheduled') as Appointment['status'],
        isCharged: !!apt.is_charged,
        notes: apt.notes || '',
        type: 'consultation' as const,
        treatmentType: 'fkt' as const,
        treatmentTypeId: apt.treatment_type_id || undefined,
      }));

      setPatientAppointments(mapped);
    } catch (err) {
      console.error('Error fetching patient appointments:', err);
    }
  };

  // Cargar citas al montar y cuando cambia el paciente/clínica
  useEffect(() => {
    fetchPatientAppointments();
  }, [id, state.currentClinicId]);

  // Suscribirse a cambios en tiempo real de appointments
  useEffect(() => {
    if (!id || !state.currentClinicId) return;

    const channel = supabase
      .channel('patient-appointments-realtime')
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'appointments',
          filter: `patient_id=eq.${id}`
        },
        (payload) => {
          console.log('Realtime appointment update:', payload);
          fetchPatientAppointments();
        }
      )
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }, [id, state.currentClinicId]);

  const patient = state.patients.find(p => p.id === id);
  // Copia guardada en la base (sin los cambios en edición): fuente de la fecha de autorización y del aviso de rebote.
  const savedPatient = dbPatients.find(p => p.id === id);

  if (!patient) {
    return (
      <div className="p-6">
        <Card className="text-center p-8">
          <CardContent>
            <FileText className="h-12 w-12 text-muted-foreground mx-auto mb-4" />
            <CardTitle className="mb-2">Paciente no encontrado</CardTitle>
            <CardDescription className="mb-4">
              El paciente con ID {id} no existe en el sistema
            </CardDescription>
            <Button onClick={() => navigate('/patients')}>
              Volver a Pacientes
            </Button>
          </CardContent>
        </Card>
      </div>
    );
  }

  const getInitials = (name: string) => {
    return name.split(' ').map(n => n[0]).join('').toUpperCase();
  };

  const calculateAge = (birthDate: string) => {
    if (!birthDate) return null;
    const today = new Date();
    const birth = parseSmartDOB(birthDate);
    if (!birth || isNaN(birth.getTime())) return null;
    const age = today.getFullYear() - birth.getFullYear();
    const monthDiff = today.getMonth() - birth.getMonth();
    
    if (monthDiff < 0 || (monthDiff === 0 && today.getDate() < birth.getDate())) {
      return age - 1;
    }
    return age;
  };

  const getPractitionerName = (practitionerId: string) => {
    const practitioner = state.practitioners.find(p => p.id === practitionerId);
    return practitioner?.name || 'Profesional no encontrado';
  };

  const getStatusBadgeVariant = (status: string) => {
    switch (status) {
      case 'scheduled': return 'default';
      case 'completed': return 'secondary';
      case 'no_show': return 'destructive';
      case 'cancelled': return 'outline';
      default: return 'outline';
    }
  };

  const getStatusLabel = (status: string) => {
    switch (status) {
      case 'scheduled': return 'Reservado';
      case 'completed': return 'Asistió';
      case 'no_show': return 'No Asistió';
      case 'cancelled': return 'Cancelado';
      default: return status;
    }
  };

  const handleFieldUpdate = (field: string, value: any) => {
    if (!patient) return;
    
    dispatch({
      type: 'UPDATE_PATIENT',
      payload: {
        id: patient.id,
        updates: { [field]: value }
      }
    });
  };

  const handleSave = async (tabName: string) => {
    if (!patient) return;

    try {
      const { error } = await supabase
        .from('patients')
        .update({
          first_surname: patient.first_surname || null,
          second_surname: patient.second_surname || null,
          first_name: patient.first_name || null,
          second_name: patient.second_name || null,
          full_name: formatPatientFullName(patient),
          preferred_name: patient.identificacion?.preferredName || null,
          document_id: patient.identificacion?.documentId || null,
          date_of_birth: patient.identificacion?.dateOfBirth || patient.birthDate || null,
          phone: patient.identificacion?.mobilePhone || patient.phone || null,
          email: patient.identificacion?.email || patient.email || null,
          emergency_contact_name: patient.emergencia?.contactName || null,
          emergency_contact_phone: patient.emergencia?.emergencyPhone || null,
          emergency_contact_relationship: patient.emergencia?.relationship || null,
          obra_social: patient.seguro?.obraSocial || null,
          numero_afiliado: patient.seguro?.numeroAfiliado || null,
          sesiones_autorizadas: patient.seguro?.sesionesAutorizadas || 0,
          copago: patient.seguro?.copago || 0,
          contact_auth_whatsapp: patient.seguro?.contactAuth?.whatsapp || false,
          contact_auth_email: patient.seguro?.contactAuth?.email || false,
          reminder_preference: patient.seguro?.reminderPref || 'none',
          updated_at: new Date().toISOString(),
        })
        .eq('id', patient.id);

      if (error) throw error;

      await refetchPatients();

      toast({
        title: "Datos guardados",
        description: `Los datos de ${tabName} se han actualizado correctamente.`,
      });
    } catch (error) {
      console.error('Error saving patient:', error);
      toast({
        title: "Error",
        description: "No se pudieron guardar los cambios.",
        variant: "destructive",
      });
    }
    
    // Reset editing state
    setEditingData(false);
    setEditingInsurance(false);
  };

  const canEdit = (section: string) => {
    if (state.userRole === 'admin_clinic' || state.userRole === 'tenant_owner') return true;
    if (state.userRole === 'health_pro') {
      return section === 'clinical';
    }
    if (state.userRole === 'receptionist') {
      return section === 'data' || section === 'insurance';
    }
    return false;
  };

  const isReadOnly = (section: string) => {
    return !canEdit(section);
  };

  // Envío manual de citas futuras por email (misma lógica que el detalle del turno)
  const emailRemindersEnabled = clinicSettings?.email_reminders_enabled ?? false;
  const patientHasEmail = !!patient.email?.trim();
  const patientEmailConsent = !!patient.seguro?.contactAuth?.email;
  const nowRef = new Date();
  const todayISO = format(nowRef, 'yyyy-MM-dd');
  const nowHHmm = format(nowRef, 'HH:mm');
  const upcomingEmailItems: UpcomingAppointmentEmailItem[] = patientAppointments
    .filter((apt) => apt.status === 'scheduled')
    .filter((apt) => apt.date > todayISO || (apt.date === todayISO && apt.startTime >= nowHHmm))
    .sort((a, b) => (a.date + a.startTime).localeCompare(b.date + b.startTime))
    .map((apt) => ({
      id: apt.id,
      date: format(parseLocalDate(apt.date), "EEEE d 'de' MMMM", { locale: es }),
      time: apt.startTime.slice(0, 5),
      practitionerName: state.practitioners.find((p) => p.id === apt.practitionerId)?.name,
      treatmentName: apt.treatmentTypeId ? treatments.find((t) => t.id === apt.treatmentTypeId)?.name : undefined,
    }));
  const emailChannelBlockedReason = !emailRemindersEnabled
    ? 'El envío de emails está desactivado en la configuración de la clínica.'
    : !patientEmailConsent
      ? 'El paciente no autorizó recibir emails. Habilítalo desde su ficha.'
      : !patientHasEmail
        ? 'El paciente no tiene email registrado. Cárgalo desde su ficha.'
        : null;
  const futureScheduled = patientAppointments
    .filter((apt) => apt.status === 'scheduled')
    .filter((apt) => apt.date > todayISO || (apt.date === todayISO && apt.startTime >= nowHHmm))
    .sort((a, b) => (a.date + a.startTime).localeCompare(b.date + b.startTime));
  const nextAppointment = futureScheduled[0];
  const practitionerNameOf = (id?: string) => state.practitioners.find((p) => p.id === id)?.name;
  const nextTreatmentName = nextAppointment
    ? (nextAppointment.treatmentTypeId
        ? treatments.find((t) => t.id === nextAppointment.treatmentTypeId)?.name
        : undefined)
    : undefined;

  return (
    <div className="p-6 space-y-6 pb-20 lg:pb-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center gap-4">
        <div className="flex items-center gap-4 flex-1">
          <Button variant="ghost" size="sm" onClick={() => navigate('/patients')}>
            <ArrowLeft className="h-4 w-4" />
          </Button>
          <div className="flex-1 min-w-0">
            <h1 className="text-xl sm:text-2xl font-bold">Ficha del Paciente</h1>
            <p className="text-muted-foreground text-sm">Información completa y gestión</p>
          </div>
        </div>
        <div className="flex gap-2 pl-10 sm:pl-0 flex-wrap">
          <RoleGuard allowedRoles={['admin_clinic', 'tenant_owner', 'receptionist']}>
            <Button variant="outline" size="sm" onClick={() => navigate(`/calendar?patientId=${patient.id}`)}>
              <CalendarPlus className="h-4 w-4 sm:mr-2" />
              <span className="hidden sm:inline">Crear cita</span>
            </Button>
          </RoleGuard>
          <Button size="sm" onClick={() => setShowWizard(true)}>
            <Edit className="h-4 w-4 sm:mr-2" />
            <span className="hidden sm:inline">Editar Paciente</span>
          </Button>
        </div>
      </div>

      <RoleGuard allowedRoles={['admin_clinic', 'tenant_owner', 'receptionist']}>
        <section aria-labelledby="reminders-title" className="rounded-lg border bg-muted/30 p-4 space-y-3">
          <h2 id="reminders-title" className="text-sm font-medium">
            Recordatorios{nextAppointment ? ' · próximo turno' : ''}
          </h2>
          <ReminderActions
            patientFirstName={getPatientFirstName(patient)}
            patientPhone={patient.phone}
            whatsappConsent={!!patient.seguro?.contactAuth?.whatsapp}
            emailBlockedReason={emailChannelBlockedReason}
            appointment={
              nextAppointment
                ? {
                    date: nextAppointment.date,
                    startTime: nextAppointment.startTime,
                    endTime: (nextAppointment as { endTime?: string }).endTime,
                    practitionerName: practitionerNameOf(nextAppointment.practitionerId),
                    treatmentName: nextTreatmentName,
                  }
                : null
            }
            appointmentBlockedReason={!nextAppointment ? 'El paciente no tiene turnos futuros.' : null}
            upcoming={futureScheduled.map((a) => ({
              date: a.date,
              startTime: a.startTime,
              practitionerName: practitionerNameOf(a.practitionerId),
              treatmentName: a.treatmentTypeId
                ? treatments.find((t) => t.id === a.treatmentTypeId)?.name
                : undefined,
            }))}
            onEmail={(a) =>
              a === 'reminder'
                ? setSendReminderOpen(true)
                : a === 'info'
                  ? setSendInfoOpen(true)
                  : setSendUpcomingOpen(true)
            }
          />
        </section>
      </RoleGuard>

      {/* Patient Header Card */}
      <Card>
        <CardHeader>
          <div className="flex items-center gap-4">
            <Avatar className="h-16 w-16">
              <AvatarFallback className="bg-primary text-primary-foreground text-xl">
                {getInitials(formatPatientFullName(patient))}
              </AvatarFallback>
            </Avatar>
            <div className="flex-1">
              <CardTitle className="text-2xl">{formatPatientFullName(patient)}</CardTitle>
              <CardDescription className="text-base">
                {calculateAge(patient.birthDate) !== null 
                  ? `${calculateAge(patient.birthDate)} años` 
                  : <span className="text-muted-foreground">-</span>
                } • DNI: {patient.identificacion?.documentId || <span className="text-muted-foreground">Sin documento</span>}
              </CardDescription>
              <div className="flex flex-col sm:flex-row sm:items-center gap-2 sm:gap-4 mt-2 text-sm text-muted-foreground">
                <div className="flex items-center gap-1 truncate">
                  <Mail className="h-4 w-4 shrink-0" />
                  <span className="truncate">{patient.email}</span>
                </div>
                <div className="flex items-center gap-1">
                  <Phone className="h-4 w-4 shrink-0" />
                  {patient.phone}
                </div>
              </div>
            </div>
          </div>
        </CardHeader>
      </Card>

      {/* Tabs */}
      <Tabs defaultValue="resumen" className="space-y-6">
        <TabsList className="flex w-full overflow-x-auto no-scrollbar">
          <TabsTrigger value="resumen" className="gap-2">
            <FileText className="h-4 w-4" />
            Resumen
          </TabsTrigger>
          <TabsTrigger value="datos" className="gap-2">
            <User className="h-4 w-4" />
            Datos
          </TabsTrigger>
          <TabsTrigger value="seguro" className="gap-2">
            <CreditCard className="h-4 w-4" />
            Seguro
          </TabsTrigger>
          <TabsTrigger value="historial" className="gap-2">
            <Calendar className="h-4 w-4" />
            Historial
          </TabsTrigger>
          <TabsTrigger value="documentos" className="gap-2">
            <FileCheck className="h-4 w-4" />
            Documentos
          </TabsTrigger>
        </TabsList>

        {/* Resumen Tab */}
        <TabsContent value="resumen" className="space-y-6">
          <div className="grid lg:grid-cols-2 gap-6">
            {/* KPIs */}
            <Card>
              <CardHeader>
                <CardTitle>Estadísticas</CardTitle>
              </CardHeader>
              <CardContent>
                {(() => {
                  const today = format(new Date(), 'yyyy-MM-dd');
                  const futureAppointments = patientAppointments
                    .filter(a => a.date >= today && a.status === 'scheduled')
                    .sort((a, b) => a.date.localeCompare(b.date) || a.startTime.localeCompare(b.startTime));
                  const pastAppointments = patientAppointments
                    .filter(a => a.date < today || (a.date === today && a.status !== 'scheduled'))
                    .sort((a, b) => b.date.localeCompare(a.date) || b.startTime.localeCompare(a.startTime));
                  const lastVisit = pastAppointments.find(a => a.status === 'completed');
                  const nextAppointment = futureAppointments[0];

                  return (
                    <div className="grid grid-cols-2 gap-4">
                      <div className="text-center">
                        <p className="text-2xl font-bold text-primary">{patientAppointments.length}</p>
                        <p className="text-sm text-muted-foreground">Total Sesiones</p>
                      </div>
                      <div className="text-center">
                        <p className="text-2xl font-bold text-destructive">
                          {patientAppointments.filter(a => a.status === 'no_show').length}
                        </p>
                        <p className="text-sm text-muted-foreground">No asistió</p>
                      </div>
                      <div className="text-center">
                        <p className="text-2xl font-bold text-accent">
                          {lastVisit ? formatDisplayDate(parseLocalDate(lastVisit.date)) : '-'}
                        </p>
                        <p className="text-sm text-muted-foreground">Última Visita</p>
                      </div>
                      <div className="text-center">
                        <p className="text-2xl font-bold text-warning">
                          {nextAppointment ? formatDisplayDate(parseLocalDate(nextAppointment.date)) : '-'}
                        </p>
                        <p className="text-sm text-muted-foreground">Próxima Cita</p>
                      </div>
                    </div>
                  );
                })()}
              </CardContent>
            </Card>

            {/* Próximos Turnos */}
            <Card>
              <CardHeader>
                <CardTitle>Próximos Turnos</CardTitle>
              </CardHeader>
              <CardContent>
                <div className="space-y-3">
                  {(() => {
                    const today = format(new Date(), 'yyyy-MM-dd');
                    const futureAppointments = patientAppointments
                      .filter(apt => apt.date >= today && apt.status === 'scheduled')
                      .sort((a, b) => a.date.localeCompare(b.date) || a.startTime.localeCompare(b.startTime))
                      .slice(0, 3);

                    if (futureAppointments.length === 0) {
                      return <p className="text-muted-foreground text-center py-4">No hay turnos programados</p>;
                    }

                    return futureAppointments.map(apt => (
                      <button
                        key={apt.id}
                        type="button"
                        className="flex items-center justify-between p-3 bg-muted rounded-lg w-full text-left hover:bg-muted/70 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
                        onClick={() => handleOpenAppointment(apt)}
                      >
                        <div>
                          <p className="font-medium">{formatDisplayDate(parseLocalDate(apt.date))}</p>
                          <p className="text-sm text-muted-foreground">{apt.startTime.substring(0, 5)}</p>
                        </div>
                        <div className="flex items-center gap-2">
                          <Badge variant="outline">{getPractitionerName(apt.practitionerId)}</Badge>
                          <ChevronRight className="h-4 w-4 text-muted-foreground" />
                        </div>
                      </button>
                    ));
                  })()}
                </div>
              </CardContent>
            </Card>
          </div>
        </TabsContent>

        {/* Datos Tab */}
        <TabsContent value="datos" className="space-y-6">
          <Card>
            <CardHeader>
              <div className="flex items-center justify-between">
                <CardTitle>Datos Personales</CardTitle>
                {!isReadOnly('data') && (
                  <Button
                    variant={editingData ? "default" : "outline"}
                    onClick={() => editingData ? handleSave('datos personales') : setEditingData(true)}
                  >
                    {editingData ? 'Guardar' : 'Editar'}
                  </Button>
                )}
              </div>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <Label>Primer Apellido</Label>
                  <Input
                    value={patient.first_surname || ''}
                    onChange={(e) => handleFieldUpdate('first_surname', e.target.value)}
                    disabled={!editingData}
                  />
                </div>
                <div>
                  <Label>Segundo Apellido</Label>
                  <Input
                    value={patient.second_surname || ''}
                    onChange={(e) => handleFieldUpdate('second_surname', e.target.value)}
                    disabled={!editingData}
                  />
                </div>
                <div>
                  <Label>Primer Nombre</Label>
                  <Input
                    value={patient.first_name || ''}
                    onChange={(e) => handleFieldUpdate('first_name', e.target.value)}
                    disabled={!editingData}
                  />
                </div>
                <div>
                  <Label>Segundo Nombre</Label>
                  <Input
                    value={patient.second_name || ''}
                    onChange={(e) => handleFieldUpdate('second_name', e.target.value)}
                    disabled={!editingData}
                  />
                </div>
                <div>
                  <Label>Nombre Preferido</Label>
                  <Input
                    value={patient.identificacion?.preferredName || ''}
                    onChange={(e) => handleFieldUpdate('identificacion', { ...patient.identificacion, preferredName: e.target.value })}
                    placeholder="Como prefiere que lo llamen"
                    disabled={!editingData}
                  />
                </div>
                <div>
                  <Label>DNI/Pasaporte</Label>
                  <Input
                    value={patient.identificacion?.documentId || ''}
                    onChange={(e) => handleFieldUpdate('identificacion', { ...patient.identificacion, documentId: e.target.value })}
                    placeholder="DNI, Pasaporte..."
                    disabled={!editingData}
                  />
                </div>
                <div>
                  <Label>Fecha de Nacimiento</Label>
                  <Input
                    value={(() => { const raw = patient.identificacion?.dateOfBirth || patient.birthDate || ''; if (!raw) return ''; try { return formatDisplayDate(parseSmartDOB(raw)); } catch { return raw; } })()}
                    onChange={(e) => handleFieldUpdate('identificacion', { ...patient.identificacion, dateOfBirth: e.target.value })}
                    disabled={!editingData}
                  />
                </div>
                <div>
                  <Label>Teléfono Móvil</Label>
                  <Input
                    value={patient.identificacion?.mobilePhone || patient.phone}
                    onChange={(e) => handleFieldUpdate('identificacion', { ...patient.identificacion, mobilePhone: e.target.value })}
                    disabled={!editingData}
                  />
                </div>
                <div>
                  <Label>E-mail</Label>
                  <Input
                    value={patient.identificacion?.email || patient.email}
                    onChange={(e) => handleFieldUpdate('identificacion', { ...patient.identificacion, email: e.target.value })}
                    disabled={!editingData}
                  />
                </div>
              </div>

              {savedPatient?.emailInvalid && <EmailInvalidNotice />}
              
              <Separator />

              <Separator />

              <div>
                <h4 className="font-medium mb-3">Contacto de Emergencia</h4>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <Label>Nombre</Label>
                    <Input
                      value={patient.emergencia?.contactName || ''}
                      onChange={(e) => handleFieldUpdate('emergencia', { ...patient.emergencia, contactName: e.target.value })}
                      placeholder="Nombre del contacto"
                      disabled={!editingData}
                    />
                  </div>
                  <div>
                    <Label>Relación</Label>
                    <Input
                      value={patient.emergencia?.relationship || ''}
                      onChange={(e) => handleFieldUpdate('emergencia', { ...patient.emergencia, relationship: e.target.value })}
                      placeholder="Familiar, amigo..."
                      disabled={!editingData}
                    />
                  </div>
                  <div className="col-span-2">
                    <Label>Teléfono</Label>
                    <Input
                      value={patient.emergencia?.emergencyPhone || ''}
                      onChange={(e) => handleFieldUpdate('emergencia', { ...patient.emergencia, emergencyPhone: e.target.value })}
                      placeholder="+54 11 1234-5678"
                      disabled={!editingData}
                    />
                  </div>
                </div>
              </div>

              <Separator className="my-4" />

              <div>
                <h4 className="font-medium mb-3">Autorizaciones de Contacto</h4>
                <div className="space-y-3">
                  <div className="flex items-center space-x-3">
                    <Checkbox
                      id="auth-whatsapp-tabs"
                      checked={patient.seguro?.contactAuth?.whatsapp || false}
                      onCheckedChange={(checked) =>
                        handleFieldUpdate('seguro', {
                          ...patient.seguro,
                          contactAuth: { ...patient.seguro?.contactAuth, whatsapp: !!checked }
                        })
                      }
                      disabled={!editingData}
                    />
                    <label htmlFor="auth-whatsapp-tabs" className="font-normal text-sm">WhatsApp</label>
                  </div>
                  <div className="flex items-center space-x-3">
                    <Checkbox
                      id="auth-email-tabs"
                      checked={patient.seguro?.contactAuth?.email || false}
                      onCheckedChange={(checked) =>
                        handleFieldUpdate('seguro', {
                          ...patient.seguro,
                          contactAuth: { ...patient.seguro?.contactAuth, email: !!checked }
                        })
                      }
                      disabled={!editingData}
                    />
                    <label htmlFor="auth-email-tabs" className="font-normal text-sm">E-mail</label>
                  </div>
                  <EmailConsentStatus
                    authorized={!!patient.seguro?.contactAuth?.email}
                    savedAuthorized={!!savedPatient?.seguro?.contactAuth?.email}
                    savedAuthorizedAt={savedPatient?.seguro?.contactAuthEmailAt}
                  />
                </div>
              </div>

              <Separator className="my-4" />

              <div>
                <Label>Preferencia de Recordatorio</Label>
                <Select
                  value={patient.seguro?.reminderPref || 'none'}
                  onValueChange={(value) => handleFieldUpdate('seguro', { ...patient.seguro, reminderPref: value })}
                  disabled={!editingData}
                >
                  <SelectTrigger>
                    <SelectValue placeholder="Seleccionar método" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="24h">24 horas antes</SelectItem>
                    <SelectItem value="none">Sin recordatorios</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </CardContent>
          </Card>
        </TabsContent>

        {/* Seguro Tab */}
        <TabsContent value="seguro" className="space-y-6">
          <Card>
            <CardHeader>
              <div className="flex items-center justify-between">
                <CardTitle>Información de Seguro</CardTitle>
                {!isReadOnly('insurance') && (
                  <Button
                    variant={editingInsurance ? "default" : "outline"}
                    onClick={() => editingInsurance ? handleSave('información de seguro') : setEditingInsurance(true)}
                  >
                    {editingInsurance ? 'Guardar' : 'Editar'}
                  </Button>
                )}
              </div>
            </CardHeader>
            <CardContent className="space-y-6">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <Label>Obra Social/Seguro</Label>
                  <Select
                    value={patient.seguro?.obraSocial || ''}
                    onValueChange={(value) => handleFieldUpdate('seguro', { ...patient.seguro, obraSocial: value })}
                    disabled={!editingInsurance}
                  >
                    <SelectTrigger>
                      <SelectValue placeholder="Seleccionar obra social" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="osde">OSDE</SelectItem>
                      <SelectItem value="luis_pasteur">Luis Pasteur</SelectItem>
                      <SelectItem value="particular">Particular</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                <div>
                  <Label>Número de Afiliado</Label>
                  <Input
                    value={patient.seguro?.numeroAfiliado || ''}
                    onChange={(e) => handleFieldUpdate('seguro', { ...patient.seguro, numeroAfiliado: e.target.value })}
                    placeholder="Número de afiliado"
                    disabled={!editingInsurance}
                  />
                </div>
                <div>
                  <Label>Sesiones Autorizadas</Label>
                  <Input
                    type="number"
                    value={patient.seguro?.sesionesAutorizadas || ''}
                    onChange={(e) => handleFieldUpdate('seguro', { ...patient.seguro, sesionesAutorizadas: Number(e.target.value) })}
                    placeholder="0"
                    disabled={!editingInsurance}
                  />
                </div>
                <div>
                  <Label>Copago</Label>
                  <Input
                    type="number"
                    value={patient.seguro?.copago || ''}
                    onChange={(e) => handleFieldUpdate('seguro', { ...patient.seguro, copago: Number(e.target.value) })}
                    placeholder="0.00"
                    disabled={!editingInsurance}
                  />
                </div>
              </div>
            </CardContent>
          </Card>
        </TabsContent>

        {/* Historial Tab */}
        <TabsContent value="historial" className="space-y-6">
          <Card>
            <CardHeader>
              <CardTitle>Historial de Eventos</CardTitle>
              <CardDescription>Registro cronológico de todas las actividades</CardDescription>
            </CardHeader>
            <CardContent>
              <div className="space-y-4">
                {patientAppointments.map((appointment) => (
                  <button
                    key={appointment.id}
                    type="button"
                    className="flex items-start gap-4 p-4 border rounded-lg w-full text-left hover:bg-muted/50 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
                    onClick={() => handleOpenAppointment(appointment)}
                  >
                    <div className="flex-shrink-0 w-2 h-2 bg-primary rounded-full mt-2"></div>
                    <div className="flex-1">
                      <div className="flex items-center justify-between">
                        <div>
                          <p className="font-medium">
                            Sesión de {appointment.type === 'consultation' ? 'Consulta' : 
                                      appointment.type === 'therapy' ? 'Terapia' : 'Seguimiento'}
                          </p>
                          <p className="text-sm text-muted-foreground">
                            {formatDisplayDate(parseLocalDate(appointment.date))} • {appointment.startTime}
                          </p>
                          <p className="text-sm text-muted-foreground">
                            {getPractitionerName(appointment.practitionerId)}
                          </p>
                        </div>
                        <div className="flex items-center gap-2">
                          <Badge variant={getStatusBadgeVariant(appointment.status)}>
                            {getStatusLabel(appointment.status)}
                          </Badge>
                          <ChevronRight className="h-4 w-4 text-muted-foreground" />
                        </div>
                      </div>
                      {appointment.notes && (
                        <p className="text-sm text-muted-foreground mt-2">{appointment.notes}</p>
                      )}
                    </div>
                  </button>
                ))}
                
                {patientAppointments.length === 0 && (
                  <div className="text-center py-8">
                    <Calendar className="h-12 w-12 text-muted-foreground mx-auto mb-4" />
                    <p className="text-muted-foreground">No hay eventos en el historial</p>
                  </div>
                )}
              </div>
            </CardContent>
          </Card>
        </TabsContent>

        {/* Documentos Tab */}
        <TabsContent value="documentos" className="space-y-6">
          <Card>
            <CardHeader>
              <div className="flex items-center justify-between">
                <div>
                  <CardTitle>Documentos</CardTitle>
                  <CardDescription>Archivos y documentación del paciente</CardDescription>
                </div>
                <Button onClick={() => setShowUploadDocument(true)}>
                  <Plus className="h-4 w-4 mr-2" />
                  Subir Documento
                </Button>
              </div>
            </CardHeader>
            <CardContent>
              {loadingDocuments ? (
                <div className="text-center py-12">
                  <p className="text-muted-foreground">Cargando documentos...</p>
                </div>
              ) : patientDocuments && patientDocuments.length > 0 ? (
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Nombre</TableHead>
                      <TableHead>Tipo</TableHead>
                      <TableHead>Fecha</TableHead>
                      <TableHead className="text-right">Acciones</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {patientDocuments.map((doc) => (
                      <TableRow key={doc.id}>
                        <TableCell className="font-medium">
                          <div className="flex items-center gap-2">
                            <FileText className="h-4 w-4 text-muted-foreground" />
                            <span className="truncate max-w-[300px]">{doc.name}</span>
                          </div>
                        </TableCell>
                        <TableCell>{doc.type?.split('/')[1]?.toUpperCase() || 'Archivo'}</TableCell>
                        <TableCell>
                          {format(new Date(doc.createdAt), 'dd/MM/yyyy')}
                        </TableCell>
                        <TableCell className="text-right">
                          <div className="flex items-center justify-end gap-2">
                            <Button
                              variant="ghost"
                              size="sm"
                              onClick={async () => {
                                const signedUrl = await getSignedUrl(doc.url);
                                if (signedUrl) {
                                  window.open(signedUrl, '_blank');
                                } else {
                                  toast({
                                    title: 'Error',
                                    description: 'No se pudo abrir el documento.',
                                    variant: 'destructive',
                                  });
                                }
                              }}
                              aria-label="Ver documento"
                            >
                              <Eye className="h-4 w-4" />
                            </Button>
                            <Button
                              variant="ghost"
                              size="sm"
                              onClick={async () => {
                                const signedUrl = await getSignedUrl(doc.url);
                                if (signedUrl) {
                                  const link = document.createElement('a');
                                  link.href = signedUrl;
                                  link.download = doc.name;
                                  link.target = '_blank';
                                  link.click();
                                } else {
                                  toast({
                                    title: 'Error',
                                    description: 'No se pudo descargar el documento.',
                                    variant: 'destructive',
                                  });
                                }
                              }}
                              aria-label="Descargar documento"
                            >
                              <Download className="h-4 w-4" />
                            </Button>
                            <RoleGuard allowedRoles={['admin_clinic', 'tenant_owner']}>
                              <Button
                                variant="ghost"
                                size="sm"
                                onClick={() => setDocToDelete({ id: doc.id, url: doc.url, name: doc.name })}
                                className="text-destructive hover:text-destructive"
                                aria-label="Eliminar documento"
                              >
                                <Trash2 className="h-4 w-4" />
                              </Button>
                            </RoleGuard>
                          </div>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              ) : (
                <div className="text-center py-12">
                  <FileText className="h-12 w-12 text-muted-foreground mx-auto mb-4" />
                  <p className="text-muted-foreground">No hay documentos subidos</p>
                  <p className="text-sm text-muted-foreground mt-1">
                    Usa el botón "Subir Documento" para agregar archivos
                  </p>
                </div>
              )}
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>

      {/* Wizard Dialog V2 */}
      <EditPatientDialogV2
        open={showWizard}
        onOpenChange={setShowWizard}
        patient={patient}
      />

      {/* Upload Document Dialog */}
      <PatientUploadDocumentDialog
        open={showUploadDocument}
        onClose={() => setShowUploadDocument(false)}
        patientId={patient.id}
        clinicId={state.currentClinicId || ''}
        onSave={() => {
          refetchDocuments();
        }}
      />

      {/* Appointment Detail Dialog */}
      <AppointmentDetailDialog
        open={showAppointmentDetail}
        onOpenChange={(open) => {
          setShowAppointmentDetail(open);
          if (!open) setSelectedAppointmentId(null);
        }}
        appointmentId={selectedAppointmentId}
        onAppointmentChange={() => {
          fetchPatientAppointments();
        }}
      />

      <SendUpcomingAppointmentsDialog
        open={sendUpcomingOpen}
        onOpenChange={setSendUpcomingOpen}
        patient={patient}
        appointments={upcomingEmailItems}
      />
      <SendAppointmentInfoDialog
        open={sendInfoOpen}
        onOpenChange={setSendInfoOpen}
        appointment={(nextAppointment as any) ?? null}
        patient={patient}
        practitionerName={practitionerNameOf(nextAppointment?.practitionerId)}
      />
      <SendAppointmentInfoDialog
        open={sendReminderOpen}
        onOpenChange={setSendReminderOpen}
        appointment={(nextAppointment as any) ?? null}
        patient={patient}
        practitionerName={practitionerNameOf(nextAppointment?.practitionerId)}
        templateName="appointment-reminder"
      />

      <AlertDialog open={!!docToDelete} onOpenChange={(open) => { if (!open) setDocToDelete(null); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>¿Eliminar documento?</AlertDialogTitle>
            <AlertDialogDescription>
              Estás por eliminar <span className="font-medium">"{docToDelete?.name}"</span>. Esta acción es <span className="font-semibold text-destructive">permanente</span> y no se puede deshacer.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancelar</AlertDialogCancel>
            <AlertDialogAction
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
              onClick={async () => {
                if (docToDelete) {
                  await deleteDocument(docToDelete.id, docToDelete.url);
                  setDocToDelete(null);
                }
              }}
            >
              Sí, eliminar permanentemente
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
};