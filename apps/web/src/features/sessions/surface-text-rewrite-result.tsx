import type { SurfaceTextRewriteView } from "../../api";

export function SurfaceTextRewriteResult({ rewrite }: { rewrite: SurfaceTextRewriteView }) {
  return (
    <div className="mt-2 max-w-[60rem] overflow-hidden rounded-box border border-line">
      <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-line bg-surface-muted px-3 py-2">
        <span className="text-[0.7rem] font-medium text-ink-soft">Surface rewrite</span>
        <span className="font-mono text-[0.62rem] text-ink-faint">
          {rewrite.toolName} · {rewrite.model.provider}/{rewrite.model.modelId}
        </span>
      </div>
      <div className="space-y-2 p-3">
        {rewrite.rewrittenTexts.map((text) => (
          <p
            className="text-[0.82rem] leading-6 break-words whitespace-pre-wrap text-ink-soft"
            key={text}
          >
            {text}
          </p>
        ))}
      </div>
    </div>
  );
}
