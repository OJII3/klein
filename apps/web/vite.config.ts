import { defineConfig } from "vite";
import { preact } from "@preact/preset-vite";
import tailwindcss from "@tailwindcss/vite";

import { DEFAULT_WEBUI_PORT } from "@klein/webui-api/defaults";

export default defineConfig({
  plugins: [preact(), tailwindcss()],
  server: {
    port: 5173,
    proxy: {
      "/api": `http://127.0.0.1:${DEFAULT_WEBUI_PORT}`,
    },
  },
  build: {
    /**
     * External: Android Chrome on older devices may not parse the newest syntax. The
     * dashboard has no features that need it.
     */
    target: "es2019",
    outDir: "../../dist/web",
    /**
     * External: Keep the previous hashed assets. A document cached by a browser or the
     * Cloudflare edge must still find the chunks it references after a rebuild.
     */
    emptyOutDir: false,
  },
});
