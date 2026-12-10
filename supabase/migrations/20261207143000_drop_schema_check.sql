-- T-FND-3 made schema_check only to prove migrations run. Real tables do
-- that now, and PRD 00b says to remove it in SO-M1. No app code reads it.
drop table if exists public.schema_check;
