import type { SurfaceTextRewriteView } from "@klein/webui-api";
import { TextComparison } from "./text-comparison";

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
          <TextComparison
            original={pair.originalText}
            originalLabel="Original"
            revised={pair.rewrittenText}
            revisedLabel="Rewritten"
          />
        </div>
      ))}
    </div>
  );
}
