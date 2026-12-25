const FXTWITTER_API_BASE_URL = "https://api.fxtwitter.com/2/status";
const X_HOSTNAMES = new Set([
  "x.com",
  "www.x.com",
  "mobile.x.com",
  "twitter.com",
  "www.twitter.com",
  "mobile.twitter.com",
]);
const STATUS_PATH_PATTERN =
  /^\/(?:i\/web\/|[^/]+\/)?status\/(\d{1,20})(?:\/(?:photo|video)\/\d+)?\/?$/iu;

export function toFxTwitterApiUrl(value: string): string | undefined {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return undefined;
  }

  if (!X_HOSTNAMES.has(url.hostname.toLowerCase())) return undefined;
  if (url.protocol !== "http:" && url.protocol !== "https:") return undefined;

  const match = url.pathname.match(STATUS_PATH_PATTERN);
  if (!match) return undefined;

  return `${FXTWITTER_API_BASE_URL}/${match[1]}`;
}
