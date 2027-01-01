import type {
  DiscordChannelHistoryMessage,
  DiscordMessage,
  DiscordReplyReference,
  DiscordRole,
  DiscordUser,
} from "@shared/model/discord/message";

const DISCORD_REPLY_PREVIEW_LIMIT = 256;
export const DISCORD_CHANNEL_HISTORY_CONTENT_LIMIT = 1_500;

export function formatDiscordUser(user: DiscordUser): string {
  if (user.displayName === user.username) return user.displayName;

  return `${user.displayName} (@${user.username})`;
}

export function formatDiscordReply(reply: DiscordReplyReference): string {
  const author = reply.author?.displayName ?? "unknown user";
  const content = reply.content?.replaceAll(/\s+/gu, " ").trim() ?? "";
  const preview = Array.from(content).slice(0, DISCORD_REPLY_PREVIEW_LIMIT).join("");
  const truncated = content.length > preview.length ? `${preview}…` : preview;

  return `↪ ${author}${truncated ? `: ${truncated}` : ""} ⟦${reply.id}⟧`;
}

export function formatDiscordMessage(message: DiscordMessage): string {
  const replyContext = message.replyTo ? `${formatDiscordReply(message.replyTo)}\n` : "";
  const content = message.content || "(image only)";
  const imageContext =
    message.images.length > 0
      ? `\n[Attached images: ${message.images.map((image) => image.filename).join(", ")}]`
      : "";

  return `${replyContext}${formatDiscordUser(message.author)}:\n${content}${imageContext}`;
}

export function formatDiscordChannelHistoryMessage(
  message: DiscordChannelHistoryMessage,
  contentLimit = DISCORD_CHANNEL_HISTORY_CONTENT_LIMIT,
): string {
  const characters = Array.from(message.content);
  const content =
    characters.length > contentLimit
      ? `${characters.slice(0, contentLimit).join("")}… (truncated, ${characters.length} chars total)`
      : message.content;
  const attachmentContext =
    message.attachments.length > 0
      ? `\n[Attachment: ${message.attachments
          .map((attachment) => `${attachment.filename} (${attachment.url})`)
          .join(", ")}]`
      : "";

  return (
    `[${message.id}] ${message.occurredAt} | ${formatDiscordUser(message.author)} | userId=${message.author.id}\n` +
    `${content || "(no text)"}${attachmentContext}`
  );
}

export function resolveDiscordMentions(
  content: string,
  resolvers: {
    readonly user: (userId: string) => DiscordUser | undefined;
    readonly role: (roleId: string) => DiscordRole | undefined;
  },
): string {
  return content.replaceAll(/<@([!&]?)(\d+)>/g, (mention, kind: string, id: string) => {
    if (kind === "&") {
      const role = resolvers.role(id);
      return role ? `@${role.name}` : mention;
    }

    const user = resolvers.user(id);
    return user ? `@${formatDiscordUser(user)}` : mention;
  });
}

export function resolveDiscordUsernameMentions(
  content: string,
  resolveUser: (username: string) => DiscordUser | undefined,
): { readonly content: string; readonly unresolvedUsernames: readonly string[] } {
  const unresolvedUsernames: string[] = [];
  const unresolvedKeys = new Set<string>();
  const urlPattern = /(?:[a-z][a-z0-9+.-]*:\/\/|www\.)\S*/giu;
  let result = "";
  let index = 0;

  while (index < content.length) {
    const char = content.charAt(index);

    if (char === "`" || (char === "~" && content.startsWith("~~~", index))) {
      const runLength = countCharacterRun(content, index, char);
      const marker = char.repeat(runLength);
      const end = content.indexOf(marker, index + marker.length);
      if (end < 0) {
        result += content.slice(index);
        break;
      }
      const endIndex = end + marker.length;
      result += content.slice(index, endIndex);
      index = endIndex;
      continue;
    }

    if (/[a-z]/iu.test(char)) {
      urlPattern.lastIndex = index;
      const urlMatch = urlPattern.exec(content);
      if (urlMatch && urlMatch.index === index) {
        result += urlMatch[0];
        index += urlMatch[0].length;
        continue;
      }
    }

    if (char === "@") {
      const previous = index > 0 ? content[index - 1] : undefined;
      if (
        previous === "<" ||
        previous === "@" ||
        previous === "/" ||
        previous === "\\" ||
        isEmailLocalCharacter(previous)
      ) {
        result += char;
        index += 1;
        continue;
      }

      if (content[index + 1] === "@") {
        result += "@@";
        index += 2;
        continue;
      }

      const rawHandle = /^[A-Za-z0-9._]+/u.exec(content.slice(index + 1))?.[0] ?? "";
      const handle = rawHandle.replace(/\.+$/u, "");
      if (handle.length === 0) {
        result += char;
        index += 1;
        continue;
      }

      const key = handle.toLowerCase();
      if (key === "everyone" || key === "here") {
        result += `@${rawHandle}`;
        index += 1 + rawHandle.length;
        continue;
      }

      const user = resolveUser(handle);
      if (user && user.username === handle) {
        result += `<@${user.id}>${rawHandle.slice(handle.length)}`;
        index += 1 + rawHandle.length;
        continue;
      }

      if (!unresolvedKeys.has(key)) {
        unresolvedKeys.add(key);
        unresolvedUsernames.push(handle);
      }
      result += `@${rawHandle}`;
      index += 1 + rawHandle.length;
      continue;
    }

    result += char;
    index += 1;
  }

  return { content: result, unresolvedUsernames };
}

function countCharacterRun(content: string, start: number, character: string): number {
  let end = start;
  while (content[end] === character) end += 1;
  return end - start;
}

function isEmailLocalCharacter(character: string | undefined): boolean {
  return character !== undefined && /[A-Za-z0-9._%+-]/u.test(character);
}

export function isDiscordMessageAddressedToCharacter(
  message: Pick<DiscordMessage, "guildId" | "author" | "mentionsSelf" | "content">,
  characterName?: string,
): boolean {
  if (message.author.bot) return false;
  if (message.guildId === undefined) return true;
  if (message.mentionsSelf) return true;
  const trimmedName = characterName?.trim();
  if (!trimmedName) return false;
  return message.content.toLowerCase().includes(trimmedName.toLowerCase());
}
