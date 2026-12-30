/// <reference types="bun" />
import { beforeEach, describe, expect, mock, spyOn, test } from 'bun:test';

let removeResult: any;
let listResult: any;
let recordResult: any;
let recordDeletes = 0;
mock.module('@/integrations/supabase/client', () => ({
  supabase: {
    storage: { from: () => ({ remove: async () => removeResult, list: async () => listResult }) },
    from: () => ({ delete: () => ({ eq: () => ({ select: async () => { recordDeletes++; return recordResult; } }) }) }),
  },
}));
const { DOCUMENT_FILE_NOT_DELETED, DOCUMENT_RECORD_NOT_DELETED, deletePatientDocument } = await import('./patientDocumentStorage');

const run = () => deletePatientDocument('d1', 'clinic/patient/1_estudio.pdf');

beforeEach(() => {
  removeResult = { data: [{ name: '1_estudio.pdf' }], error: null };
  listResult = { data: [], error: null };
  recordResult = { data: [{ id: 'd1' }], error: null };
  recordDeletes = 0;
  spyOn(console, 'error').mockImplementation(() => {});
});

describe('eliminar un documento del paciente', () => {
  test('borra el archivo y su registro', async () => {
    await run();
    expect(recordDeletes).toBe(1);
  });

  test('si el almacenamiento falla, avisa y conserva el registro', async () => {
    removeResult = { data: null, error: new Error('storage down') };
    await expect(run()).rejects.toThrow(DOCUMENT_FILE_NOT_DELETED);
    expect(recordDeletes).toBe(0);
  });

  test('si el almacenamiento no borró nada y el archivo sigue ahí, no lo da por eliminado', async () => {
    removeResult = { data: [], error: null };
    listResult = { data: [{ name: '1_estudio.pdf' }], error: null };
    await expect(run()).rejects.toThrow(DOCUMENT_FILE_NOT_DELETED);
    expect(recordDeletes).toBe(0);
  });

  test('si el archivo ya no estaba, completa el borrado del registro', async () => {
    removeResult = { data: [], error: null };
    await run();
    expect(recordDeletes).toBe(1);
  });

  test('si el registro no se borró, avisa en vez de mostrar éxito', async () => {
    recordResult = { data: [], error: null };
    await expect(run()).rejects.toThrow(DOCUMENT_RECORD_NOT_DELETED);
    recordResult = { data: null, error: { message: 'permission denied' } };
    await expect(run()).rejects.toThrow(DOCUMENT_RECORD_NOT_DELETED);
  });
});
