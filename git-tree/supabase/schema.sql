-- Create a table to store chat history
CREATE TABLE IF NOT EXISTS chat_history (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner text NOT NULL,
  repo text NOT NULL,
  user_id text NOT NULL,
  messages jsonb NOT NULL,
  created_at timestamp with time zone DEFAULT now()
);

-- Chat history is written only by the server using the service-role key.
-- Do not expose one user's conversations through the public Supabase API.
ALTER TABLE chat_history ENABLE ROW LEVEL SECURITY;

-- Index for quickly retrieving history by repository and user
CREATE INDEX IF NOT EXISTS idx_chat_history_lookup ON chat_history (owner, repo, user_id);

-- Phase 2. Access through the authenticated Next.js route only.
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
