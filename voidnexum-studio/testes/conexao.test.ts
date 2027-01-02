import assert from "node:assert/strict";
import { test } from "node:test";
import { erroSemCaminhos } from "../servidor/painel-loja.ts";
import { abrir, guardar } from "../servidor/segredo.ts";

test("o erro que vai para a loja não leva caminhos deste computador", () => {
  assert.equal(
    erroSemCaminhos(
      'Falhou em "C:\\Users\\Fulano\\Meus vídeos\\a.mp4" agora\n    at x',
    ),
    'Falhou em "…" agora',
  );
  assert.equal(
    erroSemCaminhos("ENOENT: file:///C:/Users/x/a.ts e /home/fulano/b"),
    "ENOENT: … e …",
  );
});

test("a chave é guardada cifrada e volta igual", async () => {
  const chave = "a1".repeat(32);
  const g = await guardar(chave);
  assert.ok(!g.includes(chave));
  assert.equal(await abrir(g), chave);
  if (process.platform === "win32") assert.match(g, /^dpapi:/);
});
