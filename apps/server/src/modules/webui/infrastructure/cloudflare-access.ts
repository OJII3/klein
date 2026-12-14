const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "::1", "[::1]"]);

export function isLoopbackHost(host: string): boolean {
  return LOOPBACK_HOSTS.has(host);
}

/**
 * External: This check is only sound together with the loopback bind enforced
 * in startWebUi when the tunnel is enabled: direct requests then originate on
 * this machine, and tunnel requests carry the Cloudflare Access user header.
 */
export function createCloudflareAccessAuthorizer(): (request: Request) => boolean {
  return (request) => {
    if (request.headers.get("cf-access-authenticated-user-email")) return true;
    try {
      return isLoopbackHost(new URL(request.url).hostname);
    } catch {
      return false;
    }
  };
}
