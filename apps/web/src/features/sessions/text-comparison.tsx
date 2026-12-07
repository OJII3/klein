import { diffText, type TextDiffPart } from "../../lib/text-diff";

export function TextComparison({
  original,
  revised,
  originalLabel,
  revisedLabel,
}: {
  original: string;
  revised: string;
  originalLabel: string;
  revisedLabel: string;
}) {
  const diff = diffText(original, revised);
  return (
    <div className="grid divide-y divide-line md:grid-cols-2 md:divide-x md:divide-y-0">
      <section className="min-w-0 p-3">
        <h4 className="text-[0.66rem] font-medium tracking-wide text-ink-faint uppercase">
          {originalLabel}
        </h4>
        <DiffText parts={diff.original} />
      </section>
      <section className="min-w-0 p-3">
        <h4 className="text-[0.66rem] font-medium tracking-wide text-ink-faint uppercase">
          {revisedLabel}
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
