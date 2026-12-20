import type { SkillFileContent, SkillSummary } from "@klein/webui-api";
import { EmptyState, ErrorNotice, LoadingState } from "../../components/feedback";
import { fileCountLabel, SKILL_AUDIENCES, unavailableReason } from "./skill-labels";

interface SkillDetailProps {
  skill: SkillSummary;
  selectedPath: string;
  fileContent: SkillFileContent | null;
  fileLoading: boolean;
  fileError: string | null;
  onBack: () => void;
  onSelectFile: (path: string) => void;
  onRetryFile: () => void;
}

export function SkillDetail({
  skill,
  selectedPath,
  fileContent,
  fileLoading,
  fileError,
  onBack,
  onSelectFile,
  onRetryFile,
}: SkillDetailProps) {
  return (
    <div className="card overflow-hidden border border-base-300 bg-base-100">
      <div className="flex flex-col gap-3 border-b border-line p-3 sm:p-4">
        <BackLink onBack={onBack} />

        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="min-w-0">
            <h2 className="break-all font-mono text-[1rem] font-semibold text-ink">{skill.name}</h2>
            <p className="mt-1 text-[0.78rem] leading-relaxed text-ink-soft">{skill.description}</p>
          </div>
          <span className="badge badge-sm badge-ghost shrink-0">
            {fileCountLabel(skill.files.length)}
          </span>
        </div>

        <div className="flex flex-col gap-1">
          <span className="text-[0.65rem] font-medium uppercase tracking-wide text-ink-faint">
            Source
          </span>
          <code className="break-all rounded bg-surface-muted px-2 py-1 font-mono text-[0.7rem] text-ink-soft">
            {skill.source}
          </code>
        </div>

        <div className="flex flex-col gap-1.5">
          <span className="text-[0.65rem] font-medium uppercase tracking-wide text-ink-faint">
            Availability
          </span>
          <ul className="flex flex-col gap-1.5">
            {SKILL_AUDIENCES.map((audience) => {
              const available = skill.availability[audience.key];
              return (
                <li
                  className="flex items-start justify-between gap-3 border-b border-line/60 pb-1.5 last:border-b-0 last:pb-0"
                  key={audience.key}
                >
                  <span className="flex min-w-0 flex-col">
                    <span className="text-[0.78rem] text-ink">{audience.label}</span>
                    {!available && (
                      <span className="text-[0.68rem] text-ink-faint">
                        {unavailableReason(skill, audience.key)}
                      </span>
                    )}
                  </span>
                  <span
                    className={`badge badge-sm shrink-0 ${
                      available ? "badge-success badge-soft" : "badge-ghost"
                    }`}
                  >
                    {available ? "Available" : "Unavailable"}
                  </span>
                </li>
              );
            })}
          </ul>
        </div>
      </div>

      <div className="border-b border-line p-3">
        {skill.files.length === 0 ? (
          <p className="text-[0.72rem] text-ink-faint">No files</p>
        ) : (
          <div className="flex gap-1.5 overflow-x-auto pb-1">
            {skill.files.map((file) => (
              <button
                aria-pressed={file.path === selectedPath}
                className={`btn btn-sm min-h-10 shrink-0 font-mono normal-case ${
                  file.path === selectedPath ? "btn-primary" : ""
                }`}
                key={file.path}
                onClick={() => onSelectFile(file.path)}
                type="button"
              >
                {file.path}
              </button>
            ))}
          </div>
        )}
      </div>

      <div className="min-h-[12rem]">
        {fileLoading ? (
          <LoadingState label="Loading file…" />
        ) : fileError ? (
          <div className="p-3">
            <ErrorNotice message={fileError} onRetry={onRetryFile} />
          </div>
        ) : fileContent ? (
          <pre className="max-w-full overflow-x-auto whitespace-pre-wrap break-words p-3 font-mono text-[0.78rem] leading-6 text-ink">
            {fileContent.content}
          </pre>
        ) : (
          <EmptyState>Select a file</EmptyState>
        )}
      </div>

      <div className="border-t border-line p-3">
        <details>
          <summary className="cursor-pointer text-[0.78rem] font-medium text-ink">
            Prompt entry
          </summary>
          <pre className="mt-2 max-h-72 overflow-auto whitespace-pre-wrap break-words rounded bg-surface-muted p-2 font-mono text-[0.68rem] leading-relaxed text-ink-soft">
            {skill.promptEntry ?? "Not advertised to the model."}
          </pre>
        </details>
      </div>
    </div>
  );
}

export function BackLink({ onBack }: { onBack: () => void }) {
  return (
    <button
      className="btn btn-ghost btn-sm min-h-10 -ml-2 self-start lg:hidden"
      onClick={onBack}
      type="button"
    >
      <span aria-hidden="true">‹</span> Skills
    </button>
  );
}
