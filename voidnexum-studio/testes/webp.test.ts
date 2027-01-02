import assert from "node:assert/strict";
import { readdirSync } from "node:fs";
import { test } from "node:test";
import { sondar } from "../servidor/midia.ts";

test("as medidas das fotos WebP da fábrica são lidas", async () => {
  const fotos = readdirSync("fabrica/craques").filter((f) =>
    f.endsWith(".webp"),
  );
  assert.equal(fotos.length, 6);
  for (const f of fotos) {
    const s = await sondar(`fabrica/craques/${f}`);
    const lado = f.startsWith("lamine") ? 800 : 1000;
    assert.deepEqual([s.largura, s.altura], [lado, lado], f);
  }
});
