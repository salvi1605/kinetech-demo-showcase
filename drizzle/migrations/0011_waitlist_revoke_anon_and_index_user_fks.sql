REVOKE ALL ON public.waitlist_entries, public.waitlist_offers FROM anon;
REVOKE ALL ON SEQUENCE public.waitlist_entries_queue_order_seq FROM anon;

CREATE INDEX idx_waitlist_entries_created_by ON public.waitlist_entries (created_by);
CREATE INDEX idx_waitlist_offers_offered_by ON public.waitlist_offers (offered_by);
CREATE INDEX idx_waitlist_offers_resolved_by ON public.waitlist_offers (resolved_by);