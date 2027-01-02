import { novoUid } from "../compartilhado/imagens.ts";
import type { Produto } from "../compartilhado/imagens.ts";
import { enderecoLoja } from "../compartilhado/catalogo.ts";
import type { ItemCatalogo } from "../compartilhado/catalogo.ts";
import { fotoLarga } from "../compartilhado/montagem.ts";
import type { Take } from "../compartilhado/tipos.ts";
import { api } from "./loja.tsx";

const hex = (c: ArrayLike<number>) =>
  `#${[0, 1, 2].map((i) => c[i].toString(16).padStart(2, "0")).join("")}`;

/** Acha o produto na foto quando o fundo é liso ou em degradê; com cenário, a foto preenche o quadro. */
export const medirFoto = async (
  url: string,
): Promise<Pick<Produto, "fundo" | "caixa" | "proporcao">> => {
  const img = new Image();
  img.src = url;
  try {
    await img.decode();
  } catch {
    throw new Error("Não consegui abrir esta foto.");
  }
  const proporcao = img.naturalHeight / img.naturalWidth;
  const L = 300;
  const A = Math.max(1, Math.round(L * proporcao));
  const tela = document.createElement("canvas");
  tela.width = L;
  tela.height = A;
  const ctx = tela.getContext("2d", { willReadFrequently: true })!;
  // Foto recortada sem fundo ganha o branco dos cards.
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, L, A);
  ctx.drawImage(img, 0, 0, L, A);
  const { data } = ctx.getImageData(0, 0, L, A);
  const ponto = (x: number, y: number) =>
    data.subarray((y * L + x) * 4, (y * L + x) * 4 + 3);
  const longe = (a: ArrayLike<number>, b: ArrayLike<number>) =>
    Math.max(...[0, 1, 2].map((i) => Math.abs(a[i] - b[i])));
  const canto = ponto(1, 1);
  const cantos = [ponto(L - 2, 1), ponto(1, A - 2), ponto(L - 2, A - 2)];
  const fundo = hex(canto);
  const liso = cantos.every((c) => longe(canto, c) <= 12);
  // Fundo em degradê: as duas laterais mudam devagar, e cada linha é comparada com as pontas dela.
  const suave = (x: number) => {
    for (let y = 2; y < A - 1; y++)
      if (longe(ponto(x, y), ponto(x, y - 1)) > 10) return false;
    return true;
  };
  if (!liso && !(suave(1) && suave(L - 2)))
    return { fundo, caixa: null, proporcao };
  const noFundo = (x: number, y: number) => {
    if (liso) return longe(ponto(x, y), canto) <= 24;
    const [e, d] = [ponto(1, y), ponto(L - 2, y)];
    const meio = [0, 1, 2].map((i) => e[i] + ((d[i] - e[i]) * x) / L);
    return longe(ponto(x, y), meio) <= 30;
  };
  // No degradê, um ou dois pontos soltos são ruído da foto, não produto.
  const conta = (n: number) => n > (liso ? 0 : 2);
  const medir = (produto: (x: number, y: number) => boolean) => {
    const linhas = new Uint16Array(A);
    const colunas = new Uint16Array(L);
    for (let y = 0; y < A; y++)
      for (let x = 0; x < L; x++)
        if (produto(x, y)) {
          linhas[y]++;
          colunas[x]++;
        }
    return {
      x0: colunas.findIndex(conta),
      x1: colunas.findLastIndex(conta),
      y0: linhas.findIndex(conta),
      y1: linhas.findLastIndex(conta),
    };
  };
  let m = medir((x, y) => !noFundo(x, y));
  // Estúdio com luz no centro: o clarão passa por produto e encosta na borda. Ali valem só os contornos nítidos.
  if (!liso && (m.y0 === 0 || m.y1 === A - 1))
    m = medir(
      (x, y) =>
        x > 1 &&
        y > 1 &&
        Math.max(
          longe(ponto(x, y), ponto(x - 2, y)),
          longe(ponto(x, y), ponto(x, y - 2)),
        ) > 24,
    );
  const { x0, x1, y0, y1 } = m;
  if (x0 < 0 || y0 < 0) return { fundo, caixa: null, proporcao };
  const caixa = {
    x: x0 / L,
    y: y0 / A,
    l: (x1 - x0 + 1) / L,
    a: (y1 - y0 + 1) / A,
  };
  return {
    fundo,
    caixa: caixa.l > 0.1 && caixa.a > 0.05 ? caixa : null,
    proporcao,
  };
};

/** No vídeo, a foto larga só aparece inteira quando nada dela encosta na borda: aí o fundo pode continuar. */
export const cabeInteira = async (t: Take): Promise<boolean> => {
  if (!fotoLarga(t.midia)) return false;
  const img = new Image();
  img.src = t.midia.url;
  try {
    await img.decode();
  } catch {
    return false;
  }
  const L = 200;
  const tela = document.createElement("canvas");
  tela.width = tela.height = L;
  const ctx = tela.getContext("2d", { willReadFrequently: true })!;
  ctx.drawImage(img, 0, 0, L, L);
  const { data } = ctx.getImageData(0, 0, L, L);
  const salto = (a: number, b: number) =>
    Math.max(
      ...[0, 1, 2].map((i) => Math.abs(data[a * 4 + i] - data[b * 4 + i])),
    );
  for (let i = 1; i < L; i++)
    for (const [inicio, passo] of [
      [0, 1],
      [(L - 1) * L, 1],
      [0, L],
      [L - 1, L],
    ])
      if (salto(inicio + i * passo, inicio + (i - 1) * passo) > 14)
        return false;
  return true;
};

export const produtoDoTake = async (t: Take): Promise<Produto> => ({
  uid: novoUid(),
  origem: `take:${t.id}`,
  nome: (t.modelo || t.nome).slice(0, 60),
  craque: "",
  marca: t.marca.slice(0, 40),
  linha: "",
  // A biblioteca não guarda preço: fica vazio até ser preenchido.
  centavos: null,
  foto: t.midia.url,
  ...(await medirFoto(t.midia.url)),
  ...{ zoom: 1, px: 0.5, py: 0.5 },
});

/** Relê o produto na loja e copia a foto: preço, nome e enquadramento de agora. */
export const produtoDaLoja = async (id: string, foto = 0): Promise<Produto> => {
  const r = await api<{ item: ItemCatalogo; foto: string }>(
    "POST",
    `catalogo/${id}/usar`,
    { foto },
  );
  const { nome, marca, categoria, craques, centavos } = r.item;
  const semMarca = nome.toLowerCase().startsWith(`${marca.toLowerCase()} `)
    ? nome.slice(marca.length + 1)
    : nome;
  return {
    uid: novoUid(),
    origem: enderecoLoja(id),
    nome: semMarca.slice(0, 60),
    craque: (craques[0] ?? "").slice(0, 40),
    marca: marca.slice(0, 40),
    linha: categoria.slice(0, 40),
    centavos,
    foto: r.foto,
    ...(await medirFoto(r.foto)),
    ...{ zoom: 1, px: 0.5, py: 0.5 },
  };
};
