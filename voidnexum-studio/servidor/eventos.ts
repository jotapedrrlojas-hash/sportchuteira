import type { ServerResponse } from "node:http";

const ouvintes = new Set<ServerResponse>();

export const ouvir = (res: ServerResponse) => {
  res.writeHead(200, {
    "Content-Type": "text/event-stream",
    "Cache-Control": "no-store",
    Connection: "keep-alive",
  });
  res.write("retry: 1500\n\n");
  ouvintes.add(res);
  res.on("close", () => ouvintes.delete(res));
};
export const avisar = (tipo: string, dados: unknown) => {
  for (const r of ouvintes)
    r.write(`event: ${tipo}\ndata: ${JSON.stringify(dados)}\n\n`);
};
setInterval(() => {
  for (const r of ouvintes) r.write(": vivo\n\n");
}, 20_000).unref();
