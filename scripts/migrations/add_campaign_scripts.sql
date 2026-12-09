CREATE TABLE IF NOT EXISTS public.campaign_scripts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  campaign text NOT NULL CHECK (campaign IN ('UNADEV', 'APF')),
  title text NOT NULL CHECK (char_length(btrim(title)) BETWEEN 2 AND 120),
  file_name text NOT NULL,
  storage_path text NOT NULL UNIQUE,
  mime_type text NOT NULL CHECK (mime_type IN (
    'application/pdf',
    'application/msword',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
  )),
  size_bytes integer NOT NULL CHECK (size_bytes BETWEEN 1 AND 3145728),
  created_at timestamp with time zone NOT NULL DEFAULT now()
);

ALTER TABLE public.campaign_scripts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.campaign_scripts FROM anon, authenticated;
GRANT SELECT, INSERT, DELETE ON TABLE public.campaign_scripts TO service_role;

INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'campaign-scripts',
  'campaign-scripts',
  false,
  3145728,
  ARRAY[
    'application/pdf',
    'application/msword',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
  ]
)
ON CONFLICT (id) DO UPDATE SET
  public = false,
  file_size_limit = EXCLUDED.file_size_limit,
  allowed_mime_types = EXCLUDED.allowed_mime_types;
