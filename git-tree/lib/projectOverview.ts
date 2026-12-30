import type { GitTreeItem } from "@/types";
import { isSafeRepositoryPath } from "./validation";

export type Feature = { name: string; detail: string; paths: string[] };
export type Overview = {
  purpose: string;
  steps: string[];
  features: Feature[];
  stack: string[];
  start: string[];
};

const languages: Record<string, string> = {
  ts: "TypeScript", tsx: "TypeScript", js: "JavaScript", jsx: "JavaScript",
  py: "Python", rs: "Rust", rb: "Ruby", java: "Java", go: "Go", php: "PHP",
  cpp: "C++", cs: "C#", swift: "Swift", kt: "Kotlin", css: "CSS", html: "HTML",
  vue: "Vue", sql: "SQL", dart: "Dart", c: "C", sh: "Shell",
};
const roles: [RegExp, string, string][] = [
  [/auth|login|session/i, "Sign-in", "Handles accounts and sessions."],
  [/graph|tree|canvas/i, "Visualization", "Builds or displays connected items."],
  [/chat|summary|assistant/i, "Chat and summaries", "Contains conversation or summary logic."],
  [/search|filter/i, "Search and filters", "Helps narrow down results."],
  [/(^|\/)(api|routes?|controllers?)\//i, "API requests", "Handles requests to the server."],
  [/(^|\/)(db|models?|database|migrations?|schema)\b/i, "Data storage", "Defines how data is organized."],
  [/components?\/|\.tsx$|\.jsx$|\.vue$/i, "User interface", "Draws the screens and controls."],
  [/test|spec/i, "Tests", "Checks that the project works as expected."],
];
const entry = /(^|\/)(main|app|index|page|server|cli|__main__)\.[^.]+$/i;
export const readme = /(^|\/)readme(?:\.(?:md|rst|txt|mdx))?$/i;
export const manifest = /(^|\/)package\.json$/i;

export function outline(paths: string[], docs = "", pkg = ""): Overview {
  const counts = new Map<string, number>();
  const source = paths.filter(path => {
    const ext = path.split(".").pop()?.toLowerCase() ?? "";
    if (!Object.hasOwn(languages, ext)) return false;
    const name = languages[ext];
    counts.set(name, (counts.get(name) ?? 0) + 1);
    return true;
  });
  const stack = [...counts].sort((a,b) => b[1]-a[1]).slice(0,4).map(([name]) => name);
  let description = "";
  try {
    const data = JSON.parse(pkg || "{}");
    if (typeof data.description === "string") description = data.description.trim().slice(0,320);
    const dependencies = { ...data.dependencies, ...data.devDependencies };
    for (const [key,name] of Object.entries({next:"Next.js",react:"React",express:"Express",vite:"Vite",vue:"Vue","@supabase/supabase-js":"Supabase",tailwindcss:"Tailwind CSS"})) {
      if (dependencies[key] && !stack.includes(name)) stack.push(name);
    }
  } catch { /* A malformed manifest should not hide the tree. */ }
  const intro = docs.replace(/^\s*---\r?\n[\s\S]*?\n---\r?\n/, "")
    .replace(/~~~[\s\S]*?~~~|\x60{3}[\s\S]*?\x60{3}|<!--[\s\S]*?-->/g,"")
    .split(/\r?\n\s*\r?\n/).map(p => p.split(/\r?\n/).filter(line => line.replace(/!?\[[^\]]*\]\([^)]+\)/g,"").replace(/[\s·|•:-]/g,"").length > 0 && !/^\s*(#|!|\[!|<|[-*>|]|https?:)/.test(line)).join(" ")
      .replace(/\[([^\]]+)\]\([^)]+\)/g,"$1").replace(/[*_\x60]/g,"").trim())
    .find(p => p.length > 28 && !/^(npm |yarn |pip |git |pnpm )/.test(p));
  const start = [...new Set([paths.find(p => readme.test(p)), ...source.filter(p => entry.test(p)), paths.find(p => manifest.test(p)), source[0], paths[0]])]
    .filter((p): p is string => !!p).slice(0,4);
  const features: Feature[] = [];
  for (const [pattern,name,detail] of roles) {
    // Match leaf names and exact folder names, not a shared repository prefix.
    const matches = source.filter(path => {
      const segments = path.split("/");
      const leaf = segments.pop() ?? "";
      if (pattern.test(leaf)) return true;
      return segments.some(segment => {
        const match = pattern.exec(segment);
        return match ? match[0] === segment : pattern.test("/" + segment + "/");
      });
    }).slice(0,4);
    if (matches.length) features.push({ name, detail, paths: matches });
  }
  const steps = start.slice(0,3).map(path => {
    if (readme.test(path)) return "Read " + path + " for the project’s goals and setup.";
    if (manifest.test(path)) return "Check " + path + " for scripts and dependencies.";
    return "Follow the imports in " + path + " to see what it uses.";
  });
  return { purpose: intro?.slice(0,360) || description || (source.length
    ? "The tree contains " + source.length + " source files, mainly " + stack[0] + ". The project’s purpose isn’t clear from filenames alone."
    : "No project description was found in the available files."), steps, features: features.slice(0,6), stack: stack.slice(0,8), start };
}

// Allow nested projects while bounding paths used for feature focus.
export function candidates(tree: GitTreeItem[]) {
  return tree.filter(item => item.type === "blob" && item.mode !== "120000" &&
    item.path.split("/").length <= 12 && isSafeRepositoryPath(item.path) &&
    !/(^|\/)(\.|node_modules\/|vendor\/|coverage\/|build\/|dist\/)|secret|credential|\.min\.|lock\.json|\.pem$/i.test(item.path))
    .sort((a,b) => a.path.split("/").length - b.path.split("/").length);
}

export function focusPaths(paths: string[]) {
  const visible = new Set<string>();
  for (const path of paths) {
    const parts = path.split("/");
    for (let i=1; i<=parts.length; i++) visible.add(parts.slice(0,i).join("/"));
  }
  return { direct: new Set(paths), visible };
}
