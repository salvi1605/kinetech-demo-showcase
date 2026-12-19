import { useMemo, useState } from 'react';
import { format } from 'date-fns';
import { es } from 'date-fns/locale';
import { AlertCircle, CalendarIcon, Loader2, Send, X } from 'lucide-react';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Calendar } from '@/components/ui/calendar';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Label } from '@/components/ui/label';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { useClinicSettings, generateTimeSlots } from '@/hooks/useClinicSettings';
import { useTreatments } from '@/hooks/useTreatments';
import { cn } from '@/lib/utils';
import { isPastDay, parseLocalDate, toISODate } from '@/utils/dateUtils';
import { summarizePreference, type WaitlistEntry } from '@/utils/waitlist';
import {
  OFFER_TTL_HOURS,
  offerDefaults,
  validateOfferBasics,
  validateOfferSlot,
  type OfferCandidate,
} from '@/utils/waitlistOffers';
import { WaitlistOfferError, expireWaitlistOffers, fetchOfferContext, offerWaitlistSlot } from '@/utils/waitlistStorage';

interface WaitlistOfferDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  clinicId: string;
  practitionerName: string;
  entry: WaitlistEntry;
  /** Se llama cuando la oferta quedó creada y el correo salió. */
  onOffered: (result: { expiresAt: string }) => void | Promise<void>;
  /** Se llama cuando algo cambió en la lista aunque la oferta no haya quedado vigente. */
  onListChanged: () => void | Promise<void>;
}

export function WaitlistOfferDialog({
  open,
  onOpenChange,
  clinicId,
  practitionerName,
  entry,
  onOffered,
  onListChanged,
}: WaitlistOfferDialogProps) {
  const { settings } = useClinicSettings();
  const { treatments } = useTreatments();
  const slotMinutes = settings?.min_slot_minutes ?? 30;
  const subSlotsPerBlock = Math.min(10, Math.max(1, settings?.sub_slots_per_block ?? 5));

  const [initial] = useState(() => offerDefaults(entry, new Date(), slotMinutes));
  const [date, setDate] = useState<string>(initial.date);
  const [dateOpen, setDateOpen] = useState(false);
  const [startTime, setStartTime] = useState<string>(initial.startTime);
  const [durationMinutes, setDurationMinutes] = useState<number>(initial.durationMinutes);
  const [treatmentTypeId, setTreatmentTypeId] = useState<string>(initial.treatmentTypeId);
  const [error, setError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);

  const timeOptions = useMemo(() => {
    const base = settings
      ? generateTimeSlots(settings.workday_start, settings.workday_end, settings.min_slot_minutes)
      : generateTimeSlots('07:00', '21:00', 30);
    return Array.from(new Set(initial.startTime ? [...base, initial.startTime] : base)).sort();
  }, [settings, initial.startTime]);

  const durationOptions = useMemo(
    () => Array.from(new Set([slotMinutes, slotMinutes * 2, slotMinutes * 3, slotMinutes * 4, durationMinutes])).sort((a, b) => a - b),
    [slotMinutes, durationMinutes],
  );

  // Tipos de turno: los activos del profesional (o todos si no tiene asignados), más el de la anotación.
  const treatmentOptions = useMemo(() => {
    const active = treatments.filter(t => t.is_active);
    const assigned = active.filter(t => t.practitioners.some(p => p.id === entry.practitionerId));
    const list = assigned.length > 0 ? assigned : active;
    const saved = entry.treatmentTypeId ? treatments.find(t => t.id === entry.treatmentTypeId) : undefined;
    return saved && !list.some(t => t.id === saved.id) ? [...list, saved] : list;
  }, [treatments, entry.practitionerId, entry.treatmentTypeId]);

  const handleSubmit = async () => {
    setError(null);
    const candidate: OfferCandidate = {
      entryStatus: entry.status,
      hasPendingOffer: !!entry.pendingOffer,
      patientVisible: entry.patientVisible,
      patientEmail: entry.patientEmail,
      patientEmailConsent: entry.patientEmailConsent,
      practitionerId: entry.practitionerId,
      date,
      startTime,
      durationMinutes,
      treatmentTypeId: treatmentTypeId || null,
    };
    const basics = validateOfferBasics(candidate, new Date());
    if (basics) return setError(basics);

    setSending(true);
    try {
      // Las ofertas vencidas dejan de ocupar lugar antes de calcular la capacidad.
      await expireWaitlistOffers(clinicId, entry.practitionerId);
      const context = await fetchOfferContext({
        clinicId,
        practitionerId: entry.practitionerId,
        date,
        startTime,
        subSlotsPerBlock,
      });
      const slotError = validateOfferSlot(candidate, context, new Date());
      if (slotError) {
        setError(slotError);
        await onListChanged();
        return;
      }

      const { expiresAt } = await offerWaitlistSlot({
        entryId: entry.id,
        date,
        startTime,
        durationMinutes,
        treatmentTypeId: treatmentTypeId || null,
      });
      await onOffered({ expiresAt });
      onOpenChange(false);
    } catch (err) {
      if (err instanceof WaitlistOfferError) {
        setError(err.message);
      } else {
        console.error('Error offering waitlist slot:', err);
        setError('No se pudo crear la oferta. Inténtalo de nuevo.');
      }
      await onListChanged();
    } finally {
      setSending(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={next => !sending && onOpenChange(next)}>
      <DialogContent className="max-w-lg max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Ofrecer un hueco</DialogTitle>
          <DialogDescription>
            Se enviará un correo a {entry.patientName} con el hueco de {practitionerName || 'este profesional'}. Tiene{' '}
            {OFFER_TTL_HOURS} horas para responder; el turno se crea recién cuando confirmes su respuesta.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          <div className="rounded-md border bg-muted/40 px-3 py-2 text-sm">
            <p className="font-medium">{entry.patientName}</p>
            <p className="text-muted-foreground">
              Prefiere:{' '}
              {summarizePreference({
                weekdays: entry.preferredWeekdays,
                fromTime: entry.preferredFromTime,
                toTime: entry.preferredToTime,
                treatmentName: entry.treatmentName,
              })}
            </p>
            <p className="text-muted-foreground">
              {entry.patientEmail ? `Email: ${entry.patientEmail}` : 'Sin email en su ficha'}
            </p>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="space-y-2">
              <Label htmlFor="offer-date">Fecha</Label>
              <Popover open={dateOpen} onOpenChange={setDateOpen}>
                <PopoverTrigger asChild>
                  <Button
                    id="offer-date"
                    type="button"
                    variant="outline"
                    className={cn('h-11 w-full justify-start font-normal', !date && 'text-muted-foreground')}
                  >
                    <CalendarIcon className="mr-2 h-4 w-4 shrink-0" />
                    {date ? format(parseLocalDate(date), "EEE dd/MM/yyyy", { locale: es }) : 'Elige una fecha'}
                  </Button>
                </PopoverTrigger>
                <PopoverContent className="w-auto p-0" align="start">
                  <Calendar
                    mode="single"
                    locale={es}
                    weekStartsOn={1}
                    selected={date ? parseLocalDate(date) : undefined}
                    defaultMonth={date ? parseLocalDate(date) : undefined}
                    onSelect={d => {
                      if (d) setDate(toISODate(d));
                      setDateOpen(false);
                      setError(null);
                    }}
                    disabled={d => isPastDay(toISODate(d))}
                    initialFocus
                    className="pointer-events-auto p-3"
                  />
                </PopoverContent>
              </Popover>
            </div>
            <div className="space-y-2">
              <Label htmlFor="offer-start">Hora de inicio</Label>
              <Select value={startTime} onValueChange={v => { setStartTime(v); setError(null); }}>
                <SelectTrigger id="offer-start" className="h-11"><SelectValue placeholder="Elige la hora" /></SelectTrigger>
                <SelectContent portal={false} className="max-h-56">
                  {timeOptions.map(t => <SelectItem key={t} value={t}>{t}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="space-y-2">
              <Label htmlFor="offer-duration">Duración</Label>
              <Select value={String(durationMinutes)} onValueChange={v => { setDurationMinutes(Number(v)); setError(null); }}>
                <SelectTrigger id="offer-duration" className="h-11"><SelectValue /></SelectTrigger>
                <SelectContent portal={false}>
                  {durationOptions.map(d => <SelectItem key={d} value={String(d)}>{d} min</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-2">
              <Label htmlFor="offer-treatment">Tipo de turno</Label>
              <Select
                value={treatmentTypeId}
                onValueChange={v => { setTreatmentTypeId(v); setError(null); }}
                key={`offer-treatment-${treatmentOptions.length}`}
              >
                <SelectTrigger id="offer-treatment" className="h-11"><SelectValue placeholder="Elige el tipo" /></SelectTrigger>
                <SelectContent portal={false} className="max-h-56">
                  {treatmentOptions.map(t => <SelectItem key={t.id} value={t.id}>{t.name}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
          </div>

          {error && (
            <Alert variant="destructive">
              <AlertCircle className="h-4 w-4" />
              <AlertDescription>{error}</AlertDescription>
            </Alert>
          )}
        </div>

        <DialogFooter className="gap-2 sm:gap-0">
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)} disabled={sending}>
            <X className="mr-2 h-4 w-4" />
            Cancelar
          </Button>
          <Button type="button" onClick={handleSubmit} disabled={sending}>
            {sending ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Send className="mr-2 h-4 w-4" />}
            Enviar oferta
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
