import { Audio } from "@remotion/media";
import { AbsoluteFill, Sequence, staticFile } from "remotion";
import { ANUNCIOS } from "./anuncios";
import {
  CenaCta,
  CenaOferta,
  CenaProduto,
  CenaVendedor,
  CenaVersus,
} from "./cenas/Cenas";
import { Corte } from "./componentes/Base";
import { Legenda } from "./componentes/Legenda";
import { montar, VIDEO_ORIGINAL, type CenaMontada } from "./locucao";

const Conteudo: React.FC<{ item: CenaMontada }> = ({
  item: { cena, corteOrigem, precoEm },
}) => {
  switch (cena.tipo) {
    case "vendedor":
      return (
        <CenaVendedor cena={cena} corteOrigem={corteOrigem} precoEm={precoEm} />
      );
    case "produto":
      return <CenaProduto cena={cena} />;
    case "versus":
      return <CenaVersus cena={cena} />;
    case "oferta":
      return <CenaOferta cena={cena} />;
    case "cta":
      return <CenaCta cena={cena} />;
  }
};

export type AnuncioProps = { id: string };

export const AnuncioVideo: React.FC<AnuncioProps> = ({ id }) => {
  const anuncio = ANUNCIOS.find((a) => a.id === id);
  if (!anuncio)
    throw new Error(`Anúncio "${id}" não existe em src/anuncios.ts`);
  const { cenas, falas } = montar(anuncio);
  // A legenda só aparece onde o preço grande ainda não está na tela.
  const comLegenda = (f: number, texto: string) =>
    cenas.some(
      ({ cena, inicio, duracao }) =>
        f >= inicio &&
        f < inicio + duracao &&
        ["vendedor", "produto", "versus"].includes(cena.tipo) &&
        !(cena.tipo === "vendedor" && cena.oferta && texto.includes("R$")),
    );

  return (
    <AbsoluteFill style={{ backgroundColor: "#050a1c" }}>
      {cenas.map((item, i) => (
        <Sequence
          key={i}
          name={`${i + 1} · ${item.cena.tipo}`}
          from={item.inicio}
          durationInFrames={item.duracao}
        >
          {/* A abertura gráfica já começa montada: o primeiro quadro vira a capa no feed. */}
          <Sequence from={i === 0 && item.cena.tipo !== "vendedor" ? -12 : 0}>
            <Conteudo item={item} />
          </Sequence>
          {i > 0 ? <Corte /> : null}
        </Sequence>
      ))}
      {falas.flatMap((f) =>
        f.legendas
          .filter((l) => comLegenda(l.inicio, l.texto))
          .map((l) => (
            <Sequence
              key={`${f.id}-${l.inicio}`}
              name={`Legenda: ${l.texto}`}
              from={l.inicio}
              durationInFrames={l.fim - l.inicio}
            >
              <Legenda texto={l.texto} />
            </Sequence>
          )),
      )}
      {falas.map((f) => (
        <Audio
          key={f.id}
          name={`Locução original: ${f.id}`}
          src={staticFile(VIDEO_ORIGINAL)}
          from={f.inicio}
          trimBefore={f.corteOrigem}
          durationInFrames={f.duracao}
          volume={0.84}
        />
      ))}
      {/* Efeitos sintetizados em scripts/gerar-sons.mjs: nenhuma música ou áudio de terceiros. */}
      {cenas.slice(1).map(({ cena, inicio }, i) => (
        <Audio
          key={i}
          name={cena.tipo === "oferta" ? "Efeito: impacto" : "Efeito: passagem"}
          src={staticFile(
            cena.tipo === "oferta" ? "sons/impacto.wav" : "sons/passagem.wav",
          )}
          from={Math.max(0, inicio - (cena.tipo === "oferta" ? 0 : 4))}
          durationInFrames={15}
          volume={cena.tipo === "oferta" ? 0.5 : 0.28}
        />
      ))}
    </AbsoluteFill>
  );
};
