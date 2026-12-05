export type HostToolArea =
  "Google" | "GitHub" | "Browser and notebooks" | "Media" | "Machine services" | "Development";

export const HOST_TOOL_AREA_ORDER: readonly HostToolArea[] = [
  "Google",
  "GitHub",
  "Browser and notebooks",
  "Media",
  "Machine services",
  "Development",
];

export interface HostToolEntry {
  readonly command: string;
  readonly area: HostToolArea;
  readonly purpose: string;
  readonly usage: string;
  readonly caveat?: string;
}

export const HOST_TOOL_CATALOG: readonly HostToolEntry[] = [
  {
    command: "gog",
    area: "Google",
    purpose: "Google Workspace and YouTube CLI for Gmail, Calendar, Drive, Docs, Sheets, and more",
    usage: 'gog gmail list "is:unread" --json',
    caveat: "`--readonly` blocks Google API writes; prefer it for lookups",
  },
  {
    command: "gh",
    area: "GitHub",
    purpose: "GitHub CLI for repositories, issues, pull requests, releases, and Actions",
    usage: "gh pr list --repo <owner>/<repo>",
    caveat: "acts as the machine's authenticated GitHub account",
  },
  {
    command: "ghq",
    area: "GitHub",
    purpose: "Manage local git clones in a per-host directory tree",
    usage: "ghq list --full-path",
    caveat: "`ghq get <repo>` clones into the managed tree",
  },
  {
    command: "agent-browser",
    area: "Browser and notebooks",
    purpose:
      "Browser automation in a real Chrome window on a virtual display to open pages, read text, click, fill forms, and screenshot",
    usage: "agent-browser read <url>",
  },
  {
    command: "klein-cdp",
    area: "Browser and notebooks",
    purpose:
      "Chrome DevTools Protocol client for the running browser to list targets, evaluate JavaScript, click coordinates, type, and take clipped screenshots",
    usage: "klein-cdp click 640 420",
    caveat: "coordinates are CSS pixels in the page viewport",
  },
  {
    command: "colab-mcp",
    area: "Browser and notebooks",
    purpose: "MCP server for running Python in Google Colab notebooks",
    usage: "colab-mcp",
    caveat: "long-running server; connect from an MCP client",
  },
  {
    command: "ffmpeg",
    area: "Media",
    purpose: "Convert, trim, and inspect audio and video files",
    usage: "ffmpeg -i input.mp4 -c copy output.mkv",
  },
  {
    command: "magick",
    area: "Media",
    purpose: "ImageMagick for converting, resizing, cropping, and inspecting images",
    usage: "magick input.png -resize 50% output.png",
  },
  {
    command: "openscad",
    area: "Media",
    purpose: "Render OpenSCAD 3D models to STL, SVG, PNG, or other formats",
    usage: "openscad -o model.stl model.scad",
  },
  {
    command: "tmux",
    area: "Machine services",
    purpose: "Persistent terminal sessions for long-running processes",
    usage: "tmux new -s work",
  },
  {
    command: "systemctl",
    area: "Machine services",
    purpose: "Control systemd services and timers",
    usage: "systemctl --user status <unit>",
    caveat: "use `--user` for user services",
  },
  {
    command: "journalctl",
    area: "Machine services",
    purpose: "Read systemd service logs",
    usage: "journalctl --user -u <unit> -n 50",
    caveat: "use `--user` for user services",
  },
  {
    command: "cloudflared",
    area: "Machine services",
    purpose: "Cloudflare Tunnel client that exposes a local service over HTTPS",
    usage: "cloudflared tunnel --url http://localhost:3000",
  },
  {
    command: "git",
    area: "Development",
    purpose: "Git version control to inspect history, diff, branch, commit, and push",
    usage: "git status --short",
    caveat: "commit or push only when the owner asks",
  },
  {
    command: "bun",
    area: "Development",
    purpose: "Bun JavaScript runtime and package manager, including one-off `bunx` packages",
    usage: "bunx <package> --help",
  },
  {
    command: "uv",
    area: "Development",
    purpose: "uv Python package manager and runner, including one-off `uvx` tools",
    usage: "uvx <tool> --help",
  },
  {
    command: "jq",
    area: "Development",
    purpose: "Query and transform JSON on the command line",
    usage: "jq '.items[] | .name'",
  },
  {
    command: "python3",
    area: "Development",
    purpose: "Run Python scripts and one-off expressions",
    usage: "python3 -c 'print(1)'",
  },
  {
    command: "curl",
    area: "Development",
    purpose: "Fetch URLs and inspect HTTP responses",
    usage: "curl -fsSL <url>",
  },
  {
    command: "rg",
    area: "Development",
    purpose: "Fast recursive text search that respects .gitignore",
    usage: 'rg "pattern" src',
  },
  {
    command: "fd",
    area: "Development",
    purpose: "Fast file finder by name or pattern",
    usage: 'fd "pattern" src',
  },
  {
    command: "nix",
    area: "Development",
    purpose: "Nix package manager to build, run, and manage packages and development shells",
    usage: "nix develop --command <cmd>",
    caveat: "builds go to the Nix store",
  },
  {
    command: "home-manager",
    area: "Development",
    purpose: "Apply and inspect the user's declarative home configuration",
    usage: "home-manager build",
    caveat: "`home-manager switch` changes the user environment",
  },
];
