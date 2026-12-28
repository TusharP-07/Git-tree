export interface GitTreeItem {
  path: string;
  type: "blob" | "tree";
  sha: string;
  size?: number;
  mode?: string;
}

export interface FileNodeData {
  label: string;
  fullPath: string;
  fileType: "blob" | "tree";
  extension: string;
  childCount?: number;
  expanded?: boolean;
  feature?: import("@/lib/dependencyFeatures").DependencyFeature;
  profile?: import("@/lib/featureMap").Profile;
  businessMatch?: boolean;
}

export interface SummaryResponse {
  summary: string;
}

export interface DependencyEdge {
  source: string;
  target: string;
  flow?: DataFlow;
}

export interface DataFlow {
  transport: "module" | "http" | "database" | "cache" | "auth" | "ai";
  format: string;
  detail: string;
  confidence: "inferred";
}
