CREATE TABLE IF NOT EXISTS public.project_context (
  user_id text NOT NULL,
  repository_id text NOT NULL,
  version uuid NOT NULL DEFAULT gen_random_uuid(),
  documents jsonb NOT NULL CHECK (jsonb_typeof(documents) = 'array'
    AND jsonb_array_length(documents) <= 20 AND octet_length(documents::text) <= 1000000),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, repository_id)
);
ALTER TABLE public.project_context ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.project_context FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.project_context TO service_role;

alter table public.chat_history add column if not exists commit_sha text;
alter table public.chat_history enable row level security;
revoke all on public.chat_history from public, anon, authenticated;
grant insert, select, delete on public.chat_history to service_role;
create index if not exists chat_history_retention on public.chat_history(created_at);
-- Requires pg_cron enabled before applying. Includes legacy transcripts.
select cron.schedule('git-tree-history-expiry', '17 * * * *',
  $$delete from public.chat_history where created_at is null or created_at < now() - interval '30 days'$$);
