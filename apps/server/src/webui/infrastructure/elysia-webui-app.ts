// Why: this module is infrastructure-only because it is an HTTP/static-serving adapter behind Cloudflare Access; the web UI app itself lives in @klein/webui-api, so there is no domain or application layer to add here.
import { resolve } from "node:path";
import { readFile } from "node:fs/promises";

import { staticPlugin } from "@elysia/static";
import type { Logger } from "pino";

import { createWebUiApp, type WebUiDependencies } from "@klein/webui-api";

import { createWebUiAuthorizer, isLoopbackHost } from "./cloudflare-access";
import { startCloudflareTunnel, type CloudflareTunnel } from "./cloudflare-tunnel";

export interface WebUiServerOptions extends WebUiDependencies {
  readonly host: string;
  readonly port: number;
  readonly staticDirectory: string;
  readonly cloudflaredEnabled?: boolean;
  readonly tunnelToken?: string;
  readonly environment?: Readonly<Record<string, string | undefined>>;
  readonly logger?: Logger;
  readonly ownerEmail?: string;
  readonly allowedHosts?: readonly string[];
  readonly cloudflareTeamDomain?: string;
  readonly cloudflareAudience?: string;
  readonly authorizeRequest?: (request: Request) => boolean | Promise<boolean>;
}

export interface WebUiServer {
  readonly stop: () => Promise<void>;
}

const IMMUTABLE_ASSET_CACHE_CONTROL = "public, max-age=31536000, immutable";
/**
 * External: Never reuse the HTML document: behind Cloudflare Access a cached document can
 * outlive its Access session, leaving the browser to load auth-blocked assets
 * (a blank page) instead of being redirected to the Access login.
 */
const HTML_CACHE_CONTROL = "no-store";

export async function createWebUiServerApp(options: WebUiServerOptions) {
  /**
   * Why: Resolve assets from disk on every request. Registering the files that
   * exist at startup would make every file a rebuild adds return 404 until the
   * process restarts, even though the SPA entry point already points at it.
   */
  const staticApp = await staticPlugin({
    assets: resolve(options.staticDirectory, "assets"),
    alwaysStatic: false,
    bunFullstack: false,
    indexHTML: false,
    prefix: "/assets",
  });
  const serveIndex = async () =>
    new Response(await readFile(resolve(options.staticDirectory, "index.html")), {
      headers: {
        "cache-control": HTML_CACHE_CONTROL,
        "content-type": "text/html; charset=utf-8",
      },
    });
  return createWebUiApp(options, {
    authorizeRequest: options.authorizeRequest,
    allowedHosts: options.allowedHosts,
    afterHandle: ({ request, set }) => {
      const { pathname } = new URL(request.url);
      /**
       * External: Vite fingerprints everything under /assets, so those are immutable.
       * Everything else (the HTML entry point and SPA routes) must not be stored.
       */
      set.headers["cache-control"] = pathname.startsWith("/assets/")
        ? IMMUTABLE_ASSET_CACHE_CONTROL
        : HTML_CACHE_CONTROL;
      if (!pathname.startsWith("/api/")) {
        options.logger?.info(
          {
            event: "webui_request",
            method: request.method,
            path: pathname,
            status: set.status ?? 200,
            userAgent: request.headers.get("user-agent"),
          },
          "Web UI request",
        );
      }
    },
  })
    .get("/", serveIndex)
    .get("/*", async ({ request, set }) => {
      const { pathname } = new URL(request.url);
      /**
       * Why: Unknown API and asset paths stay 404s. Every other GET is an SPA route,
       * so the client router owns which paths exist.
       */
      if (pathname === "/api" || pathname.startsWith("/api/") || pathname.includes(".")) {
        set.status = 404;
        return { status: 404, code: "not_found", message: "Not found" };
      }
      return serveIndex();
    })
    .use(staticApp);
}

export async function startWebUi(options: WebUiServerOptions): Promise<WebUiServer> {
  const tunnelToken = options.cloudflaredEnabled ? options.tunnelToken : undefined;
  if (options.cloudflaredEnabled && !tunnelToken) {
    throw new Error("TUNNEL_TOKEN is required when features.webui.cloudflared.enabled is true");
  }
  if (options.cloudflaredEnabled && !isLoopbackHost(options.host)) {
    throw new Error(
      "features.webui.host must be a loopback host when features.webui.cloudflared.enabled is true",
    );
  }
  if (options.cloudflaredEnabled && !options.ownerEmail?.trim()) {
    throw new Error("owner.email is required when features.webui.cloudflared.enabled is true");
  }
  if (options.cloudflaredEnabled && (options.allowedHosts?.length ?? 0) === 0) {
    throw new Error(
      "features.webui.allowedHosts must list the public hostname when features.webui.cloudflared.enabled is true",
    );
  }
  if (options.cloudflaredEnabled && !options.cloudflareTeamDomain?.trim()) {
    throw new Error(
      "features.webui.cloudflared.teamDomain is required when features.webui.cloudflared.enabled is true",
    );
  }
  if (options.cloudflaredEnabled && !options.cloudflareAudience?.trim()) {
    throw new Error(
      "features.webui.cloudflared.audience is required when features.webui.cloudflared.enabled is true",
    );
  }
  if (!isLoopbackHost(options.host) && !options.authorizeRequest) {
    throw new Error(
      "features.webui.host must be a loopback host unless request authorization is configured",
    );
  }
  const authorizeRequest =
    options.authorizeRequest ??
    createWebUiAuthorizer({
      cloudflareAccess: options.cloudflaredEnabled ?? false,
      ...(options.ownerEmail ? { ownerEmail: options.ownerEmail } : {}),
      ...(options.cloudflareTeamDomain ? { teamDomain: options.cloudflareTeamDomain } : {}),
      ...(options.cloudflareAudience ? { audience: options.cloudflareAudience } : {}),
    });

  const app = await createWebUiServerApp({ ...options, authorizeRequest });

  /**
   * External: Elysia enables SO_REUSEPORT by default, which lets a second Klein instance
   * bind the same port and silently split traffic between old and new builds.
   */
  app.listen({ hostname: options.host, port: options.port, reusePort: false });
  let tunnel: CloudflareTunnel | undefined;
  try {
    if (tunnelToken) {
      tunnel = await startCloudflareTunnel(tunnelToken, options.logger, options.environment);
    }
  } catch (error) {
    await app.stop();
    throw error;
  }
  options.logger?.info(
    {
      event: "webui_started",
      host: options.host,
      port: options.port,
    },
    "Web UI started",
  );

  return {
    stop: async () => {
      await tunnel?.stop();
      await app.stop();
      options.logger?.info({ event: "webui_stopped" }, "Web UI stopped");
    },
  };
}
