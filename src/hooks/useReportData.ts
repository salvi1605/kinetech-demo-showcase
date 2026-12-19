import { useQuery } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import { useApp } from '@/contexts/AppContext';
import { format, eachDayOfInterval, eachWeekOfInterval, startOfWeek, endOfWeek, eachMonthOfInterval, startOfMonth, endOfMonth } from 'date-fns';
import { es } from 'date-fns/locale';
import { calculateAppointmentBreakdown, calculatePractitionerPatients, calculateWaitlistReport, reportPeriodBounds } from '@/utils/reportMetrics';
import { fetchWaitlistOffersForReport } from '@/utils/waitlistStorage';
import { fetchAllRows } from '@/utils/fetchAllRows';
import { resolveAvailability } from '@/utils/availabilityResolver';
import { fetchResolverVersions } from '@/utils/availabilityVersionsStorage';

/** Parse 'YYYY-MM-DD' as local date (avoids UTC shift from new Date(string)) */
function parseLocalDate(dateStr: string): Date {
  const [y, m, d] = dateStr.split('-').map(Number);
  return new Date(y, m - 1, d);
}

interface ReportFilters {
  dateFrom: string; // YYYY-MM-DD
  dateTo: string;
  practitionerId?: string;
  groupBy?: 'day' | 'week' | 'month';
}

// ─── 1. Operational Report ───
export function useOperationalReport(filters: ReportFilters) {
  const { state } = useApp();
  const clinicId = state.currentClinicId;

  return useQuery({
    queryKey: ['report-operational', clinicId, filters],
    enabled: !!clinicId,
    queryFn: async () => {
      // Fetch appointments in range (paginated: the server caps each request at 1000 rows)
      const appointments = await fetchAllRows((from, to) => {
        let q = supabase
          .from('appointments')
          .select('id, date, start_time, status, practitioner_id, duration_minutes, is_charged')
          .eq('clinic_id', clinicId!)
          .gte('date', filters.dateFrom)
          .lte('date', filters.dateTo);

        if (filters.practitionerId) {
          q = q.eq('practitioner_id', filters.practitionerId);
        }

        return q.order('id').range(from, to);
      });

      // Fetch availability to estimate capacity
      // Horarios por versión: cada fecha usa el horario que regía ese día
      const versions = await fetchResolverVersions(clinicId!, filters.practitionerId || undefined);
      const versionPractitionerIds = Array.from(new Set(versions.map(v => v.practitionerId)));

      // Fetch schedule exceptions (closures, practitioner blocks)
      const { data: exceptions } = await supabase
        .from('schedule_exceptions')
        .select('date, practitioner_id, type, from_time, to_time')
        .eq('clinic_id', clinicId!)
        .gte('date', filters.dateFrom)
        .lte('date', filters.dateTo);

      // Fetch holidays to zero-out capacity on holiday dates
      const { data: holidays } = await supabase
        .from('holiday_calendar')
        .select('date')
        .or(`clinic_id.eq.${clinicId!},clinic_id.is.null`)
        .gte('date', filters.dateFrom)
        .lte('date', filters.dateTo);

      // Build a set of fully-closed dates (clinic-wide closures & holidays)
      const closedDates = new Set<string>();
      (holidays || []).forEach(h => closedDates.add(h.date));
      // Build per-practitioner closed dates
      const practitionerClosedDates = new Map<string, Set<string>>();
      (exceptions || []).forEach(ex => {
        if (!ex.practitioner_id) {
          // Clinic-wide closure
          closedDates.add(ex.date);
        } else {
          // Practitioner-specific block – full day if no time range or type=practitioner_block without times
          if (!practitionerClosedDates.has(ex.practitioner_id)) {
            practitionerClosedDates.set(ex.practitioner_id, new Set());
          }
          if (!ex.from_time && !ex.to_time) {
            practitionerClosedDates.get(ex.practitioner_id)!.add(ex.date);
          }
        }
      });

      // Capacity of one practitioner on one date = blocks × concurrent patients of the
      // schedule version in force that day
      const capacityOn = (practitionerId: string, dateStr: string) =>
        resolveAvailability(versions, practitionerId, dateStr).daySlots.reduce((sum, a) => {
          const blocks = Math.floor((timeToMinutes(a.to) - timeToMinutes(a.from)) / (a.slotMinutes || 30));
          return sum + blocks * (a.capacity || 1);
        }, 0);

      // Group by period
      const periods = filters.groupBy === 'month'
        ? eachMonthOfInterval({ start: parseLocalDate(filters.dateFrom), end: parseLocalDate(filters.dateTo) })
        : filters.groupBy === 'day'
          ? eachDayOfInterval({ start: parseLocalDate(filters.dateFrom), end: parseLocalDate(filters.dateTo) })
          : eachWeekOfInterval({ start: parseLocalDate(filters.dateFrom), end: parseLocalDate(filters.dateTo) }, { weekStartsOn: 1 });

      const rangeStart = parseLocalDate(filters.dateFrom);
      const rangeEnd = parseLocalDate(filters.dateTo);

      const data = periods.map(periodStart => {
        const rawStart = filters.groupBy === 'month' ? startOfMonth(periodStart) : filters.groupBy === 'day' ? periodStart : startOfWeek(periodStart, { weekStartsOn: 1 });
        const rawEnd = filters.groupBy === 'month' ? endOfMonth(periodStart) : filters.groupBy === 'day' ? periodStart : endOfWeek(periodStart, { weekStartsOn: 1 });
        // Clamp to filter range
        const pStart = rawStart < rangeStart ? rangeStart : rawStart;
        const pEnd = rawEnd > rangeEnd ? rangeEnd : rawEnd;
        const pStartStr = format(pStart, 'yyyy-MM-dd');
        const pEndStr = format(pEnd, 'yyyy-MM-dd');

        const periodAppts = (appointments || []).filter(a => a.date >= pStartStr && a.date <= pEndStr);
        const breakdown = calculateAppointmentBreakdown(periodAppts);

        // Estimate capacity: sum practitioner slots per day, excluding closed days
        let capacity = 0;
        const d = new Date(pStart);
        while (d <= pEnd) {
          const dateStr = format(d, 'yyyy-MM-dd');
          if (!closedDates.has(dateStr)) {
            // Sum slots for each practitioner that isn't individually blocked on this date
            versionPractitionerIds.forEach(practitionerId => {
              const practClosed = practitionerClosedDates.get(practitionerId);
              if (!practClosed || !practClosed.has(dateStr)) {
                capacity += capacityOn(practitionerId, dateStr);
              }
            });
          }
          d.setDate(d.getDate() + 1);
        }

        const label = filters.groupBy === 'month'
          ? format(pStart, 'MMM yyyy', { locale: es })
          : filters.groupBy === 'day'
            ? format(pStart, 'dd/MM', { locale: es })
            : format(pStart, 'dd/MM', { locale: es });

        return {
          label,
          capacity,
          booked: breakdown.totalBooked,
          completed: breakdown.completed,
          noShows: breakdown.noShows,
          noShowsCharged: breakdown.noShowsCharged,
          noShowsUncharged: breakdown.noShowsUncharged,
          scheduledFuture: breakdown.scheduledFuture,
          scheduledPending: breakdown.scheduledPending,
          occupancyPct: capacity > 0 ? Math.round((breakdown.totalBooked / capacity) * 100) : 0,
          noShowPct: breakdown.totalBooked > 0 ? Math.round((breakdown.noShows / breakdown.totalBooked) * 100) : 0,
          completionPct: breakdown.totalBooked > 0 ? Math.round((breakdown.completed / breakdown.totalBooked) * 100) : 0,
        };
      });

      const totals = data.reduce(
        (acc, d) => ({
          capacity: acc.capacity + d.capacity,
          booked: acc.booked + d.booked,
          completed: acc.completed + d.completed,
          noShows: acc.noShows + d.noShows,
          noShowsCharged: acc.noShowsCharged + d.noShowsCharged,
          noShowsUncharged: acc.noShowsUncharged + d.noShowsUncharged,
          scheduledFuture: acc.scheduledFuture + d.scheduledFuture,
          scheduledPending: acc.scheduledPending + d.scheduledPending,
        }),
        { capacity: 0, booked: 0, completed: 0, noShows: 0, noShowsCharged: 0, noShowsUncharged: 0, scheduledFuture: 0, scheduledPending: 0 }
      );

      return { periods: data, totals };
    },
  });
}

// ─── 2. Productivity Report ───
export function useProductivityReport(filters: ReportFilters) {
  const { state } = useApp();
  const clinicId = state.currentClinicId;

  return useQuery({
    queryKey: ['report-productivity', clinicId, filters],
    enabled: !!clinicId,
    queryFn: async () => {
      const appointments = await fetchAllRows((from, to) =>
        supabase
          .from('appointments')
          .select('id, date, start_time, status, practitioner_id, duration_minutes')
          .eq('clinic_id', clinicId!)
          .gte('date', filters.dateFrom)
          .lte('date', filters.dateTo)
          .order('id')
          .range(from, to),
      );

      const { data: practitioners, error: pErr } = await supabase
        .from('practitioners')
        .select('id, display_name, color')
        .eq('clinic_id', clinicId!)
        .eq('is_active', true);
      if (pErr) throw pErr;

      // Horarios por versión: cada fecha usa el horario que regía ese día
      const versions = await fetchResolverVersions(clinicId!);

      // Unique days in range per practitioner
      const practMap = new Map<string, {
        name: string;
        color: string;
        completed: number;
        noShows: number;
        cancelled: number;
        totalAppts: number;
        workDays: Set<string>;
        availableHours: number;
        effectiveMinutes: number;
      }>();

      (practitioners || []).forEach(p => {
        // Calc available hours: count weekdays in range with availability
        let availMinutes = 0;
        const d = new Date(parseLocalDate(filters.dateFrom));
        const endD = parseLocalDate(filters.dateTo);
        while (d <= endD) {
          resolveAvailability(versions, p.id, format(d, 'yyyy-MM-dd')).daySlots.forEach(a => {
            availMinutes += timeToMinutes(a.to) - timeToMinutes(a.from);
          });
          d.setDate(d.getDate() + 1);
        }

        practMap.set(p.id, {
          name: p.display_name,
          color: p.color || '#6366f1',
          completed: 0,
          noShows: 0,
          cancelled: 0,
          totalAppts: 0,
          workDays: new Set(),
          availableHours: Math.round(availMinutes / 60),
          effectiveMinutes: 0,
        });
      });

      (appointments || []).forEach(a => {
        const entry = practMap.get(a.practitioner_id);
        if (!entry) return;
        if (a.status !== 'cancelled') entry.totalAppts++;
        if (a.status === 'completed') {
          entry.completed++;
          entry.effectiveMinutes += a.duration_minutes;
          entry.workDays.add(a.date);
        }
        if (a.status === 'no_show') entry.noShows++;
        if (a.status === 'cancelled') entry.cancelled++;
      });

      return Array.from(practMap.values()).map(e => ({
        name: e.name,
        color: e.color,
        booked: e.totalAppts,
        completed: e.completed,
        noShows: e.noShows,
        cancelled: e.cancelled,
        noShowPct: e.totalAppts > 0 ? Math.round((e.noShows / e.totalAppts) * 100) : 0,
        avgPerDay: e.workDays.size > 0 ? +(e.completed / e.workDays.size).toFixed(1) : 0,
        effectiveHours: +(e.effectiveMinutes / 60).toFixed(1),
        availableHours: e.availableHours,
      }));
    },
  });
}

// ─── 3. Treatment Report ───
export function useTreatmentReport(filters: ReportFilters) {
  const { state } = useApp();
  const clinicId = state.currentClinicId;

  return useQuery({
    queryKey: ['report-treatment', clinicId, filters],
    enabled: !!clinicId,
    queryFn: async () => {
      const appointments = await fetchAllRows((from, to) => {
        let q = supabase
          .from('appointments')
          .select('id, date, status, treatment_type_id, practitioner_id')
          .eq('clinic_id', clinicId!)
          .gte('date', filters.dateFrom)
          .lte('date', filters.dateTo)
          .neq('status', 'cancelled');

        if (filters.practitionerId) {
          q = q.eq('practitioner_id', filters.practitionerId);
        }

        return q.order('id').range(from, to);
      });

      const { data: treatments, error: tErr } = await supabase
        .from('treatment_types')
        .select('id, name, color')
        .eq('clinic_id', clinicId!)
        .eq('is_active', true);
      if (tErr) throw tErr;

      const treatmentMap = new Map<string, { name: string; color: string; count: number; byMonth: Record<string, number> }>();
      (treatments || []).forEach(t => {
        treatmentMap.set(t.id, { name: t.name, color: t.color || '#8884d8', count: 0, byMonth: {} });
      });

      (appointments || []).forEach(a => {
        if (!a.treatment_type_id) return;
        const entry = treatmentMap.get(a.treatment_type_id);
        if (!entry) return;
        entry.count++;
        const month = a.date.substring(0, 7); // YYYY-MM
        entry.byMonth[month] = (entry.byMonth[month] || 0) + 1;
      });

      const byTreatment = Array.from(treatmentMap.values())
        .filter(t => t.count > 0)
        .sort((a, b) => b.count - a.count);

      // Build monthly stacked data
      const allMonths = new Set<string>();
      byTreatment.forEach(t => Object.keys(t.byMonth).forEach(m => allMonths.add(m)));
      const months = Array.from(allMonths).sort();

      const monthlyData = months.map(m => {
        const row: Record<string, string | number> = { month: m };
        byTreatment.forEach(t => {
          row[t.name] = t.byMonth[m] || 0;
        });
        return row;
      });

      return { byTreatment, monthlyData, treatmentNames: byTreatment.map(t => ({ name: t.name, color: t.color })) };
    },
  });
}

// ─── 4. Compliance Report ───
export function useComplianceReport(filters: ReportFilters) {
  const { state } = useApp();
  const clinicId = state.currentClinicId;

  return useQuery({
    queryKey: ['report-compliance', clinicId, filters],
    enabled: !!clinicId,
    queryFn: async () => {
      // Completed appointments
      const appointments = await fetchAllRows((from, to) =>
        supabase
          .from('appointments')
          .select('id, practitioner_id')
          .eq('clinic_id', clinicId!)
          .eq('status', 'completed')
          .gte('date', filters.dateFrom)
          .lte('date', filters.dateTo)
          .order('id')
          .range(from, to),
      );

      // Completed clinical notes (also paginated: one evolution per appointment)
      const notes = await fetchAllRows((from, to) =>
        supabase
          .from('patient_clinical_notes')
          .select('id, practitioner_id, body, is_completed')
          .eq('clinic_id', clinicId!)
          .eq('note_type', 'evolution')
          .gte('note_date', filters.dateFrom)
          .lte('note_date', filters.dateTo)
          .order('id')
          .range(from, to),
      );

      const { data: practitioners, error: pErr } = await supabase
        .from('practitioners')
        .select('id, display_name, color')
        .eq('clinic_id', clinicId!)
        .eq('is_active', true);
      if (pErr) throw pErr;

      const practMap = new Map<string, { name: string; color: string; completedAppts: number; completedNotes: number }>();
      (practitioners || []).forEach(p => {
        practMap.set(p.id, { name: p.display_name, color: p.color || '#6366f1', completedAppts: 0, completedNotes: 0 });
      });

      (appointments || []).forEach(a => {
        const e = practMap.get(a.practitioner_id);
        if (e) e.completedAppts++;
      });

      (notes || []).forEach(n => {
        if (!n.practitioner_id) return;
        const e = practMap.get(n.practitioner_id);
        if (!e) return;
        // Note is "completed" if body is non-empty and is_completed = true
        if (n.body && n.body.trim() !== '' && n.is_completed) {
          e.completedNotes++;
        }
      });

      return Array.from(practMap.values())
        .filter(e => e.completedAppts > 0)
        .map(e => ({
          ...e,
          compliancePct: e.completedAppts > 0 ? Math.round((e.completedNotes / e.completedAppts) * 100) : 0,
        }))
        .sort((a, b) => b.compliancePct - a.compliancePct);
    },
  });
}

// ─── 5. Practitioner Patients Report ───
export function usePractitionerPatientsReport(filters: ReportFilters) {
  const { state } = useApp();
  const clinicId = state.currentClinicId;

  return useQuery({
    queryKey: ['report-practitioner-patients', clinicId, filters.dateFrom, filters.dateTo, filters.practitionerId ?? null],
    enabled: !!clinicId,
    queryFn: async () => {
      const appointments = await fetchAllRows((from, to) => {
        let q = supabase
          .from('appointments')
          .select('id, patient_id, practitioner_id, treatment_type_id')
          .eq('clinic_id', clinicId!)
          .eq('status', 'completed')
          .gte('date', filters.dateFrom)
          .lte('date', filters.dateTo);
        if (filters.practitionerId) {
          q = q.eq('practitioner_id', filters.practitionerId);
        }
        return q.order('id').range(from, to);
      });

      // Catálogos completos (incluye inactivos) para nombrar turnos históricos
      const { data: practitioners, error: pErr } = await supabase
        .from('practitioners')
        .select('id, display_name, color, is_active')
        .eq('clinic_id', clinicId!);
      if (pErr) throw pErr;

      const { data: treatments, error: tErr } = await supabase
        .from('treatment_types')
        .select('id, name, color')
        .eq('clinic_id', clinicId!);
      if (tErr) throw tErr;

      return calculatePractitionerPatients(
        appointments,
        (practitioners || []).map(p => ({ id: p.id, name: p.display_name, color: p.color, is_active: p.is_active })),
        treatments || [],
      );
    },
  });
}

// ─── 6. Lista de espera ───
export function useWaitlistReport(filters: ReportFilters) {
  const { state } = useApp();
  const clinicId = state.currentClinicId;

  return useQuery({
    queryKey: ['report-waitlist', clinicId, filters.dateFrom, filters.dateTo, filters.practitionerId ?? null],
    enabled: !!clinicId && !!filters.dateFrom && !!filters.dateTo,
    queryFn: async () => {
      const offers = await fetchWaitlistOffersForReport({
        clinicId: clinicId!,
        ...reportPeriodBounds(filters.dateFrom, filters.dateTo),
        practitionerId: filters.practitionerId,
      });

      // Catálogo completo (incluye inactivos) para nombrar ofertas históricas
      const { data: practitioners, error } = await supabase
        .from('practitioners')
        .select('id, display_name, color, is_active')
        .eq('clinic_id', clinicId!);
      if (error) throw error;

      return calculateWaitlistReport(
        offers,
        (practitioners || []).map(p => ({ id: p.id, name: p.display_name, color: p.color, is_active: p.is_active })),
      );
    },
  });
}

// ─── Practitioners for filters ───
export function useReportPractitioners() {
  const { state } = useApp();
  const clinicId = state.currentClinicId;

  return useQuery({
    queryKey: ['report-practitioners', clinicId],
    enabled: !!clinicId,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('practitioners')
        .select('id, display_name')
        .eq('clinic_id', clinicId!)
        .eq('is_active', true)
        .order('display_name');
      if (error) throw error;
      return data || [];
    },
  });
}

function timeToMinutes(time: string): number {
  const [h, m] = time.split(':').map(Number);
  return h * 60 + (m || 0);
}
