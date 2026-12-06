import type { WorkerResultTranslationView } from "../../api";

export function WorkerResultTranslationComparison({
  translation,
}: {
  translation: WorkerResultTranslationView;
}) {
  return (
    <div className="mt-2 max-w-[60rem] overflow-hidden rounded-box border border-line">
      <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-line bg-surface-muted px-3 py-2">
        <span className="text-[0.7rem] font-medium text-ink-soft">Worker result translation</span>
        <span className="font-mono text-[0.62rem] text-ink-faint">
          {translation.workerId} · {translation.model.provider}/{translation.model.modelId}
        </span>
      </div>
      <div className="grid divide-y divide-line md:grid-cols-2 md:divide-x md:divide-y-0">
        <section className="min-w-0 p-3">
          <h4 className="text-[0.66rem] font-medium tracking-wide text-ink-faint uppercase">
            Original
          </h4>
          <p className="mt-1.5 text-[0.82rem] leading-6 break-words whitespace-pre-wrap text-ink-soft">
            {translation.originalText}
          </p>
        </section>
        <section className="min-w-0 p-3">
          <h4 className="text-[0.66rem] font-medium tracking-wide text-ink-faint uppercase">
            Translated
          </h4>
          <p className="mt-1.5 text-[0.82rem] leading-6 break-words whitespace-pre-wrap text-ink-soft">
            {translation.translatedText}
          </p>
        </section>
      </div>
    </div>
  );
}
