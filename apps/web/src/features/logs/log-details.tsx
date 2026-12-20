import type { PinoViewerEvent } from "@klein/webui-api";
import { JsonValue } from "../../components/json-value";
import { formatTimestamp, levelLabel } from "../../lib/format";

export function LogDetails({ log }: { log: PinoViewerEvent }) {
  const attributes = Object.keys(log.attributes ?? {}).length > 0 ? log.attributes : null;

  return (
    <div className="flex flex-col gap-3">
      <p className="text-[0.82rem] leading-6 text-ink">{log.summary}</p>
      <dl className="flex flex-wrap gap-x-6 gap-y-1 text-[0.7rem]">
        <div className="flex gap-1.5">
          <dt className="text-ink-faint">ID</dt>
          <dd className="font-mono text-ink-soft">{log.id}</dd>
        </div>
        <div className="flex gap-1.5">
          <dt className="text-ink-faint">Level</dt>
          <dd className="font-mono text-ink-soft">{levelLabel(log.level)}</dd>
        </div>
        <div className="flex gap-1.5">
          <dt className="text-ink-faint">Event</dt>
          <dd className="font-mono text-ink-soft">{log.kind}</dd>
        </div>
        <div className="flex gap-1.5">
          <dt className="text-ink-faint">Time</dt>
          <dd className="font-mono text-ink-soft">{formatTimestamp(log.timestamp)}</dd>
        </div>
      </dl>
      {attributes ? (
        <JsonValue value={attributes} />
      ) : (
        <p className="text-sm text-ink-faint">No attributes</p>
      )}
    </div>
  );
}
