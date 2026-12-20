export type HistoryKind = "commits" | "branches" | "tags" | "releases";

export interface HistoryEntry {
  id: string;
  ref: string;
  label: string;
  detail?: string;
  date?: string;
}

export interface HistoryPage {
  entries: HistoryEntry[];
  nextPage: number | null;
}

export interface TechnologyDeclaration {
  name: string;
  ecosystem: "npm" | "python";
  version: string;
  scope: "runtime" | "development" | "optional" | "peer" | "requirements";
  source: string;
}

export interface ConfigurationSignal {
  name: string;
  source: string;
}

export interface SnapshotOverview {
  commitSha: string;
  treeSha: string;
  treeTruncated: boolean;
  files: number;
  directories: number;
  languages: { name: string; files: number }[];
  declarations: TechnologyDeclaration[];
  configurations: ConfigurationSignal[];
  manifests: {
    total: number;
    analyzed: number;
    skipped: number;
    failed: number;
    limited: number;
  };
}
