import type { ComponentChildren } from "preact";

import type { ProactivePreferenceView } from "@klein/webui-api";
import { EmptyState } from "../../components/feedback";
import { channelLabel, DELIVERY_LABELS, TOPIC_MODE_LABELS } from "./proactivity-labels";

export function PreferenceSection({
  channelNames,
  preferences,
}: {
  channelNames: ReadonlyMap<string, string>;
  preferences: readonly ProactivePreferenceView[];
}) {
  return (
    <section className="card overflow-hidden border border-base-300 bg-base-100">
      <div className="flex items-baseline justify-between gap-2 border-b border-line px-4 py-3">
        <h2 className="text-sm font-semibold text-ink">Preferences</h2>
        <span className="font-mono text-[0.68rem] text-ink-faint">
          {preferences.length.toLocaleString("en-US")} preferences
        </span>
      </div>

      {preferences.length === 0 ? (
        <EmptyState>No preferences yet</EmptyState>
      ) : (
        <div className="grid gap-3 p-3 md:grid-cols-2 xl:grid-cols-3">
          {preferences.map((preference) => (
            <PreferenceCard
              channelNames={channelNames}
              key={preference.key}
              preference={preference}
            />
          ))}
        </div>
      )}
    </section>
  );
}

function PreferenceCard({
  channelNames,
  preference,
}: {
  channelNames: ReadonlyMap<string, string>;
  preference: ProactivePreferenceView;
}) {
  const hasDelivery = Object.keys(preference.delivery).length > 0;
  const hasContent = hasDelivery || preference.topics.length > 0 || preference.notes.length > 0;

  return (
    <article className="rounded border border-line bg-surface-muted/60 p-3">
      <header className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <span className="badge badge-sm badge-ghost">
            {preference.scope === "user" ? "User" : "Channel"}
          </span>
          <span className="truncate text-[0.78rem] font-medium text-ink">
            {preference.scope === "channel" && preference.channelId
              ? channelLabel(channelNames, preference.channelId)
              : `User ${preference.userId ?? ""}`}
          </span>
        </div>
        <code className="font-mono text-[0.62rem] text-ink-faint">{preference.key}</code>
      </header>

      {!hasContent ? (
        <p className="mt-2 text-[0.7rem] text-ink-faint">Defaults only</p>
      ) : (
        <div className="mt-2 flex flex-col gap-2">
          {hasDelivery && (
            <PreferenceGroup title="Delivery">
              {preference.delivery.defaultMode && (
                <PreferenceLine
                  label="Default"
                  value={DELIVERY_LABELS[preference.delivery.defaultMode]}
                />
              )}
              {preference.delivery.quietHours && (
                <PreferenceLine
                  label="Quiet hours"
                  value={`${preference.delivery.quietHours.start}-${preference.delivery.quietHours.end}`}
                />
              )}
              {preference.delivery.digestAt && (
                <PreferenceLine label="Digest" value={preference.delivery.digestAt} />
              )}
              {preference.delivery.maxPerDay !== undefined && (
                <PreferenceLine label="Daily limit" value={`${preference.delivery.maxPerDay}`} />
              )}
            </PreferenceGroup>
          )}

          {preference.topics.length > 0 && (
            <PreferenceGroup title="Topics">
              {preference.topics.map((topic) => (
                <div className="flex flex-wrap items-baseline gap-1.5" key={topic.topic}>
                  <span className="text-[0.72rem] text-ink">{topic.topic}</span>
                  <span className="badge badge-xs badge-ghost">
                    {TOPIC_MODE_LABELS[topic.mode]}
                  </span>
                  {topic.until && (
                    <span className="text-[0.65rem] text-ink-faint">until {topic.until}</span>
                  )}
                </div>
              ))}
            </PreferenceGroup>
          )}

          {preference.notes.length > 0 && (
            <PreferenceGroup title="Notes">
              {preference.notes.map((note) => (
                <p className="text-[0.72rem] leading-snug text-ink-soft" key={note}>
                  {note}
                </p>
              ))}
            </PreferenceGroup>
          )}
        </div>
      )}
    </article>
  );
}

function PreferenceGroup({ children, title }: { children: ComponentChildren; title: string }) {
  return (
    <div>
      <h3 className="text-[0.63rem] font-medium tracking-wide text-ink-faint">{title}</h3>
      <div className="mt-0.5 flex flex-col gap-0.5">{children}</div>
    </div>
  );
}

function PreferenceLine({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-baseline justify-between gap-2 text-[0.72rem]">
      <span className="text-ink-soft">{label}</span>
      <span className="text-ink">{value}</span>
    </div>
  );
}
