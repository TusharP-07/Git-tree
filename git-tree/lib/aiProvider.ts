export const AI_MODEL = "gpt-6-luna";
export const OPENAI_RESPONSES_API_URL = "https://api.openai.com/v1/responses";

export function getAIKey(env: NodeJS.ProcessEnv = process.env): string | undefined {
  return env.GIT_TREE_OPENAI_API_KEY?.trim() || env.OPENAI_API_KEY?.trim() || undefined;
}

export function providerErrorMessage(status?: number, code?: string): string {
  if (code === "expired_secret_key") return "The server's OpenAI API key has expired. Ask the project administrator to replace it.";
  if (status === 401 || status === 403) return "OpenAI rejected the server's credentials. Ask the project administrator to check them.";
  if (code === "insufficient_quota") return "The AI provider quota is exhausted. Ask the project administrator to check billing and usage.";
  if (status === 429) return "The AI provider is busy or rate limited. Please try again later.";
  if (status === 404) return "The configured AI model is unavailable. Ask the project administrator to check model access.";
  return "AI could not generate a response. Please try again.";
}
