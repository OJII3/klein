import type { ComponentChildren } from "preact";
import { useMemo, useState } from "preact/hooks";

import type { MemoryScopeSummary, UserMemorySummary } from "@klein/webui-api";

import { memoryScopeKey, type MemorySelection } from "../../api";
import { formatCompactTimestamp } from "../../lib/format";
import { formatImpression, impressionTone } from "./impression";

export function MemoryScopeList({
  guildNames,
  scopes,
  selectedScope,
  userMemoryEnabled,
  users,
  onSelect,
}: {
  guildNames: ReadonlyMap<string, string>;
  scopes: readonly MemoryScopeSummary[];
  selectedScope: MemorySelection | null;
  userMemoryEnabled: boolean;
  users: readonly UserMemorySummary[];
  onSelect: (scope: MemorySelection) => void;
}) {
  const [query, setQuery] = useState("");
  const normalizedQuery = query.trim().toLowerCase();

  const guilds = useMemo(
    () =>
      scopes
        .filter((summary) => summary.scope.type === "guild")
        .filter(
          (summary) =>
            !normalizedQuery ||
            `${summary.scope.guildId} ${guildNames.get(summary.scope.guildId) ?? ""} guild`
              .toLowerCase()
              .includes(normalizedQuery),
        ),
    [guildNames, normalizedQuery, scopes],
  );
  const filteredUsers = useMemo(
    () =>
      normalizedQuery
        ? users.filter((user) =>
            `${user.displayName} ${user.discordId} ${user.userId} ${user.summary}`
              .toLowerCase()
              .includes(normalizedQuery),
          )
        : users,
    [normalizedQuery, users],
  );

  return (
    <div className="card overflow-hidden border border-base-300 bg-base-100 lg:sticky lg:top-[4.25rem]">
      <div className="border-b border-line p-2.5">
        <input
          aria-label="Search memory"
          className="input input-sm w-full"
          onChange={(event) => {
            if (event.target instanceof HTMLInputElement) setQuery(event.target.value);
          }}
          placeholder="Filter by name or ID"
          type="search"
          value={query}
        />
      </div>

      <div className="max-h-72 overflow-y-auto lg:max-h-[calc(100vh-12rem)]">
        {scopes.length > 0 && (
          <ScopeGroup count={guilds.length} title="Guilds">
            {guilds.length === 0 ? (
              <p className="px-3 py-2 text-[0.68rem] text-ink-faint">No matches</p>
            ) : (
              guilds.map((summary) => (
                <ScopeItem
                  badge={`${summary.entryCount} entries`}
                  key={memoryScopeKey(summary.scope)}
                  meta={`Updated ${formatCompactTimestamp(summary.updatedAt ?? undefined)}`}
                  onClick={() => onSelect(summary.scope)}
                  selected={
                    selectedScope !== null &&
                    memoryScopeKey(selectedScope) === memoryScopeKey(summary.scope)
                  }
                  subtitle={summary.scope.guildId}
                  title={guildNames.get(summary.scope.guildId) ?? "Shared memory"}
                />
              ))
            )}
          </ScopeGroup>
        )}

        <ScopeGroup count={filteredUsers.length} title="Users">
          {!userMemoryEnabled ? (
            <p className="px-3 py-2 text-[0.68rem] text-ink-faint">User memory is disabled</p>
          ) : filteredUsers.length === 0 ? (
            <p className="px-3 py-2 text-[0.68rem] text-ink-faint">
              {users.length === 0 ? "No user memory yet" : "No matches"}
            </p>
          ) : (
            filteredUsers.map((user) => (
              <ScopeItem
                badge={formatImpression(user.impression)}
                badgeTone={impressionTone(user.impression)}
                key={user.userId}
                meta={`Updated ${formatCompactTimestamp(user.updatedAt)}`}
                onClick={() => onSelect({ type: "user", userId: user.userId })}
                selected={selectedScope?.type === "user" && selectedScope.userId === user.userId}
                subtitle={`@${user.discordId}`}
                title={user.displayName}
              />
            ))
          )}
        </ScopeGroup>
      </div>
    </div>
  );
}

function ScopeGroup({
  title,
  count,
  children,
}: {
  title: string;
  count?: number;
  children: ComponentChildren;
}) {
  return (
    <div className="border-b border-line last:border-b-0">
      <div className="flex items-center justify-between px-3 py-1.5">
        <span className="text-[0.66rem] font-medium tracking-wide text-ink-faint">{title}</span>
        {count !== undefined && (
          <span className="font-mono text-[0.6rem] text-ink-faint">{count}</span>
        )}
      </div>
      <div className="pb-1">{children}</div>
    </div>
  );
}

function ScopeItem({
  title,
  subtitle,
  badge,
  badgeTone = "text-ink-faint",
  meta,
  selected,
  onClick,
}: {
  title: string;
  subtitle?: string;
  badge: string;
  badgeTone?: string;
  meta: string;
  selected: boolean;
  onClick: () => void;
}) {
  return (
    <button
      aria-current={selected ? "true" : undefined}
      className={`flex w-full flex-col items-stretch gap-0.5 px-3 py-2 text-left transition-colors ${
        selected ? "bg-green-soft" : "hover:bg-base-200"
      }`}
      onClick={onClick}
      type="button"
    >
      <span className="flex items-baseline justify-between gap-2">
        <span
          className={`truncate text-[0.8rem] font-medium ${
            selected ? "text-green-strong" : "text-ink"
          }`}
        >
          {title}
        </span>
        <span className={`shrink-0 font-mono text-[0.62rem] ${badgeTone}`}>{badge}</span>
      </span>
      {subtitle && (
        <span className="truncate font-mono text-[0.62rem] text-ink-faint">{subtitle}</span>
      )}
      <span className="font-mono text-[0.62rem] text-ink-faint">{meta}</span>
    </button>
  );
}
