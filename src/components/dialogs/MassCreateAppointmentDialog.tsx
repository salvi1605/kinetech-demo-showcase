import { useState, useMemo, useEffect } from 'react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from '@/components/ui/dialog';
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from '@/components/ui/alert-dialog';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Checkbox } from '@/components/ui/checkbox';
import { TreatmentMultiSelect } from '@/components/shared/TreatmentMultiSelect';
import { DynamicTreatmentSelect } from '@/components/shared/DynamicTreatmentSelect';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Badge } from '@/components/ui/badge';
import { useClinicSettings } from '@/hooks/useClinicSettings';
import { useToast } from '@/hooks/use-toast';
import { useApp, Appointment, type Patient } from '@/contexts/AppContext';
import type { TreatmentType } from '@/types/appointments';
import { treatmentLabel, formatPatientFullName, matchesPatientSearch } from '@/utils/formatters';
import { Search, User, Clock, AlertCircle, Copy, AlertTriangle, Loader2, UserPlus } from 'lucide-react';
import { NewPatientDialogV2 } from '@/components/patients/NewPatientDialogV2';
import { SendUpcomingAppointmentsDialog, type UpcomingAppointmentEmailItem } from '@/components/dialogs/SendUpcomingAppointmentsDialog';
import { es } from 'date-fns/locale';
import { parseLocalDate } from '@/utils/dateUtils';
import { format, parse } from 'date-fns';
import { displaySelectedLabel, parseSlotKey, byDateTime, addMinutesStr, formatForClipboard, copyToClipboard, isPastDay } from '@/utils/dateUtils';
import { createAppointmentsBatchRpc, type RpcBatchResult, type BatchAppointmentInput } from '@/lib/appointmentService';

interface MassCreateAppointmentDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  selectedSlotKeys: string[];
  preselectedPatientId?: string;
}

interface SlotInfo {
  key: string;
  dateISO: string;
  hour: string;
  subSlot: number;
  displayText: string;
  treatmentType?: TreatmentType;
}


export const MassCreateAppointmentDialog = ({ open, onOpenChange, selectedSlotKeys, preselectedPatientId }: MassCreateAppointmentDialogProps) => {
  const { state, dispatch } = useApp();
  const { toast } = useToast();
  const { settings: clinicSettings } = useClinicSettings();
  const emailRemindersEnabled = clinicSettings?.email_reminders_enabled ?? false;
  
  const [patientId, setPatientId] = useState<string>('');
  const [notes, setNotes] = useState('');
  const [showEmailPrompt, setShowEmailPrompt] = useState(false);
  const [showUpcomingDialog, setShowUpcomingDialog] = useState(false);
  const [emailPromptData, setEmailPromptData] = useState<UpcomingAppointmentEmailItem[] | null>(null);
  const [emailPromptPatient, setEmailPromptPatient] = useState<Patient | null>(null);
  const [emailPromptCount, setEmailPromptCount] = useState(0);
  const [patientSearch, setPatientSearch] = useState('');
  const [isCreating, setIsCreating] = useState(false);
  const [showFailureDialog, setShowFailureDialog] = useState(false);
  const [failedSlots, setFailedSlots] = useState<string[]>([]);
  const [perItemPractitioner, setPerItemPractitioner] = useState<Record<string, string>>({});
  const [perItemTreatment, setPerItemTreatment] = useState<Record<string, TreatmentType>>({});
  const [showNewPatientDialog, setShowNewPatientDialog] = useState(false);

  // Pre-seleccionar paciente cuando viene desde otra vista
  useEffect(() => {
    if (open && preselectedPatientId) {
      setPatientId(preselectedPatientId);
      const patient = state.patients.find(p => p.id === preselectedPatientId);
      if (patient) {
        setPatientSearch(formatPatientFullName(patient));
      }
    }
  }, [open, preselectedPatientId, state.patients]);

  // Preparar slots ordenados con tratamiento prefijado
  const sortedSlots: SlotInfo[] = selectedSlotKeys
    .sort(byDateTime)
    .map(key => {
      const { dateISO, hour, subSlot } = parseSlotKey(key);
      return {
        key,
        dateISO,
        hour,
        subSlot,
        displayText: displaySelectedLabel({ dateISO, hour, subSlot: (subSlot + 1) as 1 | 2 | 3 | 4 | 5 }),
        treatmentType: state.selectedTreatmentType,
      };
    });

  // Flag para conflictos (se validan al confirmar)
  const hasAnyExclusiveConflict = false; // Se valida directamente en handleConfirm desde BD

  // Filtrar pacientes por búsqueda
  const filteredPatients = state.patients.filter(p =>
    matchesPatientSearch(p, patientSearch.toLowerCase())
  );

  // Función para detectar solapamiento de rangos horarios
  const overlap = (a: {start: string, end: string}, b: {start: string, end: string}) => 
    a.start < b.end && b.start < a.end;

  // Verificar si un slot ya tiene cita (cualquier doctor) usando el índice del estado
  const collidesSameSlot = (slot: SlotInfo): boolean => {
    // Construir clave usando formato del estado: date:time:S{subSlot}
    const key = `${slot.dateISO}:${slot.hour}:S${slot.subSlot + 1}`;
    return state.appointmentsBySlotKey.has(key);
  };

  // Función para verificar conflictos de citas (cualquier doctor)
  const hasAppointmentConflict = (slot: SlotInfo): boolean => {
    return collidesSameSlot(slot);
  };

  const removeSlot = (keyToRemove: string) => {
    dispatch({ type: 'TOGGLE_SLOT_SELECTION', payload: keyToRemove });
  };

  const handleConfirm = async () => {
    // Validación: todos los slots deben tener tratamiento
    const slotsWithoutTreatment = sortedSlots.filter(slot => {
      const treatment = perItemTreatment[slot.key] ?? slot.treatmentType;
      return !treatment;
    });

    if (slotsWithoutTreatment.length > 0) {
      toast({
        title: "Datos incompletos",
        description: "Todos los turnos deben tener un tipo de tratamiento",
        variant: "destructive",
      });
      return;
    }

    // Validación de paciente
    if (!patientId) {
      toast({
        title: "Datos incompletos",
        description: "Falta la información del paciente para poder agendar los turnos",
        variant: "destructive",
      });
      return;
    }

    // Salvaguarda por rol para días pasados
    const allowedSlots = (state.userRole === 'admin_clinic' || state.userRole === 'tenant_owner')
      ? sortedSlots 
      : sortedSlots.filter(slot => !isPastDay(slot.dateISO));
    
    if (allowedSlots.length === 0 && sortedSlots.length > 0 && state.userRole !== 'admin_clinic' && state.userRole !== 'tenant_owner') {
      toast({
        title: "Acceso denegado",
        description: "No puedes realizar cambios en días anteriores",
        variant: "destructive",
      });
      return;
    }

    setIsCreating(true);

    try {
      // Construir array para RPC batch
      const batchInput: BatchAppointmentInput[] = allowedSlots
        .filter(slot => {
          const slotPractitionerId = perItemPractitioner[slot.key] ?? state.selectedPractitionerId;
          return !!slotPractitionerId;
        })
        .map(slot => {
          const slotPractitionerId = perItemPractitioner[slot.key] ?? state.selectedPractitionerId;
          const slotTreatmentType = perItemTreatment[slot.key] ?? slot.treatmentType;
          return {
            clinic_id: state.currentClinicId!,
            practitioner_id: slotPractitionerId!,
            patient_id: patientId,
            date: slot.dateISO,
            start_time: slot.hour,
            sub_slot: slot.subSlot + 1,
            treatment_type_key: slotTreatmentType || 'fkt',
            notes: notes || '',
            mode: 'in_person',
          };
        });

      // Slots sin kinesiólogo asignado
      const slotsWithoutPractitioner = allowedSlots.filter(slot => {
        const slotPractitionerId = perItemPractitioner[slot.key] ?? state.selectedPractitionerId;
        return !slotPractitionerId;
      });

      const failed: string[] = slotsWithoutPractitioner.map(
        slot => `${slot.displayText} - Sin kinesiólogo asignado`
      );

      let createdCount = 0;

      if (batchInput.length > 0) {
        const results: RpcBatchResult[] = await createAppointmentsBatchRpc(batchInput);

        // Procesar resultados
        const validSlots = allowedSlots.filter(slot => {
          const slotPractitionerId = perItemPractitioner[slot.key] ?? state.selectedPractitionerId;
          return !!slotPractitionerId;
        });

        results.forEach((r, i) => {
          if (r.success) {
            createdCount++;
          } else {
            const slot = validSlots[i];
            const errorMsg = r.error_message || 'Error desconocido';
            failed.push(`${slot?.displayText || `Slot ${i}`} - ${errorMsg}`);
          }
        });
      }

      // Clear selection
      dispatch({ type: 'CLEAR_SLOT_SELECTION' });
      window.dispatchEvent(new Event('appointmentUpdated'));

      const failedCount = failed.length;

      if (failedCount > 0) {
        setFailedSlots(failed);
        setShowFailureDialog(true);
        
        if (createdCount > 0) {
          toast({
            title: 'Turnos creados parcialmente',
            description: `Se crearon ${createdCount} turnos. ${failedCount} turnos se omitieron por conflictos.`,
          });
        }
      } else {
        const todayStr = format(new Date(), 'yyyy-MM-dd');
        const futureItems: UpcomingAppointmentEmailItem[] = batchInput
          .filter((b) => b.date >= todayStr)
          .sort((a, b) => (a.date + a.start_time).localeCompare(b.date + b.start_time))
          .map((b) => ({
            date: format(parseLocalDate(b.date), "EEEE d 'de' MMMM", { locale: es }),
            time: (b.start_time || '').slice(0, 5),
            practitionerName: state.practitioners.find((p) => p.id === b.practitioner_id)?.name,
            treatmentName: b.treatment_type_key
              ? (treatmentLabel[b.treatment_type_key as keyof typeof treatmentLabel] || b.treatment_type_key)
              : undefined,
          }));
        const effectiveIsSuperAdmin = state.userRole === 'super_admin' && !state.isImpersonatingRole;
        const roleAllowsEmail = effectiveIsSuperAdmin ||
          ['admin_clinic', 'receptionist', 'tenant_owner'].includes(state.userRole);
        const createdPatient = state.patients.find(p => p.id === patientId) || null;

        const patientCanReceiveEmail = !!createdPatient?.email?.trim() &&
          !!createdPatient?.seguro?.contactAuth?.email;

        if (futureItems.length > 0 && roleAllowsEmail && emailRemindersEnabled && patientCanReceiveEmail && createdPatient) {
          toast({
            title: 'Turnos creados exitosamente',
            description: `Se crearon ${createdCount} turnos para ${formatPatientFullName(createdPatient)}`,
          });
          setEmailPromptPatient(createdPatient);
          setEmailPromptData(futureItems);
          setEmailPromptCount(createdCount);
          onOpenChange(false);
          resetForm();
          setShowEmailPrompt(true);
        } else {
          toast({
            title: 'Turnos creados exitosamente',
            description: `Se crearon ${createdCount} turnos para ${createdPatient?.name}`,
          });
          onOpenChange(false);
          resetForm();
        }
      }
    } catch (error: any) {
      console.error('Error creating appointments:', error);
      const isUniqueViolation = error?.code === '23505' || error?.message?.includes('uq_appointments_active_slot') || error?.message?.includes('duplicate key');
      toast({
        title: isUniqueViolation ? 'Horario ya reservado' : 'Error al crear turnos',
        description: isUniqueViolation
          ? 'Uno o más horarios ya fueron reservados por otro usuario. Actualiza la agenda e intenta nuevamente.'
          : (error.message || 'No se pudieron crear los turnos'),
        variant: 'destructive',
      });
    } finally {
      setIsCreating(false);
    }
  };

  const handleCancel = () => {
    // Conservar selección al cancelar
    onOpenChange(false);
    resetForm();
  };

  const resetForm = () => {
    setPatientId('');
    setNotes('');
    setPatientSearch('');
    setPerItemPractitioner({});
    setPerItemTreatment({});
  };

  const handleFailureDialogClose = () => {
    setShowFailureDialog(false);
    onOpenChange(false);
    resetForm();
  };

  const handleCopySelected = async () => {
    const { formatCopyLine } = await import('@/utils/copyFormat');
    
    const items = sortedSlots.map(slot => {
      const practitionerId = perItemPractitioner[slot.key] ?? state.selectedPractitionerId;
      const doctor = state.practitioners.find(p => p.id === practitionerId);
      const treatmentType = perItemTreatment[slot.key] ?? slot.treatmentType;
      return formatCopyLine(slot.dateISO, slot.hour, doctor, treatmentType);
    });
    
    if (items.length === 0) return;
    
    await copyToClipboard(items.join('\n'));
    toast({
      title: "Horarios copiados",
      description: `${items.length} horarios copiados al portapapeles`,
    });
  };

  // Importante: no hacer early return cuando la selección queda vacía.
  // Tras crear las citas se limpia la selección, y los diálogos posteriores
  // (fallos, aviso de email, envío) deben seguir montados para mostrarse.
  const hasSelection = selectedSlotKeys.length > 0;

  return (
    <>
      <Dialog open={open && hasSelection} onOpenChange={handleCancel}>
        <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <div className="flex items-center justify-between">
              <DialogTitle>Nuevo turno masivo</DialogTitle>
              <Button 
                size="sm" 
                onClick={handleCopySelected} 
                disabled={selectedSlotKeys.length === 0}
                className="flex items-center gap-1 mr-8"
              >
                <Copy className="h-4 w-4" />
                Copiar Horarios
              </Button>
            </div>
          </DialogHeader>

          <div className="space-y-6">
            {/* Lista de slots seleccionados con kinesiólogos por ítem */}
            <div>
              <Label className="text-sm font-medium">
                Horarios seleccionados ({sortedSlots.length})
              </Label>
              <div className="mt-2 max-h-80 overflow-y-auto border rounded-md p-3 space-y-3">
                {sortedSlots.map((slot) => {
                  const currentPractitionerId = perItemPractitioner[slot.key] ?? state.selectedPractitionerId;
                  const currentTreatmentType = perItemTreatment[slot.key] ?? slot.treatmentType;
                  
                  // Los conflictos se validan al confirmar desde BD
                  const exclusiveWarning: string | null = null;
                  
                  return (
                    <div key={slot.key} className="bg-muted/50 p-3 rounded space-y-2">
                      <div className="flex items-center justify-between">
                        <div className="flex items-center gap-2">
                          <Clock className="h-4 w-4 text-muted-foreground" />
                          <span className="text-sm font-medium">{slot.displayText}</span>
                        </div>
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => removeSlot(slot.key)}
                          className="h-6 w-6 p-0"
                        >
                          ×
                        </Button>
                      </div>
                      
                      <div className="flex items-center gap-2">
                        <span className="text-xs text-muted-foreground min-w-[80px]">Kinesiólogo:</span>
                        <Select 
                          value={currentPractitionerId || ''} 
                          onValueChange={(value) => {
                            if (value) {
                              setPerItemPractitioner(prev => ({
                                ...prev,
                                [slot.key]: value
                              }));
                            } else {
                              // Si limpian, restaurar al global
                              setPerItemPractitioner(prev => {
                                const newState = { ...prev };
                                delete newState[slot.key];
                                return newState;
                              });
                            }
                          }}
                        >
                          <SelectTrigger className="h-8 text-xs">
                            <SelectValue placeholder="Seleccionar kinesiólogo" />
                          </SelectTrigger>
                          <SelectContent>
                            {state.practitioners.length === 0 ? (
                              <div className="p-2 text-center text-xs text-muted-foreground">
                                Cargando...
                              </div>
                            ) : (
                              state.practitioners.map((practitioner) => (
                                <SelectItem key={practitioner.id} value={practitioner.id}>
                                  {practitioner.name}
                                </SelectItem>
                              ))
                            )}
                          </SelectContent>
                        </Select>
                      </div>

                      <div className="flex items-center gap-2">
                        <span className="text-xs text-muted-foreground min-w-[80px]">Tratamiento:</span>
                        <DynamicTreatmentSelect
                          value={perItemTreatment[slot.key] ?? slot.treatmentType ?? ''}
                          onValueChange={(value) => {
                            if (value) {
                              setPerItemTreatment(prev => ({
                                ...prev,
                                [slot.key]: value as TreatmentType
                              }));
                            } else {
                              setPerItemTreatment(prev => {
                                const newState = { ...prev };
                                delete newState[slot.key];
                                return newState;
                              });
                            }
                          }}
                          className="h-8 text-xs flex-1"
                          practitionerId={currentPractitionerId || undefined}
                        />
                      </div>
                      
                      {/* Warning de conflicto exclusivo */}
                      {exclusiveWarning && (
                        <div className="flex items-start gap-2 text-xs text-red-600 bg-red-50 p-2 rounded border border-red-200">
                          <AlertTriangle className="h-3 w-3 mt-0.5 flex-shrink-0" />
                          <span>{exclusiveWarning}</span>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Búsqueda y selección de paciente */}
            <div>
              <div className="flex items-center justify-between">
                <Label htmlFor="patient">Paciente *</Label>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="h-7 text-xs gap-1"
                  onClick={() => setShowNewPatientDialog(true)}
                >
                  <UserPlus className="h-3.5 w-3.5" />
                  Nuevo
                </Button>
              </div>
              <div className="space-y-2">
                <div className="relative">
                  <Search className="absolute left-3 top-1/2 transform -translate-y-1/2 h-4 w-4 text-muted-foreground" />
                  <Input
                    placeholder="Buscar paciente..."
                    value={patientSearch}
                    onChange={(e) => { setPatientSearch(e.target.value); setPatientId(''); }}
                    className="pl-10"
                  />
                </div>
                {patientSearch && !patientId && (
                  <div className="border rounded-md max-h-40 overflow-y-auto">
                    {filteredPatients.length > 0 ? (
                      filteredPatients.map((patient) => (
                        <button
                          key={patient.id}
                          className="w-full text-left p-3 hover:bg-muted/50 border-b last:border-b-0 flex items-center gap-2"
                          onClick={() => {
                            setPatientId(patient.id);
                            setPatientSearch(formatPatientFullName(patient));
                          }}
                        >
                          <User className="h-4 w-4 text-muted-foreground" />
                          <div>
                            <div className="font-medium">{formatPatientFullName(patient)}</div>
                            <div className="text-sm text-muted-foreground">{patient.phone}</div>
                          </div>
                        </button>
                      ))
                    ) : (
                      <div className="p-3 text-center text-muted-foreground">
                        No se encontraron pacientes
                      </div>
                    )}
                  </div>
                )}
                {patientId && (
                  <Badge variant="secondary" className="mt-2">
                    {state.patients.find(p => p.id === patientId)?.name}
                  </Badge>
                )}
              </div>
            </div>

            {/* Notas */}
            <div>
              <Label htmlFor="notes">Notas (opcional)</Label>
              <Textarea
                id="notes"
                placeholder="Notas adicionales para todos los turnos..."
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                className="min-h-[80px]"
              />
            </div>
          </div>

          <DialogFooter>
            <Button variant="outline" onClick={handleCancel} disabled={isCreating}>
              Cancelar
            </Button>
            <Button 
              onClick={handleConfirm} 
              disabled={isCreating || !patientId || hasAnyExclusiveConflict}
            >
              {isCreating && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              {isCreating ? 'Creando...' : 'Confirmar selección'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Diálogo de fallos */}
      <AlertDialog open={showFailureDialog} onOpenChange={setShowFailureDialog}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle className="flex items-center gap-2">
              <AlertCircle className="h-5 w-5 text-orange-500" />
              Algunos turnos no pudieron crearse
            </AlertDialogTitle>
            <AlertDialogDescription asChild>
              <div>
                <p className="mb-3">
                  Los siguientes horarios no pudieron ser agendados porque el doctor ya tiene un turno en ese Slot y horario:
                </p>
                <div className="bg-muted/50 p-3 rounded max-h-40 overflow-y-auto">
                  {failedSlots.map((slot, index) => (
                    <div key={index} className="text-sm py-1">
                      • {slot}
                    </div>
                  ))}
                </div>
              </div>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogAction onClick={handleFailureDialogClose}>
              Entendido
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog open={showEmailPrompt} onOpenChange={setShowEmailPrompt}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Turnos creados</AlertDialogTitle>
            <AlertDialogDescription>
              Se crearon {emailPromptCount} turnos para {emailPromptPatient ? formatPatientFullName(emailPromptPatient) : 'el paciente'}. ¿Quieres enviar los turnos futuros por email?
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel onClick={() => setShowEmailPrompt(false)}>Ahora no</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                setShowEmailPrompt(false);
                setShowUpcomingDialog(true);
              }}
            >
              Enviar por email
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <SendUpcomingAppointmentsDialog
        open={showUpcomingDialog}
        onOpenChange={setShowUpcomingDialog}
        patient={emailPromptPatient}
        appointments={emailPromptData || []}
      />

      <NewPatientDialogV2
        open={showNewPatientDialog}
        onOpenChange={setShowNewPatientDialog}
        onSuccess={(id, name) => {
          if (id && name) {
            setPatientId(id);
            setPatientSearch(name);
          }
          setShowNewPatientDialog(false);
          window.dispatchEvent(new Event('patientsUpdated'));
        }}
      />
    </>
  );
};