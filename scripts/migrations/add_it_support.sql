CREATE TABLE IF NOT EXISTS public.it_devices (
  device_id text PRIMARY KEY,
  status text NOT NULL DEFAULT 'A_VERIFIER'
    CHECK (status IN ('A_VERIFIER', 'FONCTIONNEL', 'EN_PANNE', 'EN_REPARATION')),
  updated_at timestamp with time zone NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.it_support_tickets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  updated_at timestamp with time zone NOT NULL DEFAULT now(),
  agent_name text NOT NULL,
  device_id text,
  pointage_id text,
  subject text NOT NULL CHECK (char_length(btrim(subject)) BETWEEN 4 AND 120),
  description text NOT NULL CHECK (char_length(btrim(description)) BETWEEN 10 AND 4000),
  status text NOT NULL DEFAULT 'OUVERT'
    CHECK (status IN ('OUVERT', 'EN_COURS', 'RESOLU'))
);

ALTER TABLE public.it_support_tickets
  DROP CONSTRAINT IF EXISTS it_support_tickets_pointage_id_fkey;
ALTER TABLE public.it_support_tickets
  ALTER COLUMN pointage_id TYPE text USING pointage_id::text;

ALTER TABLE public.it_devices ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.it_support_tickets ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.it_devices FROM anon, authenticated;
REVOKE ALL ON TABLE public.it_support_tickets FROM anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON TABLE public.it_devices TO service_role;
GRANT SELECT, INSERT, UPDATE ON TABLE public.it_support_tickets TO service_role;
