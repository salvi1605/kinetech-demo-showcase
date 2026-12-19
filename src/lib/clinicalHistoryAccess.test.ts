/// <reference types="bun" />
import { describe, expect, test } from 'bun:test';
import { canViewClinicalHistory } from './clinicalHistoryAccess';

describe('quién ve la historia clínica', () => {
  test('recepción no la ve', () => {
    expect(canViewClinicalHistory('receptionist')).toBe(false);
  });

  test('profesional, admin, dueño y super_admin la ven', () => {
    for (const role of ['health_pro', 'admin_clinic', 'tenant_owner', 'super_admin']) {
      expect(canViewClinicalHistory(role)).toBe(true);
    }
  });
});
