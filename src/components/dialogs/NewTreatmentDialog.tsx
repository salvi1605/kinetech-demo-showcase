import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import * as z from 'zod';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Form, FormControl, FormField, FormItem, FormLabel, FormMessage } from '@/components/ui/form';
import { TreatmentPractitionersField, type ClinicPractitioners } from '@/components/dialogs/TreatmentPractitionersField';
import { useToast } from '@/hooks/use-toast';
import { useApp } from '@/contexts/AppContext';
import { supabase } from '@/integrations/supabase/client';
import { addTreatmentPractitioners } from '@/utils/treatmentStorage';
import { saveErrorMessage } from '@/utils/saveErrors';

const schema = z.object({
  name: z.string().min(1, 'El nombre es requerido'),
  description: z.string().optional(),
  defaultDurationMinutes: z.coerce.number().min(5, 'Mínimo 5 minutos').max(480, 'Máximo 480 minutos'),
  maxConcurrent: z.coerce.number().min(1, 'Mínimo 1').max(10, 'Máximo 10'),
});

type FormValues = z.infer<typeof schema>;

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  clinicPractitioners: ClinicPractitioners;
}

export const NewTreatmentDialog = ({ open, onOpenChange, clinicPractitioners }: Props) => {
  const { state } = useApp();
  const { toast } = useToast();
  const [selectedPractitioners, setSelectedPractitioners] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);

  const form = useForm<FormValues>({
    resolver: zodResolver(schema),
    defaultValues: { name: '', description: '', defaultDurationMinutes: 30, maxConcurrent: 2 },
  });

  const togglePractitioner = (id: string) => {
    setSelectedPractitioners(prev =>
      prev.includes(id) ? prev.filter(p => p !== id) : [...prev, id]
    );
  };

  const onSubmit = async (data: FormValues) => {
    if (!state.currentClinicId) return;
    setSaving(true);

    try {
      // Insert treatment type
      const { data: tt, error: ttErr } = await supabase
        .from('treatment_types')
        .insert({
          clinic_id: state.currentClinicId,
          name: data.name,
          default_duration_minutes: data.defaultDurationMinutes,
          max_concurrent: data.maxConcurrent,
          description: data.description || null,
        })
        .select('id')
        .single();

      if (ttErr) throw ttErr;

      // El tratamiento ya existe: si fallan los vínculos se avisa y se cierra, para no crearlo dos veces
      let linksSaved = true;
      try {
        await addTreatmentPractitioners(state.currentClinicId, tt.id, selectedPractitioners);
      } catch (linkErr) {
        console.error('Error linking treatment practitioners:', linkErr);
        linksSaved = false;
      }

      if (linksSaved) {
        toast({ title: 'Tratamiento creado', description: `"${data.name}" se creó correctamente` });
      } else {
        toast({
          title: 'No se guardó todo el tratamiento',
          description: `"${data.name}" se creó, pero no se pudieron guardar sus profesionales. Ábrelo desde la lista, selecciónalos y guarda otra vez.`,
          variant: 'destructive',
        });
      }
      form.reset();
      setSelectedPractitioners([]);
      window.dispatchEvent(new Event('treatmentUpdated'));
      onOpenChange(false);
    } catch (err: any) {
      console.error(err);
      toast({ title: 'Error', description: saveErrorMessage(err, 'No se pudo crear el tratamiento. Inténtalo de nuevo.'), variant: 'destructive' });
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[500px] max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Nuevo Tratamiento</DialogTitle>
        </DialogHeader>
        <Form {...form}>
          <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-4">
            <FormField control={form.control} name="name" render={({ field }) => (
              <FormItem>
                <FormLabel>Nombre *</FormLabel>
                <FormControl><Input placeholder="Ej: FKT, Drenaje linfático..." {...field} /></FormControl>
                <FormMessage />
              </FormItem>
            )} />

            <FormField control={form.control} name="description" render={({ field }) => (
              <FormItem>
                <FormLabel>Descripción</FormLabel>
                <FormControl><Textarea rows={2} placeholder="Breve descripción del tratamiento..." {...field} /></FormControl>
                <FormMessage />
              </FormItem>
            )} />

            <FormField control={form.control} name="defaultDurationMinutes" render={({ field }) => (
              <FormItem>
                <FormLabel>Duración (min) *</FormLabel>
                <FormControl><Input type="number" min={5} max={480} {...field} /></FormControl>
                <FormMessage />
              </FormItem>
            )} />

            <FormField control={form.control} name="maxConcurrent" render={({ field }) => (
              <FormItem>
                <FormLabel>Pacientes simultáneos *</FormLabel>
                <FormControl><Input type="number" min={1} max={10} {...field} /></FormControl>
                {Number(field.value) === 1 && (
                  <p className="text-xs text-amber-600 font-medium">⚠ Exclusivo: el profesional no podrá atender otros pacientes en el mismo horario.</p>
                )}
                <FormMessage />
              </FormItem>
            )} />

            {/* Practitioners multi-select */}
            <TreatmentPractitionersField
              {...clinicPractitioners}
              selectedIds={selectedPractitioners}
              onToggle={togglePractitioner}
              emptySelectionHint="Si no seleccionas ninguno, todos los profesionales podrán realizar este tratamiento."
            />

            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>Cancelar</Button>
              <Button type="submit" disabled={saving}>{saving ? 'Guardando...' : 'Crear tratamiento'}</Button>
            </DialogFooter>
          </form>
        </Form>
      </DialogContent>
    </Dialog>
  );
};
