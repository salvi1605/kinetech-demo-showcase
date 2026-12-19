-- REVERSIÓN de drizzle/migrations/0010_create_waitlist_tables.sql (lista de espera v1, paso 1).
-- SIN APLICAR. Borra las dos tablas nuevas y TODOS sus datos; no toca nada preexistente.
-- Aplicar solo con aprobación explícita del dueño.
DROP TABLE IF EXISTS public.waitlist_offers;
DROP TABLE IF EXISTS public.waitlist_entries; -- la secuencia queue_order cae con la tabla (OWNED BY)
DROP FUNCTION IF EXISTS public.fn_validate_waitlist_offer_consistency();
DROP FUNCTION IF EXISTS public.fn_validate_waitlist_entry_clinic_consistency();
DROP FUNCTION IF EXISTS public.set_waitlist_updated_at();
