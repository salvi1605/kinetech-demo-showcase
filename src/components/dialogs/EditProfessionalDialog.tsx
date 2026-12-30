import { useState, useEffect } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { useApp } from '@/contexts/AppContext';
import { toast } from '@/hooks/use-toast';
import type { Practitioner } from '@/contexts/AppContext';
import { PractitionerColorPickerModal } from '@/components/practitioners/PractitionerColorPickerModal';
import { PractitionerTreatmentEditor } from '@/components/practitioners/PractitionerTreatmentEditor';
import { PROFESSIONAL_COLORS } from '@/constants/paletteProfessional';
import { AvailabilityEditor, type AvailabilityDay, type DayKey } from '@/components/practitioners/AvailabilityEditor';
import { supabase } from '@/integrations/supabase/client';
import { dbAvailabilityToEditor } from '@/utils/availabilityHelpers';
import { Loader2 } from 'lucide-react';
import { fetchBaseTemplateRows } from '@/utils/availabilityVersionsStorage';
import { savePractitionerDetails, updatePractitioner } from '@/utils/practitionerStorage';
import { saveErrorMessage } from '@/utils/saveErrors';
import { useAvailableUsersForPractitioner } from '@/hooks/useAvailableUsersForPractitioner';

const professionalSchema = z.object({
  prefix: z.enum(['Dr.', 'Lic.', 'none']),
  firstName: z.string().min(1, 'El nombre es requerido').max(100),
  lastName: z.string().min(1, 'El apellido es requerido').max(100),
  displayName: z.string().max(100).optional(),
  mobile: z.string().optional(),
  email: z.string().email('Email inválido').optional().or(z.literal('')),
  specialty: z.string().min(1, 'La especialidad es requerida'),
  licenseId: z.string().optional(),
  color: z.string().regex(/^#[0-9A-Fa-f]{6}$/, 'Color inválido').optional(),
  status: z.enum(['active', 'inactive']),
  notes: z.string().optional(),
});

type ProfessionalFormData = z.infer<typeof professionalSchema>;

interface EditProfessionalDialogProps {
  professional: Practitioner;
  onClose: () => void;
}

// dbAvailabilityToEditor imported from availabilityHelpers

export const EditProfessionalDialog = ({ professional, onClose }: EditProfessionalDialogProps) => {
  const { state } = useApp();
  const [showColorPicker, setShowColorPicker] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isLoading, setIsLoading] = useState(true);
  // Si algo no se pudo leer, guardar reemplazaría lo que ya existe por una selección vacía
  const [loadError, setLoadError] = useState<string | null>(null);
  const [availability, setAvailability] = useState<AvailabilityDay[]>([]);
  const [selectedUserId, setSelectedUserId] = useState<string>('');
  const [currentLinkedUserName, setCurrentLinkedUserName] = useState<string | null>(null);
  const [selectedTreatmentIds, setSelectedTreatmentIds] = useState<string[]>([]);

  // Obtener usuarios disponibles para vincular (excluyendo el practitioner actual)
  const { users: availableUsers, loading: loadingUsers } = useAvailableUsersForPractitioner(
    state.currentClinicId,
    professional.id
  );

  // Obtener colores ya usados (excluyendo el del profesional actual)
  const usedColors = state.practitioners
    .filter(p => p.id !== professional.id)
    .map(p => p.color)
    .filter(Boolean) as string[];

  const {
    register,
    handleSubmit,
    setValue,
    watch,
    reset,
    formState: { errors },
  } = useForm<ProfessionalFormData>({
    resolver: zodResolver(professionalSchema),
    defaultValues: {
      prefix: 'none',
      firstName: '',
      lastName: '',
      displayName: '',
      mobile: '',
      email: '',
      specialty: '',
      licenseId: '',
      color: PROFESSIONAL_COLORS[0],
      status: 'active',
      notes: '',
    },
  });

  // Cargar datos del profesional desde la BD
  useEffect(() => {
    const loadPractitionerData = async () => {
      try {
        // Cargar datos del practitioner incluyendo user_id
        const { data: practitionerData, error: practError } = await supabase
          .from('practitioners')
          .select('*, users:user_id(id, full_name, email)')
          .eq('id', professional.id)
          .single();

        if (practError) throw practError;

        // Cargar disponibilidad y tratamientos en paralelo
        const [availRes, treatRes] = await Promise.all([
          // La plantilla actual es la versión base del profesional
          fetchBaseTemplateRows(practitionerData.clinic_id, professional.id).then(
            rows => ({ data: rows[professional.id] || [], error: null as unknown }),
            error => ({ data: null, error })
          ),
          supabase
            .from('practitioner_treatments')
            .select('treatment_type_id')
            .eq('practitioner_id', professional.id),
        ]);

        if (availRes.error) throw availRes.error;
        const availabilityData = availRes.data;

        // Set treatment assignments
        if (treatRes.error || !treatRes.data) {
          console.error('Error loading practitioner treatments:', treatRes.error);
          setLoadError('No se pudieron cargar los tratamientos de este profesional.');
        } else {
          setSelectedTreatmentIds(treatRes.data.map((r: any) => r.treatment_type_id));
        }

        // Configurar usuario vinculado si existe
        if (practitionerData.user_id) {
          setSelectedUserId(practitionerData.user_id);
          if (practitionerData.users) {
            setCurrentLinkedUserName(practitionerData.users.full_name);
          }
        }

        // Parsear nombre para extraer prefijo
        const displayName = practitionerData.display_name || '';
        const prefix = practitionerData.prefix as 'Dr.' | 'Lic.' | 'none' || 'none';
        
        // Intentar extraer nombre y apellido del display_name
        let firstName = '';
        let lastName = '';
        
        if (displayName) {
          const cleanName = displayName.replace(/^(Dr\.|Lic\.)\s*/, '').trim();
          const parts = cleanName.split(' ');
          if (parts.length >= 2) {
            lastName = parts.pop() || '';
            firstName = parts.join(' ');
          } else {
            firstName = cleanName;
          }
        }

        // Actualizar formulario
        reset({
          prefix: prefix !== null && ['Dr.', 'Lic.'].includes(prefix) ? prefix as 'Dr.' | 'Lic.' : 'none',
          firstName,
          lastName,
          displayName: practitionerData.display_name || '',
          mobile: practitionerData.phone || '',
          email: practitionerData.email || '',
          specialty: practitionerData.specialties?.[0] || '',
          licenseId: practitionerData.license_id || '',
          color: practitionerData.color || PROFESSIONAL_COLORS[0],
          status: practitionerData.is_active ? 'active' : 'inactive',
          notes: practitionerData.notes || '',
        });

        // Actualizar disponibilidad
        setAvailability(dbAvailabilityToEditor(availabilityData || []));
      } catch (error) {
        console.error('Error loading practitioner:', error);
        setLoadError('No se pudieron cargar los datos del profesional.');
      } finally {
        setIsLoading(false);
      }
    };

    loadPractitionerData();
  }, [professional.id, reset]);

  const prefix = watch('prefix');
  const status = watch('status');
  const currentColor = watch('color');

  const onSubmit = async (data: ProfessionalFormData) => {
    if (loadError) return;

    // Validar disponibilidad
    const activeDays = availability.filter(d => d.active);
    for (const day of activeDays) {
      for (const slot of day.slots) {
        if (slot.from >= slot.to) {
          toast({
            title: 'Error de validación',
            description: "Revisa los horarios: la hora de fin debe ser posterior a la de inicio",
            variant: 'destructive',
          });
          return;
        }
      }
      // Verificar solapamientos
      for (let i = 0; i < day.slots.length; i++) {
        for (let j = i + 1; j < day.slots.length; j++) {
          const a = day.slots[i];
          const b = day.slots[j];
          if ((a.from < b.to && a.to > b.from) || (b.from < a.to && b.to > a.from)) {
            toast({
              title: 'Error de validación',
              description: 'Los horarios no deben superponerse',
              variant: 'destructive',
            });
            return;
          }
        }
      }
    }

    if (!state.currentClinicId) {
      toast({
        title: 'Error',
        description: 'No hay clínica seleccionada',
        variant: 'destructive',
      });
      return;
    }

    setIsSubmitting(true);

    try {

      const displayName = data.displayName || 
        `${data.prefix !== 'none' ? data.prefix + ' ' : ''}${data.firstName} ${data.lastName}`.trim();

      // Actualizar practitioner (incluyendo user_id)
      await updatePractitioner(professional.id, {
        display_name: displayName,
        prefix: data.prefix !== 'none' ? data.prefix : null,
        specialties: [data.specialty],
        color: data.color || '#3b82f6',
        is_active: data.status === 'active',
        notes: data.notes || null,
        user_id: selectedUserId || null,
        phone: data.mobile || null,
        email: data.email || null,
        license_id: data.licenseId || null,
        updated_at: new Date().toISOString(),
      });

      // Horarios (plantilla actual y versión base) y tratamientos vinculados
      const failed = await savePractitionerDetails({
        clinicId: state.currentClinicId,
        practitionerId: professional.id,
        availability,
        treatmentIds: selectedTreatmentIds,
      });

      // Disparar evento para refrescar listas
      window.dispatchEvent(new Event('practitionerUpdated'));
      window.dispatchEvent(new Event('treatmentUpdated'));

      if (failed.length > 0) {
        // El diálogo queda abierto con lo elegido, para volver a guardar
        toast({
          title: 'No se guardaron todos los cambios',
          description: `No se pudieron guardar ${failed.join(' ni ')}. Vuelve a guardar para completarlo.`,
          variant: 'destructive',
        });
        return;
      }

      toast({
        title: 'Profesional actualizado',
        description: `${displayName} ha sido actualizado exitosamente`,
      });

      onClose();
    } catch (error: any) {
      console.error('Error updating practitioner:', error);
      toast({
        title: 'Error al actualizar profesional',
        description: saveErrorMessage(error, 'No se pudieron guardar los cambios. Inténtalo de nuevo.'),
        variant: 'destructive',
      });
    } finally {
      setIsSubmitting(false);
    }
  };

  if (isLoading) {
    return (
      <Dialog open onOpenChange={onClose}>
        <DialogContent className="max-w-3xl">
          <div className="flex items-center justify-center py-12">
            <Loader2 className="h-8 w-8 animate-spin text-muted-foreground" />
          </div>
        </DialogContent>
      </Dialog>
    );
  }

  return (
    <Dialog open onOpenChange={onClose}>
      <DialogContent className="max-w-3xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Editar Profesional</DialogTitle>
        </DialogHeader>

        {loadError && (
          <Alert variant="destructive">
            <AlertDescription>
              {loadError} Para no borrar lo que ya tiene cargado, no puedes guardar ahora. Cierra esta ventana y vuelve a abrirla para intentarlo de nuevo.
            </AlertDescription>
          </Alert>
        )}

        <form onSubmit={handleSubmit(onSubmit)} className="min-w-0 space-y-4">
          <Tabs defaultValue="identificacion" className="min-w-0">
            <TabsList className="mb-4 flex w-full justify-start overflow-x-auto sm:grid sm:grid-cols-5 sm:overflow-visible">
              <TabsTrigger value="identificacion" className="shrink-0 sm:min-w-0 sm:px-2 lg:px-3">Identificación</TabsTrigger>
              <TabsTrigger value="profesional" className="shrink-0 sm:min-w-0 sm:px-2 lg:px-3">Profesional</TabsTrigger>
              <TabsTrigger value="tratamientos" className="shrink-0 sm:min-w-0 sm:px-2 lg:px-3">Tratamientos</TabsTrigger>
              <TabsTrigger value="disponibilidad" className="shrink-0 sm:min-w-0 sm:px-2 lg:px-3">Disponibilidad</TabsTrigger>
              <TabsTrigger value="visibilidad" className="shrink-0 sm:min-w-0 sm:px-2 lg:px-3">Visibilidad</TabsTrigger>
            </TabsList>

            {/* Identificación */}
            <TabsContent value="identificacion" className="space-y-4">
              <div className="grid grid-cols-2 gap-4">
                <div className="space-y-2">
                  <Label htmlFor="firstName">Nombre *</Label>
                  <Input id="firstName" {...register('firstName')} />
                  {errors.firstName && (
                    <p className="text-sm text-destructive">{errors.firstName.message}</p>
                  )}
                </div>

                <div className="space-y-2">
                  <Label htmlFor="lastName">Apellido *</Label>
                  <Input id="lastName" {...register('lastName')} />
                  {errors.lastName && (
                    <p className="text-sm text-destructive">{errors.lastName.message}</p>
                  )}
                </div>
              </div>

              <div className="grid grid-cols-2 gap-4">
                <div className="space-y-2">
                  <Label htmlFor="prefix">Prefijo</Label>
                  <Select value={prefix} onValueChange={(val) => setValue('prefix', val as any)}>
                    <SelectTrigger id="prefix">
                      <SelectValue placeholder="Prefijo" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="none">Sin prefijo</SelectItem>
                      <SelectItem value="Dr.">Dr.</SelectItem>
                      <SelectItem value="Lic.">Lic.</SelectItem>
                    </SelectContent>
                  </Select>
                </div>

                <div className="space-y-2">
                  <Label htmlFor="displayName">Nombre para mostrar (opcional)</Label>
                  <Input id="displayName" {...register('displayName')} placeholder="Ej: Dra. Ana" />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-4">
                <div className="space-y-2">
                  <Label htmlFor="mobile">Teléfono Móvil</Label>
                  <Input id="mobile" type="tel" {...register('mobile')} />
                </div>

                <div className="space-y-2">
                  <Label htmlFor="email">E-mail</Label>
                  <Input id="email" type="email" {...register('email')} />
                  {errors.email && (
                    <p className="text-sm text-destructive">{errors.email.message}</p>
                  )}
                </div>
              </div>

              {/* Usuario asociado (login) */}
              <div className="space-y-2 pt-2 border-t">
                <Label htmlFor="linkedUser">Usuario asociado (login)</Label>
                <p className="text-xs text-muted-foreground mb-2">
                  Opcional. Vincula este profesional a un usuario de la clínica para que pueda iniciar sesión y ver su agenda.
                </p>
                {loadingUsers ? (
                  <p className="text-sm text-muted-foreground">Cargando usuarios...</p>
                ) : (
                  <Select
                    value={selectedUserId || '__none__'}
                    onValueChange={(val) => setSelectedUserId(val === '__none__' ? '' : val)}
                  >
                    <SelectTrigger id="linkedUser">
                      <SelectValue placeholder="Sin usuario vinculado" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="__none__">Sin usuario vinculado</SelectItem>
                      {/* Mostrar usuario actualmente vinculado si existe */}
                      {currentLinkedUserName && selectedUserId && (
                        <SelectItem key={selectedUserId} value={selectedUserId}>
                          {currentLinkedUserName} (actual)
                        </SelectItem>
                      )}
                      {availableUsers.map((user) => (
                        <SelectItem key={user.id} value={user.id}>
                          {user.full_name} ({user.email})
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                )}
              </div>
            </TabsContent>

            {/* Profesional */}
            <TabsContent value="profesional" className="space-y-4">
              <div className="space-y-2">
                <Label htmlFor="specialty">Especialidad *</Label>
                <Input id="specialty" {...register('specialty')} placeholder="Ej: Kinesiología Deportiva" />
                {errors.specialty && (
                  <p className="text-sm text-destructive">{errors.specialty.message}</p>
                )}
              </div>

              <div className="space-y-2">
                <Label htmlFor="licenseId">Matrícula / Colegiatura (opcional)</Label>
                <Input id="licenseId" {...register('licenseId')} />
              </div>

              <div className="space-y-2">
                <Label>Color para agenda</Label>
                <div className="flex items-center gap-3">
                  <div 
                    className="w-5 h-5 rounded-full border" 
                    style={{ backgroundColor: currentColor }} 
                  />
                  <Button 
                    type="button"
                    variant="outline" 
                    onClick={() => setShowColorPicker(true)}
                  >
                    Elegir color
                  </Button>
                </div>
              </div>
            </TabsContent>

            {/* Tratamientos */}
            <TabsContent value="tratamientos" className="space-y-4">
              <PractitionerTreatmentEditor
                selectedTreatmentIds={selectedTreatmentIds}
                onChange={setSelectedTreatmentIds}
              />
            </TabsContent>

            {/* Disponibilidad */}
            <TabsContent value="disponibilidad" className="space-y-4">
              <AvailabilityEditor value={availability} onChange={setAvailability} />
            </TabsContent>

            {/* Visibilidad */}
            <TabsContent value="visibilidad" className="space-y-4">
              <div className="space-y-2">
                <Label htmlFor="status">Estado</Label>
                <Select value={status} onValueChange={(val) => setValue('status', val as any)}>
                  <SelectTrigger id="status">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="active">Activo</SelectItem>
                    <SelectItem value="inactive">Inactivo</SelectItem>
                  </SelectContent>
                </Select>
              </div>

              <div className="space-y-2">
                <Label htmlFor="notes">Nota interna</Label>
                <Textarea
                  id="notes"
                  {...register('notes')}
                  placeholder="Notas internas sobre el profesional..."
                  rows={4}
                />
              </div>
            </TabsContent>
          </Tabs>

          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose} disabled={isSubmitting}>
              Cancelar
            </Button>
            <Button type="submit" disabled={isSubmitting || !!loadError}>
              {isSubmitting ? <><Loader2 className="mr-2 h-4 w-4 animate-spin" /> Guardando...</> : 'Guardar Cambios'}
            </Button>
          </DialogFooter>
        </form>

        <PractitionerColorPickerModal
          open={showColorPicker}
          initialColor={currentColor}
          usedColors={usedColors}
          onClose={() => setShowColorPicker(false)}
          onConfirm={(hex) => {
            setValue('color', hex);
            setShowColorPicker(false);
          }}
        />
      </DialogContent>
    </Dialog>
  );
};
