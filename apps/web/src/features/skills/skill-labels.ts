import type { SkillSummary } from "@klein/webui-api";

export type AvailabilityKey = keyof SkillSummary["availability"];

export const SKILL_AUDIENCES: readonly { key: AvailabilityKey; label: string }[] = [
  { key: "conversation", label: "Conversation" },
  { key: "ownerWorker", label: "Owner worker" },
  { key: "linkedUserWorker", label: "Linked-user worker" },
];

export type SkillGroupKey = "both" | "worker" | "conversation" | "unavailable";

export const SKILL_GROUPS: readonly { key: SkillGroupKey; title: string }[] = [
  { key: "both", title: "Both agents" },
  { key: "worker", title: "Worker only" },
  { key: "conversation", title: "Conversation only" },
  { key: "unavailable", title: "Unavailable" },
];

export function groupKeyFor(skill: SkillSummary): SkillGroupKey {
  const { conversation, ownerWorker, linkedUserWorker } = skill.availability;
  if (conversation && (ownerWorker || linkedUserWorker)) return "both";
  if (!conversation && (ownerWorker || linkedUserWorker)) return "worker";
  if (conversation) return "conversation";
  return "unavailable";
}

export function unavailableReason(skill: SkillSummary, audience: AvailabilityKey): string {
  if (audience === "conversation") {
    if (skill.requirements.includes("browser")) return "Browser tools are worker-only.";
    if (skill.requirements.includes("coding")) return "Coding tools are worker-only.";
    return "The conversation agent does not receive this skill.";
  }
  if (audience === "linkedUserWorker" && skill.requirements.includes("coding")) {
    return "Coding is owner-worker only.";
  }
  if (skill.requirements.includes("browser")) return "Browser tools are not available here.";
  if (skill.requirements.includes("coding")) return "Coding tools are not available here.";
  return "This skill is hidden from this audience.";
}

export function fileCountLabel(count: number): string {
  return `${count} ${count === 1 ? "file" : "files"}`;
}
