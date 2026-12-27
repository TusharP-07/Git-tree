export function allowedSource(path: string) {
  return path.length <= 500 && !/(?:^|\/)(?:\.|node_modules\/|vendor\/|dist\/|build\/|coverage\/|credentials?|secrets?|service[-_]?account|id_rsa|id_ed25519)|(?:^|[._-])(?:secret|credentials?|private[-_]?key|keystore|token)s?([._-]|$)|\.(?:pem|p12|pfx|key|der|crt|jks|sqlite|db|zip|pdf|docx|map|lock|log|bin|wasm|min\.js)$/i.test(path)
    && !/[\\\x00-\x1f]/.test(path) && path.split("/").every(Boolean);
}
export function redact(text: string) {
  return text.replace(/-----BEGIN [^-\n]*PRIVATE KEY-----[\s\S]*?(?:-----END [^-\n]*PRIVATE KEY-----|$)/gi,"[REDACTED]")
    .replace(/(?:gh[pousr]_|github_pat_|sk-|xox[baprs]-|AKIA|ASIA)[A-Za-z0-9_-]{10,}|eyJ[\w-]+\.[\w-]+\.[\w-]+|Bearer\s+[^\s"',]+/gi,"[REDACTED]")
    .replace(/(https?:\/\/|[a-z]+:\/\/)[^\s/@]+:[^\s/@]+@/gi,"$1[REDACTED]@")
    .replace(/(["']?[\w.-]{0,80}(?:password|passwd|secret|api[_-]?key|token|authorization)["']?\s*[:=]\s*)(?:"[^"\n]*"|'[^'\n]*'|[^\s,;]+)/gi,"$1[REDACTED]");
}
export function cleanMessages(input: unknown[]) {
  const result = [];
  for (const item of input) {
    if (!item || typeof item !== "object" || !("role" in item) || !("parts" in item) ||
        (item.role !== "user" && item.role !== "assistant") || !Array.isArray(item.parts) || !item.parts.length ||
        item.parts.some(p => p?.type !== "text" || typeof p.text !== "string")) return null;
    const text = redact(item.parts.map(p => p.text).join("")).trim();
    if (!text) return null;
    result.push({id:String(result.length),role:item.role,parts:[{type:"text",text}]});
  }
  return result.at(-1)?.role === "user" ? result : null;
}
