import { useMemo, useState } from 'react';
import { AlertCircle, Loader2, Save, X } from 'lucide-react';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import type { Patient } from '@/contexts/AppContext';
import { useClinicSettings, generateTimeSlots } from '@/hooks/useClinicSettings';
import { useTreatments } from '@/hooks/useTreatments';
import { cn } from '@/lib/utils';
import { formatPatientFullName, matchesPatientSearch } from '@/utils/formatters';
import {
  DUPLICATE_ENTRY_MESSAGE,
  WAITLIST_WEEKDAYS,
  hasActiveEntry,
  normalizeWeekdays,
  validatePreferredRange,
  type WaitlistEntry,
} from '@/utils/waitlist';
import {
  WaitlistDuplicateError,
  WaitlistEntryNotActiveError,
  createWaitlistEntry,
  updateWaitlistEntry,
} from '@/utils/waitlistStorage';

const NONE = 'none';
const NOTES_MAX = 500;

interface WaitlistEntryDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  clinicId: string;
  /** Profesionales que el usuario puede elegir. */
  practitioners: { id: string; name: string }[];
  /** El usuario solo opera su propia lista: el profesional queda fijo. */
  practitionerLocked: boolean;
  defaultPractitionerId: string;
  patients: Patient[];
  /** Anotaciones activas ya cargadas del profesional del panel, para avisar el duplicado antes de guardar. */
  activeEntries: WaitlistEntry[];
  /** Si viene, se editan la preferencia y las notas de esa anotación. */
  entry?: WaitlistEntry | null;
  createdBy: string | null;
  onSaved: (result: { mode: 'create' | 'edit'; patientName: string; practitionerId: string }) => void | Promise<void>;
}

export function WaitlistEntryDialog({
  open,
  onOpenChange,
  clinicId,
  practitioners,
  practitionerLocked,
  defaultPractitionerId,
  patients,
  activeEntries,
  entry,
  createdBy,
  onSaved,
}: WaitlistEntryDialogProps) {
  const isEdit = !!entry;
  const { settings } = useClinicSettings();
  const { treatments } = useTreatments();

  const [practitionerId, setPractitionerId] = useState(entry?.practitionerId ?? defaultPractitionerId);
  const [patientId, setPatientId] = useState<string | null>(entry?.patientId ?? null);
  const [patientSearch, setPatientSearch] = useState('');
  const [weekdays, setWeekdays] = useState<number[]>(entry?.preferredWeekdays ?? []);
  const [fromTime, setFromTime] = useState<string>(entry?.preferredFromTime ?? NONE);
  const [toTime, setToTime] = useState<string>(entry?.preferredToTime ?? NONE);
  const [treatmentTypeId, setTreatmentTypeId] = useState<string>(entry?.treatmentTypeId ?? NONE);
  const [notes, setNotes] = useState(entry?.notes ?? '');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const selectedPatient = patients.find(p => p.id === patientId);
  const selectedPatientName = entry?.patientName ?? (selectedPatient ? formatPatientFullName(selectedPatient) : '');

  const filteredPatients = useMemo(() => {
    const search = patientSearch.trim().toLowerCase();
    if (!search) return [];
    return patients
      .filter(p =>
        matchesPatientSearch(p, search) ||
        (p.phone ?? '').includes(search) ||
        (p.identificacion?.documentId ?? '').toLowerCase().includes(search))
      .slice(0, 6);
  }, [patients, patientSearch]);

  // Horas elegibles: la jornada de la clínica; si la anotación guarda otra hora, se conserva.
  const timeOptions = useMemo(() => {
    const base = settings
      ? generateTimeSlots(settings.workday_start, settings.workday_end, settings.min_slot_minutes)
      : generateTimeSlots('07:00', '21:00', 30);
    const extra = [entry?.preferredFromTime, entry?.preferredToTime].filter((t): t is string => !!t);
    return Array.from(new Set([...base, ...extra])).sort();
  }, [settings, entry]);

  // Tipos de turno: los activos del profesional (o todos si no tiene asignados), más el ya guardado.
  const treatmentOptions = useMemo(() => {
    const active = treatments.filter(t => t.is_active);
    const assigned = active.filter(t => t.practitioners.some(p => p.id === practitionerId));
    const list = assigned.length > 0 ? assigned : active;
    const saved = entry?.treatmentTypeId ? treatments.find(t => t.id === entry.treatmentTypeId) : undefined;
    return saved && !list.some(t => t.id === saved.id) ? [...list, saved] : list;
  }, [treatments, practitionerId, entry]);

  const toggleDay = (day: number) =>
    setWeekdays(prev => (prev.includes(day) ? prev.filter(d => d !== day) : [...prev, day]));

  const handlePractitionerChange = (value: string) => {
    setPractitionerId(value);
    // El tipo de turno elegido puede no corresponder al nuevo profesional.
    setTreatmentTypeId(NONE);
    setError(null);
  };

  const handleSubmit = async () => {
    setError(null);
    if (!practitionerId) return setError('Elige un profesional.');
    if (!patientId) return setError('Busca y elige un paciente de la clínica.');
    const from = fromTime === NONE ? null : fromTime;
    const to = toTime === NONE ? null : toTime;
    const rangeError = validatePreferredRange(from, to);
    if (rangeError) return setError(rangeError);
    if (!isEdit && hasActiveEntry(activeEntries, patientId, practitionerId)) return setError(DUPLICATE_ENTRY_MESSAGE);

    const values = {
      treatmentTypeId: treatmentTypeId === NONE ? null : treatmentTypeId,
      preferredWeekdays: normalizeWeekdays(weekdays),
      preferredFromTime: from,
      preferredToTime: to,
      notes: notes.trim() || null,
    };

    setSaving(true);
    try {
      if (entry) {
        await updateWaitlistEntry(entry.id, clinicId, values);
      } else {
        await createWaitlistEntry({ clinicId, patientId, practitionerId, createdBy, ...values });
      }
      await onSaved({ mode: entry ? 'edit' : 'create', patientName: selectedPatientName, practitionerId });
      onOpenChange(false);
    } catch (err) {
      if (err instanceof WaitlistDuplicateError || err instanceof WaitlistEntryNotActiveError) {
        setError(err.message);
      } else {
        console.error('Error saving waitlist entry:', err);
        setError('No se pudo guardar la anotación. Inténtalo de nuevo.');
      }
    } finally {
      setSaving(false);
    }
  };

  const practitionerName = practitioners.find(p => p.id === practitionerId)?.name ?? '';

  return (
    <Dialog open={open} onOpenChange={next => !saving && onOpenChange(next)}>
      <DialogContent className="max-w-lg max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{isEdit ? 'Editar anotación' : 'Anotar en lista de espera'}</DialogTitle>
          <DialogDescription>
            {isEdit
              ? 'Puedes cambiar la preferencia y las notas. El paciente conserva su lugar en la lista.'
              : 'El paciente queda al final de la lista de este profesional. La preferencia es opcional.'}
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          {/* Paciente */}
          <div className="space-y-2">
            <Label htmlFor="waitlist-patient">Paciente</Label>
            {patientId ? (
              <div className="flex items-center justify-between gap-2 rounded-md border px-3 py-2">
                <div className="min-w-0">
                  <p className="truncate text-sm font-medium">{selectedPatientName}</p>
                  {!isEdit && selectedPatient && !selectedPatient.email?.trim() && (
                    <p className="text-xs text-muted-foreground">
                      Sin email en su ficha. Puedes anotarlo igual; para recibir ofertas necesitará uno.
                    </p>
                  )}
                </div>
                {!isEdit && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => { setPatientId(null); setPatientSearch(''); setError(null); }}
                  >
                    Cambiar
                  </Button>
                )}
              </div>
            ) : (
              <>
                <Input
                  id="waitlist-patient"
                  placeholder="Buscar por nombre, DNI o teléfono..."
                  value={patientSearch}
                  onChange={e => setPatientSearch(e.target.value)}
                  autoComplete="off"
                />
                {patientSearch.trim() && (
                  <div className="max-h-44 overflow-y-auto rounded-lg border">
                    {filteredPatients.length > 0 ? (
                      filteredPatients.map(patient => (
                        <button
                          key={patient.id}
                          type="button"
                          className="w-full border-b p-3 text-left last:border-b-0 hover:bg-muted/50 focus:bg-muted/50 focus:outline-none"
                          onClick={() => { setPatientId(patient.id); setError(null); }}
                        >
                          <div className="font-medium">{formatPatientFullName(patient)}</div>
                          <div className="text-sm text-muted-foreground">
                            {patient.identificacion?.documentId ? `DNI: ${patient.identificacion.documentId}` : patient.phone}
                          </div>
                        </button>
                      ))
                    ) : (
                      <p className="p-3 text-center text-sm text-muted-foreground">
                        No se encontraron pacientes. Para anotar a alguien nuevo, créalo primero en Pacientes.
                      </p>
                    )}
                  </div>
                )}
              </>
            )}
          </div>

          {/* Profesional */}
          <div className="space-y-2">
            <Label htmlFor="waitlist-practitioner">Profesional</Label>
            {isEdit || practitionerLocked ? (
              <div id="waitlist-practitioner" className="rounded-md border bg-muted/40 px-3 py-2 text-sm">
                {practitionerName || 'Profesional'}
              </div>
            ) : (
              <Select value={practitionerId} onValueChange={handlePractitionerChange}>
                <SelectTrigger id="waitlist-practitioner">
                  <SelectValue placeholder="Elige un profesional" />
                </SelectTrigger>
                <SelectContent portal={false}>
                  {practitioners.map(p => (
                    <SelectItem key={p.id} value={p.id}>{p.name}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
          </div>

          {/* Días preferidos */}
          <div className="space-y-2">
            <Label id="waitlist-days-label">Días preferidos (opcional)</Label>
            <div role="group" aria-labelledby="waitlist-days-label" className="flex flex-wrap gap-2">
              {WAITLIST_WEEKDAYS.map(day => {
                const active = weekdays.includes(day.value);
                return (
                  <Button
                    key={day.value}
                    type="button"
                    variant={active ? 'default' : 'outline'}
                    aria-pressed={active}
                    aria-label={day.long}
                    onClick={() => toggleDay(day.value)}
                    className={cn('h-11 min-w-[52px] px-3')}
                  >
                    {day.short}
                  </Button>
                );
              })}
            </div>
            <p className="text-xs text-muted-foreground">Sin días marcados = cualquier día.</p>
          </div>

          {/* Franja preferida */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="space-y-2">
              <Label htmlFor="waitlist-from">Desde (opcional)</Label>
              <Select value={fromTime} onValueChange={setFromTime}>
                <SelectTrigger id="waitlist-from"><SelectValue /></SelectTrigger>
                <SelectContent portal={false} className="max-h-56">
                  <SelectItem value={NONE}>Sin preferencia</SelectItem>
                  {timeOptions.map(t => <SelectItem key={t} value={t}>{t}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-2">
              <Label htmlFor="waitlist-to">Hasta (opcional)</Label>
              <Select value={toTime} onValueChange={setToTime}>
                <SelectTrigger id="waitlist-to"><SelectValue /></SelectTrigger>
                <SelectContent portal={false} className="max-h-56">
                  <SelectItem value={NONE}>Sin preferencia</SelectItem>
                  {timeOptions.map(t => <SelectItem key={t} value={t}>{t}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
          </div>

          {/* Tipo de turno */}
          <div className="space-y-2">
            <Label htmlFor="waitlist-treatment">Tipo de turno (opcional)</Label>
            <Select value={treatmentTypeId} onValueChange={setTreatmentTypeId} key={`waitlist-treatment-${treatmentOptions.length}`}>
              <SelectTrigger id="waitlist-treatment"><SelectValue /></SelectTrigger>
              <SelectContent portal={false} className="max-h-56">
                <SelectItem value={NONE}>Cualquiera</SelectItem>
                {treatmentOptions.map(t => <SelectItem key={t.id} value={t.id}>{t.name}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>

          {/* Notas */}
          <div className="space-y-2">
            <Label htmlFor="waitlist-notes">Notas (opcional)</Label>
            <Textarea
              id="waitlist-notes"
              value={notes}
              maxLength={NOTES_MAX}
              rows={3}
              placeholder="Ej.: prefiere que lo llamen por la tarde"
              onChange={e => setNotes(e.target.value)}
            />
          </div>

          {error && (
            <Alert variant="destructive">
              <AlertCircle className="h-4 w-4" />
              <AlertDescription>{error}</AlertDescription>
            </Alert>
          )}
        </div>

        <DialogFooter className="gap-2 sm:gap-0">
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)} disabled={saving}>
            <X className="mr-2 h-4 w-4" />
            Cancelar
          </Button>
          <Button type="button" onClick={handleSubmit} disabled={saving}>
            {saving ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Save className="mr-2 h-4 w-4" />}
            {isEdit ? 'Guardar cambios' : 'Anotar'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
