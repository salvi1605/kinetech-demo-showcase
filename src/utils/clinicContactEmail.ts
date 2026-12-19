import * as z from 'zod';

// Email propio de la clínica (clinics.contact_email): casilla de respuesta de las ofertas
// de lista de espera. Es opcional; si queda vacío, la respuesta va a quien hizo la oferta.
// Mismo formato que exige la base de datos.
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export const CLINIC_EMAIL_INVALID = 'Escribe un email válido, por ejemplo recepcion@tuclinica.com';
export const CLINIC_EMAIL_TOO_LONG = 'El email no puede tener más de 320 caracteres';

export const clinicContactEmailSchema = z
  .string()
  .optional()
  .refine((value) => (value ?? '').trim().length <= 320, CLINIC_EMAIL_TOO_LONG)
  .refine((value) => {
    const email = (value ?? '').trim();
    return email === '' || EMAIL_RE.test(email);
  }, CLINIC_EMAIL_INVALID);

/** Valor que se guarda: sin espacios, o null si quedó vacío. */
export const normalizeClinicContactEmail = (value: string | null | undefined): string | null =>
  (value ?? '').trim() || null;
