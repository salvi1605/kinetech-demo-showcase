/// <reference types="bun" />
import { beforeEach, describe, expect, mock, spyOn, test } from 'bun:test';
import type { AvailabilityDay } from '@/components/practitioners/AvailabilityEditor';

type Op = { table: string; action: string; payload?: any; filters: string[]; returning: boolean };
let ops: Op[] = [];
let failOn: (op: Op) => boolean = () => false;
let savedRows: { id: string }[] = [{ id: 'x1' }];

mock.module('@/integrations/supabase/client', () => ({
  supabase: {
    from: (table: string) => {
      const op: Op = { table, action: 'select', filters: [], returning: false };
      ops.push(op);
      const result = () => {
        if (failOn(op)) return { data: null, error: { message: 'permission denied for table', code: 'XX000' } };
        if (table === 'availability_versions') return { data: [{ id: 'base-1' }], error: null };
        return { data: op.returning ? savedRows : null, error: null };
      };
      const b: any = {
        select: () => { op.returning = true; return b; },
        insert: (payload: any) => { op.action = 'insert'; op.payload = payload; return b; },
        update: (payload: any) => { op.action = 'update'; op.payload = payload; return b; },
        delete: () => { op.action = 'delete'; return b; },
        eq: (col: string, val: any) => { op.filters.push(`${col}=${val}`); return b; },
        in: (col: string, val: any[]) => { op.filters.push(`${col} in (${val.join(',')})`); return b; },
        is: () => b,
        order: () => b,
        limit: () => b,
        single: () => Promise.resolve(result()),
        then: (resolve: any, reject: any) => Promise.resolve(result()).then(resolve, reject),
      };
      return b;
    },
  },
}));

const { PRACTITIONER_NOT_SAVED, savePractitionerDetails, updatePractitioner } = await import('./practitionerStorage');
const { TREATMENT_NOT_SAVED, replaceTreatmentPractitioners, updateTreatment } = await import('./treatmentStorage');
const { EXCEPTION_NOT_DELETED, EXCEPTION_NOT_SAVED, deleteScheduleException, updateScheduleException } = await import('./scheduleExceptionStorage');
const { NO_PERMISSION_TO_SAVE, SaveError, saveErrorMessage } = await import('./saveErrors');

const availability: AvailabilityDay[] = [{ day: 'lun', active: true, capacity: 2, slots: [{ from: '08:00', to: '12:00' }] }];
const details = { clinicId: 'c1', practitionerId: 'x1', availability, treatmentIds: ['t1'] };

beforeEach(() => {
  ops = [];
  failOn = () => false;
  savedRows = [{ id: 'x1' }];
  spyOn(console, 'error').mockImplementation(() => {});
});

describe('editar o borrar confirma que la base guardó la fila', () => {
  const cases: [string, () => Promise<void>, string][] = [
    ['editar profesional', () => updatePractitioner('x1', { display_name: 'Ana' }), PRACTITIONER_NOT_SAVED],
    ['editar tratamiento', () => updateTreatment('x1', { name: 'RPG' }), TREATMENT_NOT_SAVED],
    ['editar excepción', () => updateScheduleException('x1', { reason: 'x' }), EXCEPTION_NOT_SAVED],
    ['borrar excepción', () => deleteScheduleException('x1'), EXCEPTION_NOT_DELETED],
  ];
  for (const [name, run, message] of cases) {
    test(`${name}: con la fila guardada, termina bien y solo toca esa fila`, async () => {
      await run();
      expect(ops).toHaveLength(1);
      expect(ops[0].filters).toEqual(['id=x1']);
    });
    test(`${name}: sin filas afectadas, falla en vez de mostrar éxito`, async () => {
      savedRows = [];
      await expect(run()).rejects.toThrow(message);
    });
    test(`${name}: un error de la base se propaga`, async () => {
      failOn = () => true;
      await expect(run()).rejects.toMatchObject({ code: 'XX000' });
    });
  }
});

describe('horarios y tratamientos del profesional', () => {
  test('todo guardado: no informa fallos', async () => {
    expect(await savePractitionerDetails(details)).toEqual([]);
  });

  const steps: [string, string, string, string][] = [
    ['borrar horarios', 'practitioner_availability', 'delete', 'los horarios'],
    ['insertar horarios', 'practitioner_availability', 'insert', 'los horarios'],
    ['borrar la versión base', 'availability_version_slots', 'delete', 'los horarios'],
    ['insertar la versión base', 'availability_version_slots', 'insert', 'los horarios'],
    ['borrar tratamientos', 'practitioner_treatments', 'delete', 'los tratamientos'],
    ['insertar tratamientos', 'practitioner_treatments', 'insert', 'los tratamientos'],
  ];
  for (const [name, table, action, label] of steps) {
    test(`si falla ${name}, informa «${label}»`, async () => {
      failOn = op => op.table === table && op.action === action;
      expect(await savePractitionerDetails(details) as string[]).toEqual([label]);
    });
  }

  test('sin horario cargado al crear, no toca los horarios', async () => {
    await savePractitionerDetails({ ...details, availability: null });
    expect(ops.every(o => o.table === 'practitioner_treatments')).toBe(true);
  });
});

describe('profesionales de un tratamiento', () => {
  test('si falla el borrado, avisa y no agrega vínculos', async () => {
    failOn = op => op.action === 'delete';
    await expect(replaceTreatmentPractitioners('c1', 't1', ['p1'], ['p1', 'p2'])).rejects.toMatchObject({ code: 'XX000' });
    expect(ops.some(o => o.action === 'insert')).toBe(false);
  });

  test('reemplaza solo activos y no reinserta un vínculo inactivo', async () => {
    await replaceTreatmentPractitioners('c1', 't1', ['p1', 'p3'], ['p1', 'p2']);
    const deletion = ops.find(o => o.action === 'delete');
    expect(deletion?.filters).toEqual(['treatment_type_id=t1', 'practitioner_id in (p1,p2)']);
    const inserted = ops.filter(o => o.action === 'insert').flatMap(o => o.payload.map((p: any) => p.practitioner_id));
    expect(inserted).toEqual(['p1']);
    expect(JSON.stringify(ops)).not.toContain('p3');
  });

  test('desmarcar un profesional activo quita su vínculo sin insertar nada', async () => {
    await replaceTreatmentPractitioners('c1', 't1', [], ['p1', 'p2']);
    expect(ops.find(o => o.action === 'delete')?.filters).toContain('practitioner_id in (p1,p2)');
    expect(ops.some(o => o.action === 'insert')).toBe(false);
  });

  test('si no hay profesionales activos, no toca los vínculos existentes', async () => {
    await replaceTreatmentPractitioners('c1', 't1', [], []);
    expect(ops).toEqual([]);
  });
});

describe('mensaje de error', () => {
  test('nunca muestra el texto técnico de la base', () => {
    expect(saveErrorMessage({ message: 'new row violates row-level security', code: '42501' }, 'Otro')).toBe(NO_PERMISSION_TO_SAVE);
    expect(saveErrorMessage(new Error('Failed to fetch'), 'No se pudo guardar')).toBe('No se pudo guardar');
    expect(saveErrorMessage(new SaveError('Mensaje propio'), 'Otro')).toBe('Mensaje propio');
  });
});
