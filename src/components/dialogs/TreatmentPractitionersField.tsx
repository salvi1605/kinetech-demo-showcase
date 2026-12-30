import { Checkbox } from '@/components/ui/checkbox';
import { Label } from '@/components/ui/label';
import type { TreatmentPractitioner } from '@/hooks/useTreatments';

export interface ClinicPractitioners {
  practitioners: TreatmentPractitioner[];
  loading: boolean;
  /** La lista no se pudo cargar: no se sabe si la clínica tiene profesionales. */
  error: boolean;
}

interface Props extends ClinicPractitioners {
  selectedIds: string[];
  onToggle: (id: string) => void;
  emptySelectionHint: string;
}

/** Selección de los profesionales de la clínica que realizan un tratamiento. */
export const TreatmentPractitionersField = ({
  practitioners, loading, error, selectedIds, onToggle, emptySelectionHint,
}: Props) => (
  <div className="space-y-2">
    <Label>Profesionales que realizan este tratamiento</Label>
    <div className="border rounded-lg p-3 max-h-48 overflow-y-auto space-y-2">
      {error ? (
        <p role="alert" className="text-sm text-destructive">
          No se pudieron cargar los profesionales. Recarga la página para intentarlo de nuevo.
        </p>
      ) : loading ? (
        <p className="text-sm text-muted-foreground">Cargando profesionales...</p>
      ) : practitioners.length === 0 ? (
        <p className="text-sm text-muted-foreground">No hay profesionales configurados</p>
      ) : (
        practitioners.map(p => (
          <label key={p.id} className="flex items-center gap-2 cursor-pointer hover:bg-muted/50 p-1 rounded">
            <Checkbox checked={selectedIds.includes(p.id)} onCheckedChange={() => onToggle(p.id)} />
            <div className="w-3 h-3 rounded-full" style={{ backgroundColor: p.color || '#3b82f6' }} />
            <span className="text-sm">{p.display_name}</span>
          </label>
        ))
      )}
    </div>
    {!error && selectedIds.length === 0 && (
      <p className="text-xs text-muted-foreground">{emptySelectionHint}</p>
    )}
  </div>
);
