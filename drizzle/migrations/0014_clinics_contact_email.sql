-- Email propio de la clínica: casilla de respuesta de las ofertas de lista de espera.
-- Aditiva: columna opcional; las clínicas existentes quedan sin email (NULL).
-- Reversión: ALTER TABLE public.clinics DROP CONSTRAINT clinics_contact_email_format; ALTER TABLE public.clinics DROP COLUMN contact_email;
ALTER TABLE public.clinics ADD COLUMN contact_email text;

ALTER TABLE public.clinics
  ADD CONSTRAINT clinics_contact_email_format
  CHECK (
    contact_email IS NULL
    OR (char_length(contact_email) <= 320 AND contact_email ~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$')
  );

COMMENT ON COLUMN public.clinics.contact_email IS
  'Email propio de la clínica. Se usa como reply-to del correo de oferta de lista de espera; si es NULL, la respuesta va a quien hizo la oferta.';