import { Audio, Video } from "@remotion/media";
import {
  AbsoluteFill,
  Easing,
  Img,
  interpolate,
  Sequence,
  useCurrentFrame,
} from "remotion";
import { encaixe, linhaDoTempo } from "../../compartilhado/montagem.ts";
import { FPS } from "../../compartilhado/tipos.ts";
import type {
  PropsCriativo,
  TakeResolvido,
} from "../../compartilhado/tipos.ts";
import { Entrada, Titulo } from "../legado/componentes/Base";
import { Legenda } from "../legado/componentes/Legenda";
import { FONTE, partesPreco } from "../legado/tema";

const PREPARO = 45;
const reais = (c: number) => {
  const p = partesPreco(c);
  return `R$${p.reais},${p.centavos}`;
};
/** Encolhe o texto comprido para caber na largura sem cortar palavra. */
const tamanho = (texto: string, max: number, largura = 940) => {
  const palavra = Math.max(1, ...texto.split(/\s+/).map((p) => p.length));
  const linhas3 = Math.sqrt((largura * 3) / (0.42 * Math.max(1, texto.length)));
  return Math.round(Math.min(max, largura / (palavra * 0.5), linhas3 * 11));
};

/** A foto toda, com a beirada dela esticada até o fim do quadro: o fundo continua sem emenda. */
const FotoInteira: React.FC<{ take: TakeResolvido; altura: number }> = ({
  take,
  altura,
}) => {
  const c = encaixe(take, altura);
  const img = (estilo: React.CSSProperties) => (
    <Img
      src={take.url}
      style={{ position: "absolute", maxWidth: "none", ...estilo }}
    />
  );
  const faixa = (onde: React.CSSProperties, foto: React.CSSProperties) => (
    <div style={{ position: "absolute", overflow: "hidden", ...onde }}>
      {img(foto)}
    </div>
  );
  const acima = Math.ceil(c.top) + 1;
  const abaixo = Math.ceil(altura - c.top - c.height) + 1;
  const antes = Math.ceil(c.left) + 1;
  const depois = Math.ceil(1080 - c.left - c.width) + 1;
  const { left, top, width, height } = c;
  return (
    <>
      {acima > 1
        ? faixa(
            { left: 0, right: 0, top: 0, height: acima },
            { left, width, top: 0, height: acima * 200 },
          )
        : null}
      {abaixo > 1
        ? faixa(
            { left: 0, right: 0, bottom: 0, height: abaixo },
            { left, width, bottom: 0, height: abaixo * 200 },
          )
        : null}
      {antes > 1
        ? faixa(
            { top: 0, bottom: 0, left: 0, width: antes },
            { top, height, left: 0, width: antes * 200 },
          )
        : null}
      {depois > 1
        ? faixa(
            { top: 0, bottom: 0, right: 0, width: depois },
            { top, height, right: 0, width: depois * 200 },
          )
        : null}
      {img(c)}
    </>
  );
};

/** Recorte 9:16 do take; `altura` menor que 1920 mostra só a faixa central. */
const TakeEstudio: React.FC<{
  take: TakeResolvido;
  duracao: number;
  altura?: number;
}> = ({ take, duracao, altura = 1920 }) => {
  const frame = useCurrentFrame();
  const { largura: W, altura: H } = take;
  const l = Math.min(W, (H * 9) / 16) / take.zoom;
  const h = (l * 16) / 9;
  const k = 1080 / l;
  const style = {
    position: "absolute" as const,
    left: -take.px * (W - l) * k,
    top: -take.py * (H - h) * k - (1920 - altura) / 2,
    width: W * k,
    height: H * k,
    maxWidth: "none",
  };
  return (
    <AbsoluteFill style={{ overflow: "hidden", height: altura }}>
      {take.midia === "video" ? (
        <Video
          src={take.url}
          trimBefore={Math.round(take.inicio * FPS)}
          muted
          style={style}
        />
      ) : (
        <AbsoluteFill
          style={{ scale: interpolate(frame, [0, duracao], [1, 1.06]) }}
        >
          {take.inteira ? (
            <FotoInteira take={take} altura={altura} />
          ) : (
            <Img src={take.url} style={style} />
          )}
        </AbsoluteFill>
      )}
    </AbsoluteFill>
  );
};

const Gancho: React.FC<{ gancho: string; apoio: string; topo?: number }> = ({
  gancho,
  apoio,
  topo = 210,
}) =>
  gancho || apoio ? (
    <div style={{ position: "absolute", left: 70, right: 70, top: topo }}>
      <Entrada>
        <Titulo tamanho={tamanho(gancho, 138)}>{gancho}</Titulo>
        {apoio ? (
          <div
            style={{
              marginTop: 18,
              textAlign: "center",
              fontFamily: FONTE,
              fontWeight: 700,
              fontSize: tamanho(apoio, 62),
              color: "#fff",
              textShadow: "0 2px 14px rgba(0,0,0,0.85)",
            }}
          >
            {apoio}
          </div>
        ) : null}
      </Entrada>
    </div>
  ) : null;

const Etiqueta: React.FC<{ texto: string; fundo: string }> = ({
  texto,
  fundo,
}) => (
  <div style={{ position: "absolute", left: 64, top: 1420 }}>
    <Entrada>
      <div
        style={{
          padding: "10px 32px 16px",
          borderRadius: 16,
          backgroundColor: fundo,
          fontFamily: FONTE,
          fontWeight: 800,
          fontSize: 92,
          lineHeight: 1,
          color: "#fff",
        }}
      >
        {texto}
      </div>
    </Entrada>
  </div>
);

const Etapa: React.FC<{ numero: number; texto: string; cor: string }> = ({
  numero,
  texto,
  cor,
}) => (
  <div style={{ position: "absolute", left: 64, top: 1430 }}>
    <Entrada
      style={{
        display: "flex",
        alignItems: "center",
        gap: 24,
        fontFamily: FONTE,
        fontWeight: 800,
        color: "#fff",
        lineHeight: 1,
      }}
    >
      <div
        style={{
          width: 112,
          height: 112,
          borderRadius: 60,
          backgroundColor: cor,
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          fontSize: 76,
          paddingBottom: 8,
        }}
      >
        {numero}
      </div>
      <div
        style={{
          fontSize: tamanho(texto, 88, 760),
          textShadow: "0 3px 20px rgba(0,0,0,0.9)",
        }}
      >
        {texto}
      </div>
    </Entrada>
  </div>
);

const NomeLado: React.FC<{ texto: string; cor: string; topo: number }> = ({
  texto,
  cor,
  topo,
}) =>
  texto ? (
    <div style={{ position: "absolute", left: 64, right: 64, top: topo }}>
      <Entrada>
        <span
          style={{
            display: "inline-block",
            padding: "10px 32px 16px",
            borderRadius: 16,
            backgroundColor: cor,
            color: "#fff",
            fontFamily: FONTE,
            fontWeight: 800,
            fontSize: tamanho(texto, 80, 820),
            lineHeight: 1,
          }}
        >
          {texto}
        </span>
      </Entrada>
    </div>
  ) : null;

const TelaDividida: React.FC<{ p: PropsCriativo; duracao: number }> = ({
  p,
  duracao,
}) => {
  const a = p.takes.find((t) => t.lado === "A");
  const b = p.takes.find((t) => t.lado === "B");
  if (!a || !b) return null;
  return (
    <AbsoluteFill style={{ backgroundColor: p.cores.fundo }}>
      <AbsoluteFill style={{ height: 956 }}>
        <TakeEstudio take={a} duracao={duracao} altura={956} />
      </AbsoluteFill>
      <AbsoluteFill style={{ top: 964, height: 956 }}>
        <TakeEstudio take={b} duracao={duracao} altura={956} />
      </AbsoluteFill>
      <NomeLado texto={p.textos.ladoA} cor={p.cores.fundo} topo={170} />
      <NomeLado texto={p.textos.ladoB} cor={p.cores.fundo} topo={1560} />
      {p.textos.gancho ? (
        <AbsoluteFill
          style={{ justifyContent: "center", alignItems: "center" }}
        >
          <Entrada
            style={{
              maxWidth: 960,
              padding: "20px 52px 28px",
              borderRadius: 24,
              backgroundColor: p.cores.destaque,
            }}
          >
            <Titulo tamanho={tamanho(p.textos.gancho, 112, 840)}>
              {p.textos.gancho}
            </Titulo>
          </Entrada>
        </AbsoluteFill>
      ) : null}
    </AbsoluteFill>
  );
};

/** Mesma tela de oferta aprovada no 10-vitrine-ads-v2, agora editável. */
const Oferta: React.FC<{ p: PropsCriativo }> = ({ p }) => {
  const frame = useCurrentFrame();
  const e = interpolate(frame, [0, 4], [0, 1], {
    easing: Easing.out(Easing.cubic),
    extrapolateRight: "clamp",
  });
  const { oferta, textos, cores } = p;
  return (
    <AbsoluteFill
      style={{
        background: `linear-gradient(160deg, #000 25%, ${cores.fundo} 60%, color-mix(in srgb, ${cores.destaque} 45%, ${cores.fundo}) 100%)`,
        justifyContent: "center",
        alignItems: "center",
        fontFamily: FONTE,
        fontWeight: 800,
        color: "#fff",
        lineHeight: 1.1,
      }}
    >
      <div
        style={{
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          width: 900,
          textAlign: "center",
          translate: `0px ${(1 - e) * 40}px`,
        }}
      >
        {oferta.titulo ? (
          <div style={{ marginBottom: 50 }}>
            <Titulo tamanho={tamanho(oferta.titulo, 130, 880)}>
              {oferta.titulo}
            </Titulo>
          </div>
        ) : null}
        {oferta.linhas.map((l, i) => (
          <div
            key={i}
            style={{
              display: "flex",
              justifyContent: "space-between",
              alignItems: "baseline",
              width: 820,
              whiteSpace: "nowrap",
            }}
          >
            <span style={{ fontSize: tamanho(l.rotulo, 96, 380) }}>
              {l.rotulo}
            </span>
            <span style={{ fontSize: 142, color: cores.preco }}>
              {reais(l.centavos)}
            </span>
          </div>
        ))}
        {oferta.freteGratis ? (
          <div
            style={{
              fontSize: 92,
              marginTop: 36,
              color: `color-mix(in srgb, ${cores.destaque} 60%, #fff)`,
            }}
          >
            Frete grátis
          </div>
        ) : null}
        {textos.cta ? (
          <div
            style={{
              marginTop: 76,
              padding: "26px 64px 32px",
              borderRadius: 20,
              backgroundColor: cores.destaque,
              fontSize: tamanho(textos.cta, 88, 740),
              lineHeight: 1,
            }}
          >
            {textos.cta}
          </div>
        ) : null}
        {textos.site ? (
          <div style={{ marginTop: 40, fontSize: 54, fontWeight: 700 }}>
            {textos.site}
          </div>
        ) : null}
      </div>
    </AbsoluteFill>
  );
};

export const Criativo: React.FC<PropsCriativo> = (p) => {
  const tempo = linhaDoTempo(p);
  const { template, textos, oferta, cores } = p;
  const corpo = tempo.ofertaDe - tempo.abertura;
  // Sai junto com o primeiro take, para não disputar com o texto do segundo.
  const gancho = Math.min(
    corpo,
    Math.round(FPS * 2.4),
    Math.max(Math.round(FPS * 1.2), tempo.takes[0]?.duracao ?? 0),
  );
  const preco = oferta.linhas[0];
  const numeros = p.takes.map(
    (_, i) => p.takes.slice(0, i + 1).filter((t) => t.rotulo).length,
  );
  return (
    <AbsoluteFill
      style={{
        backgroundColor: "#000",
        overflow: "hidden",
        textWrap: "balance",
      }}
    >
      {tempo.abertura ? (
        <Sequence name="Lado a lado" durationInFrames={tempo.abertura}>
          <TelaDividida p={p} duracao={tempo.abertura} />
        </Sequence>
      ) : null}
      {p.takes.map((take, i) => {
        const { de, duracao } = tempo.takes[i];
        return (
          <Sequence
            key={take.uid}
            name={`Take ${i + 1}`}
            from={de}
            durationInFrames={duracao}
            premountFor={PREPARO}
          >
            <TakeEstudio take={take} duracao={duracao} />
            {template === "review" && take.rotulo ? (
              <Legenda texto={take.rotulo} />
            ) : null}
            {template === "unboxing" && take.rotulo ? (
              <Etapa
                numero={numeros[i]}
                texto={take.rotulo}
                cor={cores.destaque}
              />
            ) : null}
            {template === "comparacao" ? (
              <>
                <NomeLado
                  texto={take.lado === "A" ? textos.ladoA : textos.ladoB}
                  cor={take.lado === "A" ? cores.destaque : cores.fundo}
                  topo={210}
                />
                {take.rotulo ? <Legenda texto={take.rotulo} /> : null}
              </>
            ) : null}
          </Sequence>
        );
      })}
      {gancho > 0 && template !== "vitrine" && !tempo.abertura ? (
        <Sequence name="Gancho" durationInFrames={gancho}>
          <Gancho gancho={textos.gancho} apoio={textos.apoio} />
        </Sequence>
      ) : null}
      {oferta.etiqueta && preco && template === "vitrine" && corpo > 0 ? (
        <Sequence name="Preço" durationInFrames={Math.min(corpo, 36)}>
          <Etiqueta texto={reais(preco.centavos)} fundo={cores.fundo} />
        </Sequence>
      ) : null}
      {oferta.etiqueta && preco && template !== "vitrine" && corpo > gancho ? (
        <Sequence
          name="Preço"
          from={tempo.abertura + gancho}
          durationInFrames={corpo - gancho}
        >
          <Etiqueta
            texto={`${preco.rotulo} ${reais(preco.centavos)}`.trim()}
            fundo={cores.fundo}
          />
        </Sequence>
      ) : null}
      {tempo.oferta ? (
        <Sequence
          name="Oferta"
          from={tempo.ofertaDe}
          durationInFrames={tempo.oferta}
        >
          <Oferta p={p} />
        </Sequence>
      ) : null}
      {p.trilha.url ? (
        <Audio
          name="Trilha"
          src={p.trilha.url}
          loop
          volume={(f) =>
            p.trilha.volume *
            interpolate(f, [tempo.total - 12, tempo.total], [1, 0], {
              extrapolateLeft: "clamp",
              extrapolateRight: "clamp",
            })
          }
          loopVolumeCurveBehavior="extend"
        />
      ) : null}
    </AbsoluteFill>
  );
};
