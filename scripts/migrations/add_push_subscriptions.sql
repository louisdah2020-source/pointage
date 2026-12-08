CREATE TABLE IF NOT EXISTS public.push_subscriptions (
    role text NOT NULL CHECK (role IN ('admin', 'it')),
    endpoint_hash text NOT NULL CHECK (length(endpoint_hash) = 64),
    endpoint text NOT NULL,
    subscription jsonb NOT NULL,
    created_at timestamp with time zone NOT NULL DEFAULT now(),
    updated_at timestamp with time zone NOT NULL DEFAULT now(),
    PRIMARY KEY (role, endpoint_hash)
);

ALTER TABLE public.push_subscriptions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.push_subscriptions FROM anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.push_subscriptions TO service_role;
