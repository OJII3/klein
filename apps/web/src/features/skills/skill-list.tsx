import type { SkillSummary } from "@klein/webui-api";
import { fileCountLabel, groupKeyFor, SKILL_GROUPS } from "./skill-labels";

export function SkillList({
  skills,
  selectedSkillName,
  onSelect,
}: {
  skills: readonly SkillSummary[];
  selectedSkillName: string | null;
  onSelect: (name: string) => void;
}) {
  return (
    <div className="flex flex-col">
      {SKILL_GROUPS.map((group) => {
        const groupSkills = skills.filter((skill) => groupKeyFor(skill) === group.key);
        if (groupSkills.length === 0) return null;

        return (
          <section className="border-b border-line last:border-b-0" key={group.key}>
            <h2 className="flex items-center justify-between px-3 py-2 text-[0.7rem] font-medium text-ink-faint">
              {group.title}
              <span className="font-mono text-[0.62rem]">{groupSkills.length}</span>
            </h2>
            <ul className="flex flex-col gap-2 px-2.5 pb-2.5">
              {groupSkills.map((skill) => (
                <li key={skill.name}>
                  <SkillCard
                    active={skill.name === selectedSkillName}
                    onSelect={onSelect}
                    skill={skill}
                  />
                </li>
              ))}
            </ul>
          </section>
        );
      })}
    </div>
  );
}

function SkillCard({
  skill,
  active,
  onSelect,
}: {
  skill: SkillSummary;
  active: boolean;
  onSelect: (name: string) => void;
}) {
  const ownerOnly =
    !skill.availability.conversation &&
    skill.availability.ownerWorker &&
    !skill.availability.linkedUserWorker;

  return (
    <button
      aria-current={active ? "true" : undefined}
      className={`flex w-full flex-col gap-1.5 rounded border p-2.5 text-left transition-colors hover:border-green/50 hover:bg-surface ${
        active ? "border-green/60 bg-surface" : "border-line bg-surface-muted"
      }`}
      onClick={() => onSelect(skill.name)}
      type="button"
    >
      <span className="flex items-start justify-between gap-2">
        <span className="min-w-0 flex-1 break-all font-mono text-[0.8rem] font-semibold text-ink">
          {skill.name}
        </span>
        <span className="badge badge-sm badge-ghost shrink-0">
          {fileCountLabel(skill.files.length)}
        </span>
      </span>
      <span className="line-clamp-2 text-[0.72rem] leading-snug text-ink-soft">
        {skill.description}
      </span>
      {(ownerOnly || !skill.modelInvocable) && (
        <span className="flex flex-wrap gap-1">
          {ownerOnly && <span className="badge badge-xs badge-warning badge-soft">Owner only</span>}
          {!skill.modelInvocable && <span className="badge badge-xs badge-ghost">Manual only</span>}
        </span>
      )}
    </button>
  );
}
