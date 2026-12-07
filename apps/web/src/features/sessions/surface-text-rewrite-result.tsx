import type { SurfaceTextRewriteView } from "../../api";
import { diffText, type TextDiffPart } from "../../lib/text-diff";

export function SurfaceTextRewriteResult({ rewrite }: { rewrite: SurfaceTextRewriteView }) {
  const pairs = rewrite.originalTexts.map((originalText, index) => {
    const rewrittenText = rewrite.rewrittenTexts[index] ?? "";
    return {
      key: `${originalText}\u0000${rewrittenText}`,
      originalText,
      rewrittenText,
    };
  });

  return (
    <div className="mt-2 max-w-[60rem] overflow-hidden rounded-box border border-line">
      <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-line bg-surface-muted px-3 py-2">
        <span className="text-[0.7rem] font-medium text-ink-soft">Surface rewrite</span>
        <span className="font-mono text-[0.62rem] text-ink-faint">
          {rewrite.toolName} · {rewrite.model.provider}/{rewrite.model.modelId}
        </span>
      </div>
      {pairs.map((pair, index) => (
        <div className={index > 0 ? "border-t border-line" : undefined} key={pair.key}>
          {pairs.length > 1 && (
            <div className="border-b border-line px-3 py-1.5 font-mono text-[0.62rem] text-ink-faint">
              Text {index + 1}
            </div>
          )}
          <TextComparison originalText={pair.originalText} rewrittenText={pair.rewrittenText} />
        </div>
      ))}
    </div>
  );
}

function TextComparison({
  originalText,
  rewrittenText,
}: {
  originalText: string;
  rewrittenText: string;
}) {
  const diff = diffText(originalText, rewrittenText);
  return (
    <div className="grid divide-y divide-line md:grid-cols-2 md:divide-x md:divide-y-0">
      <section className="min-w-0 p-3">
        <h4 className="text-[0.66rem] font-medium tracking-wide text-ink-faint uppercase">
          Original
        </h4>
        <DiffText parts={diff.original} />
      </section>
      <section className="min-w-0 p-3">
        <h4 className="text-[0.66rem] font-medium tracking-wide text-ink-faint uppercase">
          Rewritten
        </h4>
        <DiffText parts={diff.rewritten} />
      </section>
    </div>
  );
}

function DiffText({ parts }: { parts: readonly TextDiffPart[] }) {
  return (
    <p className="mt-1.5 text-[0.82rem] leading-6 break-words whitespace-pre-wrap text-ink-soft">
      {parts.map((part) => {
        const key = `${part.kind}:${part.offset}`;
        if (part.kind === "equal") {
          return <span key={key}>{part.text}</span>;
        }
        if (part.kind === "removed") {
          return (
            <del className="rounded-[2px] bg-red-soft px-0.5 text-red" key={key}>
              {part.text}
            </del>
          );
        }
        return (
          <ins
            className="rounded-[2px] bg-green-soft px-0.5 text-green-strong no-underline"
            key={key}
          >
            {part.text}
          </ins>
        );
      })}
    </p>
  );
}
