-- Apply separately after the ingest change is deployed and old writers have stopped.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';

DROP TABLE IF EXISTS public.sced_system_lambda RESTRICT;

COMMIT;
