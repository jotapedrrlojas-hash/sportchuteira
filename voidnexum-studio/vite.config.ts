import { defineConfig } from "vite";

const servidor = `http://127.0.0.1:${process.env.PORTA ?? 3200}`;

export default defineConfig({
  root: "painel",
  publicDir: false,
  build: { outDir: "../dist", emptyOutDir: true, chunkSizeWarningLimit: 2500 },
  server: {
    host: "127.0.0.1",
    port: 3201,
    proxy: { "/api": servidor, "/midia": servidor, "/fabrica": servidor },
  },
});
