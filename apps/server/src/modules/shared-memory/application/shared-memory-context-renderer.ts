import type {
  SharedMemory,
  SharedMemoryScope,
  SharedMemoryScopeState,
} from "../domain/shared-memory";

const SHARED_MEMORY_CONTEXT_HEADER = `# Shared Memory

Shared memory across channels in this guild.`;

const DEFAULT_ITEM_MAX_CHARS = 200;
const DEFAULT_TOTAL_MAX_CHARS = 1_200;
const THREAD_SCOPE_MAX_CHARS = 400;
const CHANNEL_SCOPE_MAX_CHARS = 400;
const GUILD_SCOPE_MAX_CHARS = 400;
const CHANNEL_SCOPE_MAX_CHARS_WITHOUT_THREAD = 600;
const GUILD_SCOPE_MAX_CHARS_WITHOUT_THREAD = 600;
const ELLIPSIS = "…";

export interface SharedMemoryInjectionRenderOptions {
  readonly itemMaxChars?: number;
  readonly maxChars?: number;
}

// Why: the curator edits from this render, so it must contain every stored item; turn context uses renderSharedMemoryContextForInjection.
export function renderSharedMemoryContext(
  states: readonly SharedMemoryScopeState[],
): string | undefined {
  const blocks = states
    .filter(({ memory }) => memory.facts.length > 0 || memory.preferences.length > 0)
    .map(({ memory, scope }) => `## ${formatScope(scope)}\n\n${renderSections(memory)}`);

  if (blocks.length === 0) return undefined;
  return `${SHARED_MEMORY_CONTEXT_HEADER}\n\n${blocks.join("\n\n")}\n`;
}

export function renderSharedMemoryContextForInjection(
  states: readonly SharedMemoryScopeState[],
  options: SharedMemoryInjectionRenderOptions = {},
): string | undefined {
  const maxChars = Math.max(0, options.maxChars ?? DEFAULT_TOTAL_MAX_CHARS);
  const itemMaxChars = Math.max(8, options.itemMaxChars ?? DEFAULT_ITEM_MAX_CHARS);
  const blocks = states.filter(
    ({ memory }) => memory.facts.length > 0 || memory.preferences.length > 0,
  );
  const preparedBlocks = blocks
    .map((state) => prepareScopeBlock(state, itemMaxChars))
    .filter((block): block is PreparedScopeBlock => block !== undefined);
  if (preparedBlocks.length === 0) return undefined;

  const hasThread = preparedBlocks.some(({ scope }) => scope.type === "thread");
  const separators = Math.max(0, preparedBlocks.length - 1) * 2;
  const availableForBlocks = maxChars - SHARED_MEMORY_CONTEXT_HEADER.length - 2 - 1 - separators;
  if (availableForBlocks <= 0) return undefined;

  const budgets = allocateScopeBudgets(preparedBlocks, hasThread, availableForBlocks);
  const renderedBlocks = preparedBlocks
    .map((block, index) => renderScopeBlock(block, budgets[index] ?? 0))
    .filter((block): block is string => block !== undefined);
  if (renderedBlocks.length === 0) return undefined;

  const rendered = `${SHARED_MEMORY_CONTEXT_HEADER}\n\n${renderedBlocks.join("\n\n")}\n`;
  return truncateAtLineBoundary(rendered, maxChars).trimEnd();
}

function allocateScopeBudgets(
  blocks: readonly PreparedScopeBlock[],
  hasThread: boolean,
  available: number,
): readonly number[] {
  const caps = blocks.map(({ scope }) => scopeCap(scope, hasThread));
  const needs = blocks.map((block, index) => {
    const cap = caps[index] ?? 0;
    if (block.fullLength <= cap) return block.fullLength;
    return renderScopeBlock(block, cap)?.length ?? 0;
  });
  const budgets = allocateGuaranteedBudgets(blocks, needs, available);

  let remaining = available - budgets.reduce((sum, budget) => sum + budget, 0);
  if (remaining <= 0) return budgets;

  for (const type of ["thread", "channel", "guild"] as const) {
    const indices = blocks.flatMap(({ scope }, index) => (scope.type === type ? [index] : []));
    for (const index of indices) {
      const block = blocks[index];
      if (block === undefined) continue;

      const budget = budgets[index] ?? 0;
      if (remaining <= 0 || budget >= block.fullLength) continue;

      const growth = Math.min(remaining, block.fullLength - budget);
      budgets[index] = budget + growth;
      remaining -= growth;
    }
  }
  return budgets;
}

function allocateGuaranteedBudgets(
  blocks: readonly PreparedScopeBlock[],
  caps: readonly number[],
  available: number,
): number[] {
  const total = caps.reduce((sum, cap) => sum + cap, 0);
  if (total <= available) return [...caps];

  const budgets = blocks.map(() => 0);
  let remaining = available;
  for (const type of ["thread", "channel", "guild"] as const) {
    const indices = blocks.flatMap(({ scope }, index) => (scope.type === type ? [index] : []));
    if (indices.length === 0) continue;

    const groupCap = indices.reduce((sum, index) => sum + (caps[index] ?? 0), 0);
    const groupBudget = Math.min(groupCap, remaining);
    if (groupBudget <= 0) continue;

    if (groupBudget === groupCap) {
      for (const index of indices) budgets[index] = caps[index] ?? 0;
    } else {
      let assigned = 0;
      for (const index of indices) {
        const cap = caps[index] ?? 0;
        const share = Math.floor((cap / groupCap) * groupBudget);
        budgets[index] = share;
        assigned += share;
      }
      let leftover = groupBudget - assigned;
      for (let index = 0; leftover > 0 && indices.length > 0; index += 1) {
        const blockIndex = indices[index % indices.length];
        if (blockIndex === undefined) break;
        budgets[blockIndex] = (budgets[blockIndex] ?? 0) + 1;
        leftover -= 1;
      }
    }
    remaining -= groupBudget;
  }
  return budgets;
}

function scopeCap(scope: SharedMemoryScope, hasThread: boolean): number {
  switch (scope.type) {
    case "thread":
      return THREAD_SCOPE_MAX_CHARS;
    case "channel":
      return hasThread ? CHANNEL_SCOPE_MAX_CHARS : CHANNEL_SCOPE_MAX_CHARS_WITHOUT_THREAD;
    case "guild":
      return hasThread ? GUILD_SCOPE_MAX_CHARS : GUILD_SCOPE_MAX_CHARS_WITHOUT_THREAD;
    default: {
      const exhaustive: never = scope;
      throw new Error(`Unsupported shared memory scope: ${String(exhaustive)}`);
    }
  }
}

interface PreparedScopeBlock {
  readonly scope: SharedMemoryScope;
  readonly heading: string;
  readonly sections: readonly ScopeSection[];
  readonly fullLength: number;
}

interface ScopeSection {
  readonly title: "Facts" | "Preferences";
  readonly lines: readonly string[];
  readonly prefixLengths: readonly number[];
}

function prepareScopeBlock(
  state: SharedMemoryScopeState,
  itemMaxChars: number,
): PreparedScopeBlock | undefined {
  const sections = [
    createScopeSection("Facts", state.memory.facts, itemMaxChars),
    createScopeSection("Preferences", state.memory.preferences, itemMaxChars),
  ].filter((section) => section.lines.length > 0);
  if (sections.length === 0) return undefined;

  const heading = `## ${formatScope(state.scope)}`;
  const fullLength = blockLength(
    heading,
    sections,
    sections.map((section) => section.lines.length),
  );
  return { fullLength, heading, scope: state.scope, sections };
}

function renderScopeBlock(block: PreparedScopeBlock, budget: number): string | undefined {
  const { heading, sections } = block;
  if (budget <= 0) return undefined;

  const counts = sections.map((section) => section.lines.length);
  while (blockLength(heading, sections, counts) > budget) {
    let selected = -1;
    let selectedLength = -1;
    for (const [index, section] of sections.entries()) {
      const count = counts[index] ?? 0;
      if (count <= 0) continue;
      const length = section.prefixLengths[count - 1] ?? 0;
      if (length > selectedLength) {
        selected = index;
        selectedLength = length;
      }
    }
    if (selected === -1) return undefined;
    counts[selected] = (counts[selected] ?? 0) - 1;
  }

  return renderBlock(heading, sections, counts);
}

function createScopeSection(
  title: ScopeSection["title"],
  items: readonly string[],
  itemMaxChars: number,
): ScopeSection {
  const lines = items.map((item) => renderBullet(item, itemMaxChars));
  const prefixLengths: number[] = [];
  let length = 0;
  for (const line of lines) {
    length = prefixLengths.length === 0 ? line.length : length + 1 + line.length;
    prefixLengths.push(length);
  }
  return { lines, prefixLengths, title };
}

function renderBullet(item: string, maxChars: number): string {
  const prefix = "- ";
  const content = item.replaceAll(/\s+/gu, " ").trim();
  const contentMaxChars = Math.max(1, maxChars - prefix.length);
  return `${prefix}${truncateAtWordBoundary(content, contentMaxChars)}`;
}

function truncateAtWordBoundary(text: string, maxChars: number): string {
  if (text.length <= maxChars) return text;

  const budget = Math.max(1, maxChars - ELLIPSIS.length);
  const cut = text.slice(0, budget);
  const boundary = Math.max(cut.lastIndexOf(" "), cut.lastIndexOf("\n"), cut.lastIndexOf("\t"));
  const head = (boundary > 0 ? cut.slice(0, boundary) : cut).trimEnd();
  return `${head || cut}${ELLIPSIS}`;
}

function blockLength(
  heading: string,
  sections: readonly ScopeSection[],
  counts: readonly number[],
): number {
  const parts = [heading.length];
  for (const [index, section] of sections.entries()) {
    const length = sectionLength(section, counts[index] ?? 0);
    if (length !== undefined) parts.push(length);
  }
  return parts.reduce((sum, length) => sum + length, 0) + Math.max(0, parts.length - 1) * 2;
}

function sectionLength(section: ScopeSection, count: number): number | undefined {
  const omitted = section.lines.length - count;
  if (count === 0 && omitted === 0) return undefined;

  const marker = omitted > 0 ? renderOmissionMarker(section, omitted) : undefined;
  const bulletsLength =
    count > 0
      ? (section.prefixLengths[count - 1] ?? 0) + (marker === undefined ? 0 : 1 + marker.length)
      : (marker?.length ?? 0);
  return `### ${section.title}\n\n`.length + bulletsLength;
}

function renderOmissionMarker(section: ScopeSection, omitted: number): string {
  return `- (${omitted} more ${section.title.toLocaleLowerCase("en-US")} omitted)`;
}

function renderBlock(
  heading: string,
  sections: readonly ScopeSection[],
  counts: readonly number[],
): string {
  const parts = [heading];
  for (const [index, section] of sections.entries()) {
    const text = renderSection(section, counts[index] ?? 0);
    if (text !== undefined) parts.push(text);
  }
  return parts.join("\n\n");
}

function renderSection(section: ScopeSection, count: number): string | undefined {
  const omitted = section.lines.length - count;
  const bullets = section.lines.slice(0, count);
  if (omitted > 0) bullets.push(renderOmissionMarker(section, omitted));
  if (bullets.length === 0) return undefined;
  return `### ${section.title}\n\n${bullets.join("\n")}`;
}

function renderSections(memory: SharedMemory): string {
  return [
    renderFullSection("Facts", memory.facts),
    renderFullSection("Preferences", memory.preferences),
  ].join("\n\n");
}

function renderFullSection(title: string, items: readonly string[]): string {
  return [`### ${title}`, ...(items.length > 0 ? [renderBullets(items)] : [])].join("\n\n");
}

function renderBullets(items: readonly string[]): string {
  return items.map((item) => `- ${item}`).join("\n");
}

function formatScope(scope: SharedMemoryScope): string {
  switch (scope.type) {
    case "guild":
      return "Guild-wide";
    case "channel":
      return `Channel (${scope.channelId})`;
    case "thread":
      return `Thread (${scope.threadId}, channel ${scope.channelId})`;
    default: {
      const exhaustive: never = scope;
      throw new Error(`Unsupported shared memory scope: ${String(exhaustive)}`);
    }
  }
}

function truncateAtLineBoundary(text: string, maxChars: number): string {
  if (text.length <= maxChars) return text;

  const kept: string[] = [];
  let used = 0;
  for (const line of text.split("\n")) {
    const next = kept.length === 0 ? line.length : used + 1 + line.length;
    if (next > maxChars) break;
    kept.push(line);
    used = next;
  }

  while (kept.length > 0) {
    const last = kept.at(-1)?.trim() ?? "";
    if (last === "" || /^#{1,6}\s/u.test(last)) {
      kept.pop();
      continue;
    }
    break;
  }

  return kept.join("\n");
}
