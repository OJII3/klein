import type { UserMemory, UserMemorySectionKey } from "@klein/webui-api";
import { formatCompactTimestamp } from "../../lib/format";
import { formatImpression, impressionLabel, impressionTone } from "./impression";

const USER_SECTIONS: readonly { key: UserMemorySectionKey; label: string }[] = [
  { key: "facts", label: "Facts" },
  { key: "history", label: "History" },
  { key: "inCommon", label: "In common" },
  { key: "strengthening", label: "Strengthening" },
  { key: "recent", label: "Recent" },
];

export function UserMemoryDetail({
  memory,
  userId,
  deleting,
  onDelete,
}: {
  memory: UserMemory;
  userId: string;
  deleting: boolean;
  onDelete: (userId: string) => void;
}) {
  const realName = [memory.lastName, memory.firstName].filter(Boolean).join(" ");

  return (
    <div className="flex min-w-0 flex-col">
      <header className="flex flex-wrap items-start justify-between gap-4 border-b border-line px-4 py-4">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-[1.05rem] font-semibold text-ink">{memory.displayName}</h2>
            {memory.nickname && (
              <span className="badge badge-ghost badge-sm">{memory.nickname}</span>
            )}
          </div>
          <p className="mt-1 truncate font-mono text-[0.64rem] text-ink-faint">
            @{memory.discordId}
          </p>
          <p className="mt-0.5 truncate font-mono text-[0.62rem] text-ink-faint">
            {realName || "No real name"} · Updated {formatCompactTimestamp(memory.updatedAt)}
          </p>
        </div>
        <div className="flex shrink-0 items-start gap-3">
          <ImpressionMeter value={memory.impression} />
          <button
            className="btn btn-error btn-soft btn-xs"
            disabled={deleting}
            onClick={() => {
              if (
                window.confirm(
                  `Delete user memory for "${memory.displayName}"?\nThis cannot be undone. A new memory will be created the next time this user speaks.`,
                )
              )
                onDelete(userId);
            }}
            type="button"
          >
            {deleting ? "Deleting…" : "Delete"}
          </button>
        </div>
      </header>

      <section className="border-b border-line px-4 py-4">
        <h3 className="text-[0.68rem] font-medium tracking-wide text-ink-faint">Summary</h3>
        <p className="mt-1.5 max-w-[60rem] text-[0.84rem] leading-6 break-words whitespace-pre-wrap text-ink-soft">
          {memory.summary || "—"}
        </p>
      </section>

      {USER_SECTIONS.map((section) => (
        <section className="border-b border-line px-4 py-4" key={section.key}>
          <h3 className="text-[0.68rem] font-medium tracking-wide text-ink-faint">
            {section.label}
          </h3>
          <p className="mt-1.5 max-w-[60rem] text-[0.82rem] leading-6 break-words whitespace-pre-wrap text-ink-soft">
            {memory[section.key]}
          </p>
        </section>
      ))}
    </div>
  );
}

function ImpressionMeter({ value }: { value: number }) {
  const width = Math.abs(value) / 2;
  return (
    <div className="flex w-40 shrink-0 flex-col gap-1">
      <div className="flex items-baseline justify-between">
        <span className="text-[0.62rem] text-ink-faint">Impression</span>
        <span className={`font-mono text-[0.72rem] font-medium ${impressionTone(value)}`}>
          {formatImpression(value)}
        </span>
      </div>
      <meter
        aria-label={`Impression ${value}`}
        className="sr-only"
        high={50}
        low={-50}
        max={100}
        min={-100}
        optimum={50}
        value={value}
      >
        {formatImpression(value)} ({impressionLabel(value)})
      </meter>
      <div aria-hidden="true" className="relative h-1.5 overflow-hidden rounded-full bg-base-300">
        <span className="absolute inset-y-0 left-1/2 w-px bg-line-strong" />
        <span
          className={`absolute inset-y-0 ${value >= 0 ? "left-1/2 bg-green" : "right-1/2 bg-red"}`}
          style={{ width: `${width}%` }}
        />
      </div>
      <span className="text-[0.6rem] text-ink-faint">{impressionLabel(value)}</span>
    </div>
  );
}
