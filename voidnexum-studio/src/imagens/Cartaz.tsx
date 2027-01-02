import { AbsoluteFill, Img, useVideoConfig } from "remotion";
import type { CSSProperties, ReactNode } from "react";
import { usaPreco } from "../../compartilhado/imagens.ts";
import type { Produto, PropsImagem } from "../../compartilhado/imagens.ts";
import { formatarPreco } from "../legado/tema";
import { caber, FONTE, ROTULO, useFonte } from "./texto.ts";

const mistura = (a: string, parte: number, b: string) =>
  `color-mix(in srgb, ${a} ${parte}%, ${b})`;
/** Texto claro ou escuro, o que se lê melhor sobre a cor. */
const sobre = (cor: string) => {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const v = parseInt(cor.slice(i, i + 2), 16) / 255;
    return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.4 ? "#071329" : "#ffffff";
};

type Caixa = { x: number; y: number; l: number; a: number };
const Bloco: React.FC<{
  em: Caixa;
  estilo?: CSSProperties;
  children?: ReactNode;
}> = ({ em, estilo, children }) => (
  <div
    style={{
      position: "absolute",
      left: em.x,
      top: em.y,
      width: em.l,
      height: em.a,
      ...estilo,
    }}
  >
    {children}
  </div>
);

const Texto: React.FC<{
  x: number;
  y: number;
  largura: number;
  tamanho: number;
  cor: string;
  rotulo?: boolean;
  children: string;
}> = ({ x, y, largura, tamanho, cor, rotulo, children }) => {
  const s = children.toLocaleUpperCase("pt-BR");
  const t = caber(s, largura, tamanho, rotulo);
  return (
    <div
      style={{
        position: "absolute",
        left: x,
        // Texto que encolhe fica centrado na altura da linha original.
        top: y + (tamanho - t) / 2,
        fontFamily: rotulo ? ROTULO : `"${FONTE}"`,
        fontWeight: rotulo ? 700 : 400,
        letterSpacing: rotulo ? 1.3 : 0,
        fontSize: t,
        lineHeight: 1,
        whiteSpace: "nowrap",
        color: cor,
      }}
    >
      {s}
    </div>
  );
};

/** Enquadra pelo produto, não pela foto: todos ficam do mesmo tamanho no quadro. */
const Foto: React.FC<{
  p: Produto;
  em: Caixa;
  /** Largura do produto em relação ao quadro; acima de 1 vira close. */
  ocupa?: number;
}> = ({ p, em, ocupa = 0.86 }) => {
  const c = p.caixa ?? { x: 0, y: 0, l: 1, a: 1 };
  const alturaProduto = c.a * p.proporcao;
  const porLargura = (em.l * ocupa) / c.l;
  const porAltura = (em.a * 0.9) / alturaProduto;
  const S =
    p.zoom *
    (p.caixa
      ? ocupa > 1
        ? porLargura
        : Math.min(porLargura, porAltura)
      : Math.max(em.l, em.a / p.proporcao));
  const H = S * p.proporcao;
  const left = em.l / 2 - (c.x + c.l / 2) * S + (p.px - 0.5) * em.l;
  const top = em.a / 2 - (c.y + c.a / 2) * H + (p.py - 0.5) * em.a;
  // Onde a foto acaba antes do quadro, a beirada dela continua: fundo em degradê não fica com emenda.
  const sobraV = left <= 0 && left + S >= em.l;
  const sobraH = top <= 0 && top + H >= em.a;
  const livre = (v: number) => p.caixa !== null && v > 0.01;
  const beirada = (
    faixa: React.CSSProperties,
    foto: React.CSSProperties,
  ): React.ReactNode => (
    <div style={{ position: "absolute", overflow: "hidden", ...faixa }}>
      <Img
        src={p.foto}
        style={{ position: "absolute", maxWidth: "none", ...foto }}
      />
    </div>
  );
  const acima = Math.ceil(top) + 1;
  const abaixo = Math.ceil(em.a - top - H) + 1;
  const antes = Math.ceil(left) + 1;
  const depois = Math.ceil(em.l - left - S) + 1;
  return (
    <Bloco
      em={em}
      estilo={{ overflow: "hidden", background: p.fundo, borderRadius: 14 }}
    >
      {sobraV && acima > 1 && livre(c.y)
        ? beirada(
            { left: 0, right: 0, top: 0, height: acima },
            { left, top: 0, width: S, height: acima * 200 },
          )
        : null}
      {sobraV && abaixo > 1 && livre(1 - c.y - c.a)
        ? beirada(
            { left: 0, right: 0, bottom: 0, height: abaixo },
            { left, bottom: 0, width: S, height: abaixo * 200 },
          )
        : null}
      {sobraH && antes > 1 && livre(c.x)
        ? beirada(
            { top: 0, bottom: 0, left: 0, width: antes },
            { top, left: 0, height: H, width: antes * 200 },
          )
        : null}
      {sobraH && depois > 1 && livre(1 - c.x - c.l)
        ? beirada(
            { top: 0, bottom: 0, right: 0, width: depois },
            { top, right: 0, height: H, width: depois * 200 },
          )
        : null}
      <Img
        src={p.foto}
        style={{
          position: "absolute",
          width: S,
          height: H,
          maxWidth: "none",
          left,
          top,
        }}
      />
    </Bloco>
  );
};

const LARGURA_CTA = 326;

/** As quatro peças da Oferta dos Craques, com a grade e as medidas do lote original. */
export const Cartaz: React.FC<PropsImagem> = (d) => {
  const alto = useVideoConfig().height > 1100;
  const pronta = useFonte();
  const { cores, textos, produtos, arranjo } = d;
  const branco = sobre(cores.fundo);
  const w = alto ? 834 : 900;
  const h = alto ? 1210 : 912;
  const topo = alto ? 220 : 161;
  const base = h - 90;
  const livre = w - LARGURA_CTA - 30;
  const [a, b] = produtos;
  const detalhe = (p: Produto) =>
    [p.marca, p.linha].filter(Boolean).join("   /   ");

  const cta = (y: number) =>
    textos.cta ? (
      <Bloco
        em={{ x: w - LARGURA_CTA, y, l: LARGURA_CTA, a: 76 }}
        estilo={{
          background: cores.destaque,
          color: sobre(cores.destaque),
          borderRadius: 38,
          display: "flex",
          alignItems: "center",
          justifyContent: "space-evenly",
          fontSize: caber(textos.cta.toLocaleUpperCase("pt-BR"), 220, 36),
          whiteSpace: "nowrap",
        }}
      >
        {textos.cta.toLocaleUpperCase("pt-BR")}
        <span style={{ fontFamily: ROTULO, fontSize: 36 }}>→</span>
      </Bloco>
    ) : null;

  const individual = () => {
    const pe = alto ? 305 : 224;
    return (
      <>
        <Texto
          x={-3}
          y={alto ? 78 : 51}
          largura={w}
          tamanho={alto ? 92 : 85}
          cor={branco}
        >
          {textos.titulo || a.nome}
        </Texto>
        <Foto p={a} em={{ x: 0, y: topo, l: w, a: h - topo - pe }} />
        <Texto
          x={0}
          y={h - (alto ? 270 : 204)}
          largura={w}
          tamanho={24}
          cor={cores.luz}
          rotulo
        >
          {detalhe(a)}
        </Texto>
        <Texto
          x={-4}
          y={h - (alto ? 240 : 180)}
          largura={livre}
          tamanho={alto ? 150 : 121}
          cor={cores.preco}
        >
          {a.centavos ? formatarPreco(a.centavos) : ""}
        </Texto>
        <Texto
          x={0}
          y={h - 44}
          largura={livre}
          tamanho={24}
          cor={branco}
          rotulo
        >
          {textos.apoio}
        </Texto>
        {cta(h - 128)}
      </>
    );
  };

  const craques = () => {
    const lado = arranjo === 1;
    const colunas =
      lado || produtos.length === 4 ? 2 : Math.min(3, produtos.length);
    const linhas = Math.ceil(produtos.length / colunas);
    const W = (w - 14 * (colunas - 1)) / colunas;
    const H = (h - topo - 140) / linhas - 12;
    const placa =
      arranjo === 2 ? cores.destaque : mistura(cores.fundo, 80, cores.destaque);
    const letra = arranjo === 2 ? sobre(cores.destaque) : branco;
    return (
      <>
        <Texto x={0} y={alto ? 90 : 57} largura={w} tamanho={84} cor={branco}>
          {textos.titulo}
        </Texto>
        {produtos.map((p, j) => {
          const x = (j % colunas) * (W + 14);
          const y = topo + Math.floor(j / colunas) * (H + 12);
          const foto = lado ? W * 0.48 : W;
          const alturaFoto = lado ? H : H - 62;
          return (
            <div key={p.uid}>
              <Bloco
                em={{ x, y, l: W, a: H }}
                estilo={{ background: placa, borderRadius: 14 }}
              />
              <Foto p={p} em={{ x, y, l: foto, a: alturaFoto }} />
              <Texto
                x={x + (lado ? foto : 0) + 12}
                y={y + (lado ? H / 2 - 20 : alturaFoto + 11)}
                largura={W - (lado ? foto : 0) - 24}
                tamanho={lado ? 36 : 40}
                cor={letra}
              >
                {p.craque || p.nome}
              </Texto>
            </div>
          );
        })}
        <Texto
          x={0}
          y={base + 26}
          largura={livre}
          tamanho={22}
          cor={cores.luz}
          rotulo
        >
          {textos.apoio}
        </Texto>
        {cta(base)}
      </>
    );
  };

  const dupla = () => {
    const empilha = arranjo === 1;
    const pe = alto ? 324 : 252;
    const W = empilha ? w : (w - 16) / 2;
    const H = (h - topo - pe) / (empilha ? 2 : 1);
    const precos = [a.centavos ?? 0, b.centavos ?? 0];
    const iguais = precos[0] === precos[1];
    return (
      <>
        <Texto
          x={0}
          y={alto ? 76 : 49}
          largura={w}
          tamanho={alto ? 108 : 92}
          cor={branco}
        >
          {textos.titulo}
        </Texto>
        {[a, b].map((p, j) => {
          const x = empilha ? 0 : j * (W + 16);
          const y = topo + (empilha ? j * H : 0);
          const foto = empilha ? W * 0.51 : W;
          const ao = empilha ? W * 0.54 : 0;
          return (
            <div key={p.uid}>
              <Foto p={p} em={{ x, y, l: foto, a: H - (empilha ? 12 : 64) }} />
              <Texto
                x={x + ao}
                y={y + (empilha ? H / 2 - 40 : H - 57)}
                largura={W - ao}
                tamanho={40}
                cor={branco}
              >
                {p.nome}
              </Texto>
              {empilha ? (
                <Texto
                  x={ao}
                  y={y + H / 2 + 12}
                  largura={W - ao}
                  tamanho={22}
                  cor={branco}
                  rotulo
                >
                  {p.linha}
                </Texto>
              ) : null}
            </div>
          );
        })}
        {[
          {
            r: iguais ? "1 par" : "1 par a partir de",
            v: Math.min(...precos),
          },
          { r: "2 pares", v: d.combo ?? 0 },
        ].map(({ r, v }, j) => (
          <div key={j}>
            <Texto
              x={(j * w) / 2}
              y={h - (alto ? 285 : 238)}
              largura={w / 2 - 20}
              tamanho={26}
              cor={j ? cores.luz : branco}
              rotulo
            >
              {r}
            </Texto>
            <Texto
              x={(j * w) / 2}
              y={h - (alto ? 250 : 209)}
              largura={w / 2 - 20}
              tamanho={j ? 104 : 82}
              cor={j ? cores.luz : cores.preco}
            >
              {v ? formatarPreco(v) : ""}
            </Texto>
          </div>
        ))}
        <Texto
          x={0}
          y={base + 27}
          largura={livre}
          tamanho={23}
          cor={branco}
          rotulo
        >
          {textos.apoio}
        </Texto>
        {cta(base)}
      </>
    );
  };

  const premium = () => {
    const y = alto ? 102 : 73;
    const preco = usaPreco(d) && a.centavos;
    const [yRotulo, yNome, nome] = preco
      ? alto
        ? [216, 184, 56]
        : [168, 140, 46]
      : alto
        ? [194, 152, 72]
        : [144, 106, 75];
    return (
      <>
        <Foto
          p={a}
          em={{ x: 0, y, l: w, a: h - (alto ? 353 : 260) }}
          ocupa={1.45}
        />
        <Texto
          x={0}
          y={h - yRotulo}
          largura={w}
          tamanho={23}
          cor={cores.luz}
          rotulo
        >
          {detalhe(a)}
        </Texto>
        <Texto x={0} y={h - yNome} largura={livre} tamanho={nome} cor={branco}>
          {textos.titulo || a.nome}
        </Texto>
        {preco ? (
          <Texto
            x={-2}
            y={h - (alto ? 122 : 90)}
            largura={livre}
            tamanho={alto ? 104 : 84}
            cor={cores.preco}
          >
            {formatarPreco(preco)}
          </Texto>
        ) : null}
        {cta(h - 95)}
      </>
    );
  };

  const cheia =
    produtos.length >=
    (d.template === "individual" || d.template === "premium" ? 1 : 2);
  const faixa = cores.destaque;
  return (
    <AbsoluteFill
      style={{
        fontFamily: `"${FONTE}"`,
        color: branco,
        background: `radial-gradient(ellipse at ${[85, 15, 65][arranjo]}% 28%, ${mistura(cores.fundo, 68, cores.destaque)} 0%, ${cores.fundo} 39%, ${mistura(cores.fundo, 22, sobre(cores.fundo) === "#ffffff" ? "#020304" : "#ffffff")} 78%)`,
      }}
    >
      <Bloco
        em={{ x: -180, y: alto ? 370 : 220, l: 1450, a: alto ? 695 : 445 }}
        estilo={{
          transform: "rotate(-13deg)",
          background: `linear-gradient(105deg, ${mistura(faixa, 72, "#0020a0")}, ${faixa} 60%, ${mistura(faixa, 45, "#001a70")})`,
          opacity: d.template === "craques" ? 0.32 : 0.92,
        }}
      />
      {pronta ? (
        <Bloco em={{ x: alto ? 78 : 90, y: alto ? 246 : 74, l: w, a: h }}>
          <div
            style={{
              display: "flex",
              alignItems: "center",
              fontSize: 41,
              lineHeight: 1,
              whiteSpace: "nowrap",
            }}
          >
            SPORTS
            <span style={{ color: cores.luz }}>CHUTEIRAS</span>
            <i
              style={{
                flex: 1,
                height: 2,
                margin: "0 20px",
                background: mistura(cores.luz, 60, cores.fundo),
              }}
            />
            {textos.selo ? (
              <span
                style={{
                  fontFamily: ROTULO,
                  fontWeight: 700,
                  fontSize: caber(
                    textos.selo.toLocaleUpperCase("pt-BR"),
                    330,
                    20,
                    true,
                  ),
                  letterSpacing: 1.3,
                }}
              >
                {textos.selo.toLocaleUpperCase("pt-BR")}
              </span>
            ) : null}
          </div>
          {cheia ? { individual, craques, dupla, premium }[d.template]() : null}
        </Bloco>
      ) : null}
    </AbsoluteFill>
  );
};
