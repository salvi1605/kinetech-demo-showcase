-- REVERSIÓN del paso 3 de la lista de espera (flujo de oferta). SIN APLICAR.
-- Aplicar solo con aprobación explícita del dueño. No borra anotaciones ni ofertas.
DROP FUNCTION IF EXISTS public.waitlist_confirm_offer(uuid);
DROP FUNCTION IF EXISTS public.waitlist_resolve_offer(uuid, text);
DROP FUNCTION IF EXISTS public.waitlist_create_offer(uuid, date, time, integer, uuid);
DROP FUNCTION IF EXISTS public.waitlist_expire_offers(uuid, uuid);
-- El estado 'cancelled' solo se puede quitar si ninguna oferta lo usa:
-- UPDATE public.waitlist_offers SET status = 'expired' WHERE status = 'cancelled';  -- decidir antes
ALTER TABLE public.waitlist_offers DROP CONSTRAINT waitlist_offers_status_check;
ALTER TABLE public.waitlist_offers ADD CONSTRAINT waitlist_offers_status_check
  CHECK (status IN ('pending', 'confirmed', 'expired', 'rejected')) NOT VALID;
