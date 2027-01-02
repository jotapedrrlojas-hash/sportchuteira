import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";

// Sempre em pasta descartável: o teste conecta, desconecta e apaga trabalhos.
process.env.VOIDNEXUM_DADOS = mkdtempSync(path.join(tmpdir(), "voidnexum-"));
process.env.VOIDNEXUM_PASSO = "40";
const { PASTAS } = await import("../servidor/caminhos.ts");
const { agora, buscarTrabalho, rodar } = await import("../servidor/banco.ts");
const { caminhoRender } = await import("../servidor/fila.ts");
const L = await import("../servidor/painel-loja.ts");

/** Loja de mentira: guarda o que recebeu e falha quando o teste manda. */
type Peca = { id: string; decisao?: string; status: string; nome: string };
const recebido: Peca[] = [];
const arquivos: { chave: string; bytes: number; tipo: string }[] = [];
const cabecalhos = new Set<string>();
let mudancas: { id: string; decisao: string; removida: boolean }[] = [];
let modo: "ok" | "500" | "42501" | "recusaArquivo" = "ok";
const CHAVE = "ab".repeat(32);
const loja = createServer((req, res) => {
  const partes: Buffer[] = [];
  req.on("data", (d: Buffer) => partes.push(d));
  req.on("end", () => {
    const corpo = Buffer.concat(partes);
    const fim = (s: number, j: unknown) => {
      res.writeHead(s, { "Content-Type": "application/json" });
      res.end(JSON.stringify(j));
    };
    Object.keys(req.headers).forEach((h) => cabecalhos.add(h));
    if (modo === "500") return fim(500, {});
    if (modo === "42501") return fim(401, { code: "42501", message: "x" });
    if (req.url!.includes("/storage/")) {
      if (modo === "recusaArquivo") return fim(400, {});
      arquivos.push({
        chave: req.url!.split("/criativos/")[1],
        bytes: corpo.length,
        tipo: req.headers["content-type"]!,
      });
      return fim(200, {});
    }
    const { chave, acao, dados } = JSON.parse(corpo.toString()) as {
      chave: string;
      acao: string;
      dados: { pecas?: Peca[]; tipo?: string; cursor?: number };
    };
    if (chave !== CHAVE) return fim(401, { code: "42501", message: "x" });
    if (acao === "enviar")
      return fim(200, {
        chave: `00000000-0000-0000-0000-000000000000/${"c".repeat(64)}.${dados.tipo === "previa" ? "jpg" : "png"}`,
      });
    if (acao === "enviado") return fim(200, {});
    recebido.push(...(dados.pecas ?? []));
    const m = mudancas;
    mudancas = [];
    return fim(200, { nome: "PC", cursor: 1, mudancas: m });
  });
});
await new Promise<void>((ok) => loja.listen(0, "127.0.0.1", ok));
const codigo = `SCF1.${Buffer.from(
  JSON.stringify({
    u: `http://127.0.0.1:${(loja.address() as AddressInfo).port}`,
    k: "publica",
    s: CHAVE,
  }),
).toString("base64url")}`;

const ate = async (oque: string, cond: () => boolean) => {
  for (let i = 0; i < 200; i++) {
    if (cond()) return;
    await new Promise((r) => setTimeout(r, 40));
  }
  assert.fail(`não aconteceu: ${oque}`);
};
const criar = (id: string, quando = agora(), status = "concluido") => {
  rodar(
    "INSERT INTO trabalhos (id, nome, composicao, tipo, formato, props, status, etapa, progresso, mini, criadoEm) VALUES (?, 'Peça', 'imagem', 'imagem', '1080x1080', '{}', ?, 'Pronto', 1, ?, ?)",
    ...[id, status, `/mini/r-${id}.jpg?v=1`, quando],
  );
  const destino = caminhoRender(id, "imagem");
  mkdirSync(path.dirname(destino), { recursive: true });
  mkdirSync(PASTAS.minis, { recursive: true });
  writeFileSync(destino, Buffer.alloc(3000, 1));
  writeFileSync(path.join(PASTAS.minis, `r-${id}.jpg`), Buffer.alloc(500, 1));
};
const envio = (id: string) => L.listarEnvios().find((e) => e.id === id);
const [VELHA, NOVA, TRAVADA, APAGADA] = ["1", "2", "3", "4"].map((c) =>
  c.repeat(16),
);
const limpar = () =>
  [VELHA, NOVA, TRAVADA, APAGADA].forEach((id) =>
    rodar("DELETE FROM trabalhos WHERE id = ?", id),
  );

test("conversa com a loja: envio, decisões, quedas e revogação", async (t) => {
  limpar();
  L.desconectar();
  t.after(() => {
    L.desconectar();
    limpar();
    loja.closeAllConnections();
    loja.close();
  });
  criar(VELHA, "2020-01-01T00:00:00.000Z");
  await assert.rejects(L.conectar("SCF1.abc"), /não é válido/);
  await L.conectar(codigo);
  void L.iniciarLoja();

  await t.test("só o que é novo vai sozinho; o antigo, a pedido", async () => {
    criar(NOVA);
    await ate("nova enviada", () => envio(NOVA)?.situacao === "enviado");
    assert.equal(envio(VELHA), undefined);
    assert.deepEqual(
      arquivos.map((a) => [a.bytes, a.tipo]),
      [
        [500, "image/jpeg"],
        [3000, "image/png"],
      ],
    );
    L.mandarParaLoja(VELHA);
    await ate("velha enviada", () => envio(VELHA)?.situacao === "enviado");
    assert.ok(!cabecalhos.has("authorization"));
    assert.ok(!JSON.stringify(L.estadoLoja).includes(CHAVE));
  });

  await t.test(
    "decisão do painel chega aqui e não volta como eco",
    async () => {
      recebido.length = 0;
      mudancas = [{ id: NOVA, decisao: "rejeitado", removida: false }];
      // A conversa vazia espera 25 s; uma mudança de nome adianta.
      rodar("UPDATE trabalhos SET nome = 'Peça 2' WHERE id = ?", NOVA);
      await ate(
        "decisão local",
        () => buscarTrabalho(NOVA)?.aprovacao === "reprovado",
      );
      await new Promise((r) => setTimeout(r, 200));
      assert.ok(recebido.every((p) => p.decisao === undefined));
      rodar("UPDATE trabalhos SET aprovacao = 'aprovado' WHERE id = ?", NOVA);
      await ate("decisão enviada", () =>
        recebido.some((p) => p.id === NOVA && p.decisao === "aprovado"),
      );
    },
  );

  await t.test("loja fora do ar: avisa, espera e retoma", async () => {
    modo = "500";
    criar(TRAVADA);
    await ate("offline", () => L.estadoLoja.situacao === "offline");
    modo = "recusaArquivo";
    await ate("arquivo recusado", () => envio(TRAVADA)?.situacao === "erro");
    assert.equal(L.estadoLoja.situacao, "online");
    modo = "ok";
    L.mandarParaLoja(TRAVADA);
    await ate("retomou", () => envio(TRAVADA)?.situacao === "enviado");
  });

  await t.test("excluída antes de chegar inteira vira cancelada", async () => {
    modo = "recusaArquivo";
    criar(APAGADA);
    await ate("ficha enviada", () => recebido.some((p) => p.id === APAGADA));
    rodar("DELETE FROM trabalhos WHERE id = ?", APAGADA);
    await ate("cancelada", () =>
      recebido.some((p) => p.id === APAGADA && p.status === "cancelado"),
    );
    modo = "ok";
  });

  await t.test("revogada no painel: para de insistir", async () => {
    modo = "42501";
    rodar("UPDATE trabalhos SET nome = 'Peça 3' WHERE id = ?", NOVA);
    await ate("recusado", () => L.estadoLoja.situacao === "recusado");
    modo = "ok";
    const n = recebido.length;
    await new Promise((r) => setTimeout(r, 300));
    assert.equal(recebido.length, n);
    assert.throws(() => L.mandarParaLoja(NOVA), /Conecte/);
  });
});
