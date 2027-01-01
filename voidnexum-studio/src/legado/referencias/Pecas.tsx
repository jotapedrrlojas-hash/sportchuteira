import { Audio, Video } from "@remotion/media";
import {
  AbsoluteFill,
  interpolate,
  Sequence,
  staticFile,
  useCurrentFrame,
} from "remotion";
import type { ReactNode } from "react";
import { DOIS_PARES, SITE, UM_PAR } from "../anuncios";
import { COR, FONTE, partesPreco } from "../tema";

/** Duração do fechamento de oferta (2 s a 30 fps). */
export const CTA = 60;

/**
 * Um take de um vídeo de origem 720×1280.
 * `x`, `y` e `largura` recortam um quadro 9:16 (em pixels do original):
 * é assim que os textos gravados na imagem ficam de fora.
 */
export const Take: React.FC<{
  arquivo: string;
  from: number;
  duracao: number;
  inicio: number;
  x?: number;
  y?: number;
  largura?: number;
}> = ({ arquivo, from, duracao, inicio, x = 0, y = 0, largura = 720 }) => {
  const k = 1080 / largura;
  return (
    <Video
      name={`${arquivo} · ${inicio}`}
      src={staticFile(`video/referencias/${arquivo}.mp4`)}
      from={from}
      durationInFrames={duracao}
      trimBefore={inicio}
      muted
      style={{
        position: "absolute",
        left: -x * k,
        top: -y * k,
        width: 720 * k,
        height: 1280 * k,
      }}
    />
  );
};

const reais = (c: number) => {
  const p = partesPreco(c);
  return `R$${p.reais},${p.centavos}`;
};

/** Cartão final, sem produto atrás do texto. */
const Oferta: React.FC = () => {
  const frame = useCurrentFrame();
  const opacity = interpolate(frame, [0, 5], [0, 1], {
    extrapolateRight: "clamp",
  });
  const linha = { fontFamily: FONTE, textAlign: "center" as const };
  return (
    <AbsoluteFill
      style={{ backgroundColor: COR.noite, justifyContent: "center" }}
    >
      <div style={{ opacity, color: COR.branco }}>
        <div
          style={{
            ...linha,
            fontWeight: 800,
            fontSize: 190,
            lineHeight: 0.9,
          }}
        >
          OFERTA
          <br />
          DOS CRAQUES
        </div>
        <div
          style={{
            ...linha,
            fontWeight: 800,
            fontSize: 104,
            lineHeight: 1.15,
            marginTop: 70,
          }}
        >
          1 par{" "}
          <span style={{ color: COR.preco }}>{reais(UM_PAR.centavos)}</span>
          <br />2 pares{" "}
          <span style={{ color: COR.preco }}>{reais(DOIS_PARES.centavos)}</span>
        </div>
        <div
          style={{
            ...linha,
            fontWeight: 700,
            fontSize: 72,
            marginTop: 70,
            color: COR.luz,
          }}
        >
          {SITE}
        </div>
      </div>
    </AbsoluteFill>
  );
};

/** Takes + trilha própria; na versão ads, a oferta entra depois do último take. */
export const Montagem: React.FC<{
  id: string;
  duracao: number;
  ads: boolean;
  children: ReactNode;
}> = ({ id, duracao, ads, children }) => (
  <AbsoluteFill style={{ backgroundColor: "black", overflow: "hidden" }}>
    {children}
    {ads ? (
      <Sequence name="Oferta" from={duracao} durationInFrames={CTA}>
        <Oferta />
      </Sequence>
    ) : null}
    <Audio
      name="Trilha"
      src={staticFile(`sons/referencias/${id}-${ads ? "ads" : "organico"}.wav`)}
    />
  </AbsoluteFill>
);
