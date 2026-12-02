CREATE TABLE IF NOT EXISTS public.monthly_performance_reports (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    campaign text NOT NULL DEFAULT 'UNADEV',
    agent_name text NOT NULL,
    agent_key text NOT NULL,
    source_sheet text NOT NULL,
    period_start date NOT NULL,
    period_end date NOT NULL,
    period_label text NOT NULL,
    metrics jsonb NOT NULL DEFAULT '{}'::jsonb,
    source_file text NOT NULL,
    imported_at timestamp with time zone NOT NULL DEFAULT now()
);

ALTER TABLE public.monthly_performance_reports
    ADD COLUMN IF NOT EXISTS campaign text NOT NULL DEFAULT 'UNADEV';

DROP INDEX IF EXISTS public.monthly_performance_reports_agent_period_uq;

CREATE UNIQUE INDEX IF NOT EXISTS monthly_performance_reports_agent_period_uq
    ON public.monthly_performance_reports (campaign, agent_key, source_sheet, period_start, period_end);

ALTER TABLE public.monthly_performance_reports ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Public can read monthly performance reports" ON public.monthly_performance_reports;
CREATE POLICY "Public can read monthly performance reports"
    ON public.monthly_performance_reports
    FOR SELECT
    TO anon, authenticated
    USING (true);

GRANT SELECT ON TABLE public.monthly_performance_reports TO anon, authenticated;

INSERT INTO storage.buckets (id, name, public)
VALUES ('performance-reports', 'performance-reports', false)
ON CONFLICT (id) DO NOTHING;
