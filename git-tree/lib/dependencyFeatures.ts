export const dependencyFeatureLabels = {
  authentication: "Authentication",
  authorization: "Authorization",
  data: "Data & persistence",
  ai: "AI features",
  github: "GitHub integration",
  api: "API layer",
  interface: "Interface",
  infrastructure: "Infrastructure",
  core: "Core logic",
} as const;

export type DependencyFeature = keyof typeof dependencyFeatureLabels;

const FEATURE_SIGNALS: Array<{ feature: DependencyFeature; pattern: RegExp }> = [
  { feature: "ai", pattern: /\bopenai\b|\banthropic\b|\bgemini\b|\blanguage model\b|\bstreamText\b|\bai-sdk\b/i },
  { feature: "github", pattern: /\bgithub\b|\boctokit\b|\bgithub\.com\b/i },
  { feature: "data", pattern: /\bsupabase\b|\bpostgres(?:ql)?\b|\bdatabase\b|\bprisma\b|\bmongo(?:db)?\b|\bredis\b|\bpersistence\b/i },
];

export function classifyDependencyFeature(path: string, content: string): DependencyFeature {
  const isExampleOrTest = /(?:^|\/)(?:docs|examples?|fixtures|tests?|__tests__)(?:\/|$)|(?:^|\/)test_|[.](?:test|spec)\./i.test(path);
  if (!isExampleOrTest) {
    const imports = content.split(/\r?\n/).filter((line) =>
      /^\s*(?:import\b|from\s+\S+\s+import\b|(?:const|let|var)\s+.*=\s*require\s*\()/.test(line)
    ).join("\n");
    const authorizationModule = /(?:^|\/)(?:authorization|authorisation|access[-_]control|rbac|\[\.\.\.authorize\])(?:\/|\.[^.\/]+$)/i;
    const authenticationModule = /(?:^|\/)(?:auth|authentication|oauth2?|login|sign[-_]?in|\[\.\.\.nextauth\])(?:\/|\.[^.\/]+$)/i;
    if (authorizationModule.test(path) || /["'](?:@casl\/ability|casbin|@casbin\/core)["']|^\s*(?:from|import)\s+casbin\b/m.test(imports)) {
      return "authorization";
    }
    if (authenticationModule.test(path) || /["'](?:next-auth(?:\/[^"']+)?|passport|better-auth(?:\/[^"']+)?|@auth\/core|@clerk\/nextjs)["']|^\s*(?:from|import)\s+(?:django\.contrib\.auth|flask_login|authlib)\b/m.test(imports)) {
      return "authentication";
    }
  }

  const source = `${path}\n${content}`;
  const matchedFeature = FEATURE_SIGNALS.find(({ pattern }) => pattern.test(source));
  if (matchedFeature) return matchedFeature.feature;

  if (/(^|\/)api(\/|$)|\/route\.[jt]sx?$/.test(path)) return "api";
  if (/(^|\/)(components?|pages?|app)(\/|$)|\.(jsx|tsx)$/.test(path)) return "interface";
  if (/(^|\/)(config|scripts?|infra|deploy|migrations?)(\/|$)|\.(config|setup)\.[jt]s$/.test(path)) return "infrastructure";

  return "core";
}
