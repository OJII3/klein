{
  description = "Klein development environment";

  inputs = {
    nixpkgs.url = "github:NixOS/nixpkgs/nixpkgs-unstable";
    flake-parts.url = "github:hercules-ci/flake-parts";
  };

  outputs =
    inputs@{
      flake-parts,
      ...
    }:
    flake-parts.lib.mkFlake { inherit inputs; } {
      systems = [
        "x86_64-linux"
        "aarch64-linux"
        "aarch64-darwin"
      ];

      perSystem =
        { pkgs, inputs', ... }:
        let
          bunVersion = "1.5.0";
          bunSources = {
            x86_64-linux = {
              url = "https://github.com/oven-sh/bun/releases/download/bun-v${bunVersion}/bun-linux-x64-baseline.zip";
              hash = "sha256-leV+7L4V1FcLA1O60Onu4zZWyKTlM67oZ3ga2+LacB0=";
            };
            aarch64-linux = {
              url = "https://github.com/oven-sh/bun/releases/download/bun-v${bunVersion}/bun-linux-aarch64.zip";
              hash = "sha256-JPAjC8twdHz0iSAZeiK6TgV9Z2NjgaOnZLanf3Bi8Vk=";
            };
            aarch64-darwin = {
              url = "https://github.com/oven-sh/bun/releases/download/bun-v${bunVersion}/bun-darwin-aarch64.zip";
              hash = "sha256-8ZTCyXwYzzseVbW+hrzG8x2PthThltomaYbfRAJ+bmc=";
            };
          };
          # Why: nixpkgs still packages Bun 1.4.5; use the official 1.5.0 release until nixpkgs updates.
          bun = pkgs.bun.overrideAttrs (old: {
            version = bunVersion;
            src = pkgs.fetchurl bunSources.${pkgs.stdenv.hostPlatform.system};
          });
        in
        {
          devShells.default = pkgs.mkShell {
            packages = [
              pkgs.agent-browser
              pkgs.bubblewrap
              bun
              pkgs.cloudflared
              pkgs.direnv
              pkgs.nix
              # Why: Chrome reads the devShell's font directories from XDG_DATA_DIRS.
              pkgs.noto-fonts-cjk-sans
              pkgs.noto-fonts-cjk-serif
              pkgs.passt
              pkgs.xvfb
            ];
            shellHook = ''
              bun --version > .bun-version
              export PATH="$PWD/node_modules/.bin:$PATH:$HOME/.nix-profile/bin"
            '';
          };
        };
    };
}
