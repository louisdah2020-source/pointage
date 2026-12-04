CREATE OR REPLACE FUNCTION public.prevent_duplicate_daily_pointage()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(
    hashtext(NEW.iso_date::text),
    hashtext(lower(NEW.name))
  );

  IF EXISTS (
    SELECT 1
    FROM public.pointages
    WHERE iso_date = NEW.iso_date
      AND lower(name) = lower(NEW.name)
  ) THEN
    RAISE EXCEPTION 'Un pointage existe déjà pour cet agent à cette date.'
      USING ERRCODE = '23505';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trigger_prevent_duplicate_daily_pointage ON public.pointages;
CREATE TRIGGER trigger_prevent_duplicate_daily_pointage
BEFORE INSERT ON public.pointages
FOR EACH ROW EXECUTE FUNCTION public.prevent_duplicate_daily_pointage();
