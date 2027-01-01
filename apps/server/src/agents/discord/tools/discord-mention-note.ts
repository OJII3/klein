export function appendUnresolvedMentionNote(
  text: string,
  unresolvedUsernames: readonly string[],
): string {
  if (unresolvedUsernames.length === 0) return text;
  const handles = unresolvedUsernames.map((username) => `@${username}`).join(", ");
  return (
    `${text}\nNote: these handles stayed plain text because no known Discord username matched: ${handles}. ` +
    "Only usernames seen in messages resolve, not display names; check the spelling."
  );
}
