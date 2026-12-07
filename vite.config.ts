import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    // The API server runs on 8787; the browser only ever talks to 5173.
    proxy: { "/api": { target: "http://localhost:8787", ws: true } },
  },
});
