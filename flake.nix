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
        {
          devShells.default = pkgs.mkShell {
            packages = [
              pkgs.agent-browser
              pkgs.bubblewrap
              pkgs.bun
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
