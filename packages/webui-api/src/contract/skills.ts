export type SkillRequirement = "browser" | "coding";

export interface SkillFileSummary {
  readonly path: string;
  readonly size: number;
}

export interface SkillAvailability {
  readonly conversation: boolean;
  readonly ownerWorker: boolean;
  readonly linkedUserWorker: boolean;
}

export interface SkillSummary {
  readonly name: string;
  readonly description: string;
  readonly source: string;
  readonly files: SkillFileSummary[];
  readonly modelInvocable: boolean;
  readonly requirements: SkillRequirement[];
  readonly availability: SkillAvailability;
  readonly promptEntry: string | null;
}

export interface SkillDiagnostic {
  readonly type: "warning" | "error";
  readonly message: string;
  readonly path?: string;
}

export interface SkillsReport {
  readonly profile: string;
  readonly directory: string;
  readonly directoryExists: boolean;
  readonly skills: SkillSummary[];
  readonly diagnostics: SkillDiagnostic[];
}

export interface SkillFileContent {
  readonly path: string;
  readonly content: string;
}
