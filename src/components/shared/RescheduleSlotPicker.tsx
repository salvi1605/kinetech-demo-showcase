import { useState, useEffect } from 'react';
import { supabase } from '@/integrations/supabase/client';
import { fetchResolvedAvailability } from '@/utils/availabilityVersionsStorage';
import { useClinicSettings, generateTimeSlots, formatTimeShort } from '@/hooks/useClinicSettings';
import { Skeleton } from '@/components/ui/skeleton';
import { AlertTriangle, Ban } from 'lucide-react';
import { cn } from '@/lib/utils';

interface RescheduleSlotPickerProps {
  clinicId: string;
  practitionerId: string;
  date: string; // YYYY-MM-DD
  currentAppointmentId: string;
  selectedTime: string; // HH:mm
  selectedSubSlot?: number;
  onSelectSlot: (time: string, subSlot: number) => void;
}

interface SubSlotInfo {
  subSlot: number;
  appointmentId: string | null;
  isCurrent: boolean;
  isBlocked: boolean;
  isOutOfHours: boolean;
}

interface SlotInfo {
  time: string;
  subSlots: SubSlotInfo[];
}

interface PartialBlock {
  from: string;
  to: string;
}

const isTimeInBlock = (time: string, block: PartialBlock): boolean => {
  return time >= block.from && time < block.to;
};

export const RescheduleSlotPicker = ({
  clinicId,
  practitionerId,
  date,
  currentAppointmentId,
  selectedTime,
  selectedSubSlot,
  onSelectSlot,
}: RescheduleSlotPickerProps) => {
  const { settings, isLoading: settingsLoading } = useClinicSettings();
  const [slots, setSlots] = useState<SlotInfo[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [isDayBlocked, setIsDayBlocked] = useState(false);
  const [blockReason, setBlockReason] = useState('');
  const [noAvailability, setNoAvailability] = useState(false);

  useEffect(() => {
    if (!clinicId || !practitionerId || !date || settingsLoading || !settings) return;

    let cancelled = false;

    const fetchData = async () => {
      setIsLoading(true);
      setIsDayBlocked(false);
      setNoAvailability(false);

      const [aptsRes, excRes, availRes, extRes] = await Promise.all([
        supabase
          .from('appointments')
          .select('id, start_time, sub_slot, status, practitioner_id')
          .eq('clinic_id', clinicId)
          .eq('date', date)
          .neq('status', 'cancelled'),
        supabase
          .from('schedule_exceptions')
          .select('type, reason, practitioner_id, from_time, to_time')
          .eq('clinic_id', clinicId)
          .eq('date', date)
          .or(`practitioner_id.is.null,practitioner_id.eq.${practitionerId}`),
        // Horario vigente en esa fecha (versión fechada o plantilla base)
        fetchResolvedAvailability(clinicId, practitionerId, date)
          .then(r => ({
            data: r.daySlots.map(s => ({ from_time: s.from, to_time: s.to })),
            configured: r.configured,
          }))
          .catch(err => {
            console.error('Error resolving practitioner availability:', err);
            return { data: [] as { from_time: string; to_time: string }[], configured: false };
          }),
        supabase
          .from('schedule_exceptions')
          .select('from_time, to_time')
          .eq('clinic_id', clinicId)
          .eq('practitioner_id', practitionerId)
          .eq('date', date)
          .eq('type', 'extended_hours'),
      ]);



      if (cancelled) return;

      // Separate full-day blocks from partial blocks
      const exceptions = excRes.data || [];
      const partialBlocks: PartialBlock[] = [];

      const fullDayBlock = exceptions.find((e) => {
        if (e.type === 'clinic_closed') return true;
        if (
          e.type === 'practitioner_block' &&
          (e.practitioner_id === practitionerId || !e.practitioner_id)
        ) {
          // If it has from_time AND to_time, it's a partial block
          if (e.from_time && e.to_time) {
            partialBlocks.push({
              from: e.from_time.slice(0, 5),
              to: e.to_time.slice(0, 5),
            });
            return false;
          }
          // No times = full day block
          return true;
        }
        return false;
      });

      if (fullDayBlock) {
        setIsDayBlocked(true);
        setBlockReason(fullDayBlock.reason || 'Día bloqueado');
        setIsLoading(false);
        return;
      }

      // Check availability
      if (!availRes.data || availRes.data.length === 0) {
        setNoAvailability(true);
      }

      // Generate time slots: extend grid to cover practitioner's real range
      const clinicStart = formatTimeShort(settings.workday_start);
      const clinicEnd = formatTimeShort(settings.workday_end);
      const slotMinutes = settings.min_slot_minutes;
      const maxSubSlots = settings.sub_slots_per_block;

      const practitionerRanges = [
        ...(availRes.data || []),
        ...((extRes.data || []).filter((e) => e.from_time && e.to_time)),
      ].map((r) => ({
        from: formatTimeShort(r.from_time as string),
        to: formatTimeShort(r.to_time as string),
      }));

      const effectiveStart = practitionerRanges.reduce(
        (acc, r) => (r.from < acc ? r.from : acc),
        clinicStart
      );
      const effectiveEnd = practitionerRanges.reduce(
        (acc, r) => (r.to > acc ? r.to : acc),
        clinicEnd
      );

      const timeList = generateTimeSlots(effectiveStart, effectiveEnd, slotMinutes);


      // Build occupied map: time -> sub_slot -> appointmentId
      const occupiedMap = new Map<string, Map<number, string>>();
      aptsRes.data?.forEach((apt) => {
        const t = apt.start_time.slice(0, 5);
        if (!occupiedMap.has(t)) occupiedMap.set(t, new Map());
        occupiedMap.get(t)!.set(apt.sub_slot, apt.id);
      });

      // Build slot info
      // Incluir siempre hasta el cierre de la clínica (inclusive, igual que la agenda);
      // más allá solo si el profesional atiende en ese rango.
      // Si rige un horario en esa fecha (aunque no tenga horas ese día), todo lo que queda fuera
      // de sus franjas es «fuera de horario». Sin ningún horario cargado no se restringe.
      const hasRanges = practitionerRanges.length > 0 || availRes.configured;
      const slotInfos: SlotInfo[] = timeList.filter((t) => t <= clinicEnd || t < effectiveEnd).map((time) => {
        const isOutOfHours = hasRanges && !practitionerRanges.some((r) => time >= r.from && time < r.to);
        const occupied = occupiedMap.get(time) || new Map<number, string>();
        const isBlockedTime = partialBlocks.some((b) => isTimeInBlock(time, b));

        const subSlots: SubSlotInfo[] = Array.from({ length: maxSubSlots }, (_, i) => {
          const subSlot = i + 1;
          const aptId = occupied.get(subSlot) || null;
          return {
            subSlot,
            appointmentId: aptId,
            isCurrent: aptId === currentAppointmentId,
            isBlocked: isBlockedTime,
            isOutOfHours,
          };
        });
        return { time, subSlots };
      });

      setSlots(slotInfos);
      setIsLoading(false);
    };

    fetchData();
    return () => { cancelled = true; };
  }, [clinicId, practitionerId, date, settingsLoading, settings, currentAppointmentId]);

  if (settingsLoading || isLoading) {
    return (
      <div className="space-y-2">
        <p className="text-sm font-medium text-muted-foreground">Disponibilidad del día:</p>
        <div className="space-y-1">
          {Array.from({ length: 6 }).map((_, i) => (
            <Skeleton key={i} className="h-8 w-full" />
          ))}
        </div>
      </div>
    );
  }

  if (isDayBlocked) {
    return (
      <div className="space-y-2">
        <div className="rounded-lg border border-destructive/50 bg-destructive/10 p-3 flex items-center gap-2">
          <Ban className="h-4 w-4 text-destructive shrink-0" />
          <p className="text-sm text-destructive">
            Día bloqueado: {blockReason}
          </p>
        </div>
        <p className="text-xs text-muted-foreground">
          Puedes seleccionar otro profesional arriba para ver su disponibilidad.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-2">
      <p className="text-sm font-medium text-muted-foreground">Disponibilidad del día:</p>
      
      {noAvailability && (
        <div className="rounded-lg border border-yellow-300 bg-yellow-50 dark:bg-yellow-950/30 dark:border-yellow-700 p-2 flex items-center gap-2 mb-2">
          <AlertTriangle className="h-4 w-4 text-yellow-600 dark:text-yellow-400 shrink-0" />
          <p className="text-xs text-yellow-700 dark:text-yellow-300">
            Sin disponibilidad configurada para este día
          </p>
        </div>
      )}

      <div className="max-h-48 overflow-y-auto rounded-lg border bg-muted/20 p-2 space-y-1">
        {slots.map((slot) => {
          const isSelectedTime = slot.time === selectedTime;

          return (
            <div
              key={slot.time}
              className={cn(
                'flex items-center gap-2 rounded px-2 py-1 text-sm',
                isSelectedTime && 'bg-primary/10 ring-1 ring-primary'
              )}
            >
              <span className="w-12 font-mono text-xs text-muted-foreground shrink-0">
                {slot.time}
              </span>
              <div className="flex gap-1 flex-wrap">
                {slot.subSlots.map((sub) => {
                  if (sub.isCurrent) {
                    return (
                      <button
                        key={sub.subSlot}
                        type="button"
                        onClick={() => onSelectSlot(slot.time, sub.subSlot)}
                        className="h-6 min-w-[3.5rem] px-1 rounded text-xs font-medium border-2 border-primary bg-primary/20 text-primary cursor-pointer hover:bg-primary/30 transition-colors"
                      >
                        Actual
                      </button>
                    );
                  }
                  if (sub.isBlocked) {
                    return (
                      <div
                        key={sub.subSlot}
                        className="h-6 min-w-[3.5rem] px-1 rounded text-xs flex items-center justify-center bg-destructive/10 text-destructive border border-destructive/30"
                      >
                        Bloqueado
                      </div>
                    );
                  }
                  if (sub.isOutOfHours && !sub.appointmentId) {
                    return (
                      <div
                        key={sub.subSlot}
                        title="Fuera del horario del profesional"
                        className="h-6 min-w-[3.5rem] px-1 rounded text-[10px] flex items-center justify-center bg-muted/50 text-muted-foreground/70 border border-dashed border-muted-foreground/30"
                      >
                        Fuera de horario
                      </div>
                    );
                  }
                  if (sub.appointmentId) {
                    return (
                      <div
                        key={sub.subSlot}
                        className="h-6 min-w-[3.5rem] px-1 rounded text-xs flex items-center justify-center bg-muted text-muted-foreground"
                      >
                        Ocupado
                      </div>
                    );
                  }
                  const isSelected = slot.time === selectedTime && sub.subSlot === selectedSubSlot;
                  return (
                    <button
                      key={sub.subSlot}
                      type="button"
                      onClick={() => onSelectSlot(slot.time, sub.subSlot)}
                      className={
                        isSelected
                          ? "h-6 min-w-[3.5rem] px-1 rounded text-xs font-medium border-2 border-amber-500 bg-amber-100 dark:bg-amber-900/40 text-amber-700 dark:text-amber-300 cursor-pointer hover:bg-amber-200 dark:hover:bg-amber-900/60 transition-colors"
                          : "h-6 min-w-[3.5rem] px-1 rounded text-xs font-medium bg-green-100 dark:bg-green-900/40 text-green-700 dark:text-green-300 hover:bg-green-200 dark:hover:bg-green-900/60 cursor-pointer transition-colors"
                      }
                    >
                      {isSelected ? 'Nuevo' : 'Libre'}
                    </button>
                  );
                })}
              </div>
            </div>
          );
        })}
      </div>

      <p className="text-xs text-muted-foreground">
        Click en un slot libre para seleccionar esa hora
      </p>
    </div>
  );
};
