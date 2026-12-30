-- Pendiente de aprobación: la base es compartida con la app publicada.
-- Elimina create_clinic_onboarding, que solo devuelve error y ya no la llama ninguna pantalla.
DROP FUNCTION IF EXISTS public.create_clinic_onboarding(text, text, text, text);
