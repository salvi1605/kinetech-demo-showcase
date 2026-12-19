import { supabase } from '@/integrations/supabase/client';

/**
 * Lectura del registro de recordatorios automáticos. Solo lectura: la app no
 * tiene permiso de escritura sobre `auto_reminder_log` y aquí no se intenta.
 * Siempre filtra por clínica; la base además solo lo muestra a admin/dueño.
 */

export const AUTO_REMINDER_LOG_PAGE_SIZE = 20;

export interface AutoReminderLogRow {
  id: string;
  created_at: string;
  result: string;
  reason: string | null;
  patient: {
    full_name: string | null;
    first_surname: string | null;
    second_surname: string | null;
    first_name: string | null;
    second_name: string | null;
  } | null;
  appointment: { date: string; start_time: string } | null;
}

export interface AutoReminderLogPage {
  rows: AutoReminderLogRow[];
  total: number;
}

export const pageRange = (page: number, pageSize = AUTO_REMINDER_LOG_PAGE_SIZE): [number, number] => {
  const safe = Number.isFinite(page) && page >= 1 ? Math.floor(page) : 1;
  return [(safe - 1) * pageSize, safe * pageSize - 1];
};

export const totalPages = (total: number, pageSize = AUTO_REMINDER_LOG_PAGE_SIZE): number =>
  Math.max(1, Math.ceil(total / pageSize));

export const fetchAutoReminderLog = async (clinicId: string, page: number): Promise<AutoReminderLogPage> => {
  const [from, to] = pageRange(page);
  const { data, error, count } = await supabase
    .from('auto_reminder_log')
    .select(
      'id, created_at, result, reason, patient:patients(full_name, first_surname, second_surname, first_name, second_name), appointment:appointments(date, start_time)',
      { count: 'exact' },
    )
    .eq('clinic_id', clinicId)
    .order('created_at', { ascending: false })
    .order('id', { ascending: false })
    .range(from, to);

  if (error) throw error;
  return { rows: (data ?? []) as unknown as AutoReminderLogRow[], total: count ?? 0 };
};
