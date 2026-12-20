import { useCallback, useLayoutEffect, useState } from "preact/hooks";

import type {
  SkillDiagnostic,
  SkillFileContent,
  SkillSummary,
  SkillsReport,
} from "@klein/webui-api";
import { EmptyState, ErrorNotice, LoadingState } from "../../components/feedback";
import { Stat, StatStrip } from "../../components/stats";
import { ViewHeader } from "../../components/view-header";
import { BackLink, SkillDetail } from "./skill-detail";
import { SkillList } from "./skill-list";

interface SkillsViewProps {
  report: SkillsReport | null;
  error: string | null;
  selectedSkillName: string | null;
  selectedSkill: SkillSummary | null;
  selectedPath: string;
  fileContent: SkillFileContent | null;
  fileLoading: boolean;
  fileError: string | null;
  onSelectSkill: (name: string) => void;
  onBack: () => void;
  onSelectFile: (path: string) => void;
  onRetry: () => void;
  onRetryFile: () => void;
}

export function SkillsView(props: SkillsViewProps) {
  const {
    report,
    error,
    selectedSkillName,
    selectedSkill,
    selectedPath,
    fileContent,
    fileLoading,
    fileError,
    onSelectSkill,
    onBack,
    onSelectFile,
    onRetry,
    onRetryFile,
  } = props;
  const [scrollPosition, setScrollPosition] = useState(0);
  const [detailWasOpen, setDetailWasOpen] = useState(false);
  const totalFiles = report?.skills.reduce((sum, skill) => sum + skill.files.length, 0) ?? 0;

  const openSkill = useCallback(
    (name: string) => {
      setScrollPosition(window.scrollY);
      setDetailWasOpen(true);
      onSelectSkill(name);
      if (!isDesktop()) {
        window.scrollTo({ top: 0 });
      }
    },
    [onSelectSkill],
  );

  useLayoutEffect(() => {
    if (detailWasOpen && !selectedSkillName && !isDesktop()) {
      window.scrollTo({ top: scrollPosition });
      setDetailWasOpen(false);
    }
  }, [detailWasOpen, scrollPosition, selectedSkillName]);

  return (
    <section className="flex flex-col gap-4" aria-labelledby="skills-heading">
      <ViewHeader headingId="skills-heading" title="Skills">
        {report && (
          <div className={selectedSkillName ? "hidden lg:block" : ""}>
            <StatStrip>
              <Stat label="Skills" value={report.skills.length.toLocaleString("en-US")} />
              <Stat label="Files" value={totalFiles.toLocaleString("en-US")} />
            </StatStrip>
          </div>
        )}
      </ViewHeader>

      {error && <ErrorNotice message={error} onRetry={onRetry} />}
      {report && report.diagnostics.length > 0 && (
        <DiagnosticsBanner diagnostics={report.diagnostics} />
      )}

      {!report && !error ? (
        <div className="card border border-base-300 bg-base-100">
          <LoadingState />
        </div>
      ) : error && !report ? null : !report || !report.directoryExists ? (
        <div className="card border border-base-300 bg-base-100">
          <EmptyState>No skills directory found</EmptyState>
        </div>
      ) : report.skills.length === 0 ? (
        <div className="card border border-base-300 bg-base-100">
          <EmptyState>No skills found</EmptyState>
        </div>
      ) : (
        <div className="grid gap-4 lg:grid-cols-[20rem_minmax(0,1fr)] lg:items-start">
          <div
            className={`card overflow-hidden border border-base-300 bg-base-100 lg:sticky lg:top-[4.25rem] ${
              selectedSkillName ? "hidden lg:block" : ""
            }`}
          >
            <SkillList
              onSelect={openSkill}
              selectedSkillName={selectedSkillName}
              skills={report.skills}
            />
          </div>

          <div className={`min-w-0 ${selectedSkillName ? "" : "hidden lg:block"}`}>
            {selectedSkill ? (
              <SkillDetail
                fileContent={fileContent}
                fileError={fileError}
                fileLoading={fileLoading}
                onBack={onBack}
                onRetryFile={onRetryFile}
                onSelectFile={onSelectFile}
                selectedPath={selectedPath}
                skill={selectedSkill}
              />
            ) : selectedSkillName ? (
              <div className="card border border-base-300 bg-base-100">
                <div className="flex flex-col gap-1 p-3">
                  <BackLink onBack={onBack} />
                </div>
                <EmptyState>Skill not found</EmptyState>
              </div>
            ) : (
              <div className="card border border-base-300 bg-base-100">
                <EmptyState>Select a skill</EmptyState>
              </div>
            )}
          </div>
        </div>
      )}
    </section>
  );
}

function DiagnosticsBanner({ diagnostics }: { diagnostics: readonly SkillDiagnostic[] }) {
  return (
    <div className="alert alert-warning alert-soft items-start">
      <div className="flex min-w-0 flex-col gap-1">
        <p className="text-sm font-medium">Some skills could not be loaded</p>
        <ul className="list-disc space-y-0.5 pl-5 text-[0.75rem]">
          {diagnostics.map((diagnostic) => (
            <li key={`${diagnostic.path ?? ""}:${diagnostic.message}`}>
              {diagnostic.path && (
                <code className="mr-1 font-mono text-[0.7rem]">{diagnostic.path}</code>
              )}
              {diagnostic.message}
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}

function isDesktop(): boolean {
  return window.matchMedia("(min-width: 1024px)").matches;
}
