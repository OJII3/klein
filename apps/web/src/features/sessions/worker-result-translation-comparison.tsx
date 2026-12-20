import type { WorkerResultTranslationView } from "@klein/webui-api";
import { TextComparison } from "./text-comparison";

export function WorkerResultTranslationComparison({
  translation,
}: {
  translation: WorkerResultTranslationView;
}) {
  const title =
    translation.source === "initiative"
      ? "Initiative result translation"
      : "Worker result translation";
  return (
    <div className="mt-2 max-w-[60rem] overflow-hidden rounded-box border border-line">
      <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-line bg-surface-muted px-3 py-2">
        <span className="text-[0.7rem] font-medium text-ink-soft">{title}</span>
        <span className="font-mono text-[0.62rem] text-ink-faint">
          {translation.workerId} · {translation.model.provider}/{translation.model.modelId}
        </span>
      </div>
      <TextComparison
        original={translation.originalText}
        originalLabel="Original"
        revised={translation.translatedText}
        revisedLabel="Translated"
      />
    </div>
  );
}
