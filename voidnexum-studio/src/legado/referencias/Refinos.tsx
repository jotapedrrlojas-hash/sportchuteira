import { Audio } from "@remotion/media";
import {
  AbsoluteFill,
  Easing,
  interpolate,
  Sequence,
  staticFile,
  useCurrentFrame,
} from "remotion";
import type { ReactNode } from "react";
import { SITE } from "../anuncios";
import { COR, FONTE } from "../tema";
import { Take } from "./Pecas";

/**
 * Preços conferidos em sportschuteiras.com em 01/01/2027 para a F50 League
 * Lamine Yamal, o modelo do vídeo 10 ("Leve mais, pague menos").
 */
const PRECO_1_PAR = "R$149,90";
const PRECO_2_PARES = "R$239,81";

const Quadro: React.FC<{ trilha: string; children: ReactNode }> = ({
  trilha,
  children,
}) => (
  <AbsoluteFill style={{ backgroundColor: "black", overflow: "hidden" }}>
    {children}
    <Audio name="Trilha" src={staticFile(`sons/referencias/${trilha}.wav`)} />
  </AbsoluteFill>
);

/** Etiqueta de preço do primeiro segundo, abaixo da chuteira. */
const Etiqueta: React.FC = () => {
  const frame = useCurrentFrame();
  const opacity = interpolate(frame, [32, 36], [1, 0], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });
  return (
    <div
      style={{
        position: "absolute",
        left: 64,
        top: 1450,
        opacity,
        padding: "10px 30px 14px",
        borderRadius: 14,
        backgroundColor: COR.noite,
        fontFamily: FONTE,
        fontWeight: 800,
        fontSize: 92,
        lineHeight: 1,
        color: COR.branco,
      }}
    >
      {PRECO_1_PAR}
    </div>
  );
};

const Linha: React.FC<{ rotulo: string; preco: string }> = ({
  rotulo,
  preco,
}) => (
  <div
    style={{
      display: "flex",
      justifyContent: "space-between",
      alignItems: "baseline",
      width: 820,
    }}
  >
    <span style={{ fontSize: 96 }}>{rotulo}</span>
    <span style={{ fontSize: 148, color: COR.preco }}>{preco}</span>
  </div>
);

/** Oferta final: entra inteira em 4 quadros, sem fade demorado. */
const OfertaVitrine: React.FC = () => {
  const frame = useCurrentFrame();
  const p = interpolate(frame, [0, 4], [0, 1], {
    easing: Easing.out(Easing.cubic),
    extrapolateRight: "clamp",
  });
  return (
    <AbsoluteFill
      style={{
        background: `linear-gradient(160deg, #000 30%, ${COR.noite} 60%, #0a3a8c 100%)`,
        justifyContent: "center",
        alignItems: "center",
        fontFamily: FONTE,
        fontWeight: 800,
        color: COR.branco,
        lineHeight: 1.1,
      }}
    >
      <div
        style={{
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          translate: `0px ${(1 - p) * 40}px`,
        }}
      >
        <Linha rotulo="1 par" preco={PRECO_1_PAR} />
        <Linha rotulo="2 pares" preco={PRECO_2_PARES} />
        <div style={{ fontSize: 96, color: COR.luz, marginTop: 36 }}>
          Frete grátis
        </div>
        <div
          style={{
            marginTop: 84,
            padding: "26px 64px 32px",
            borderRadius: 20,
            backgroundColor: COR.azul,
            fontSize: 88,
            lineHeight: 1,
          }}
        >
          Escolha seu modelo
        </div>
        <div style={{ marginTop: 40, fontSize: 54, fontWeight: 700 }}>
          {SITE}
        </div>
      </div>
    </AbsoluteFill>
  );
};

/** 10 refinado: abre na lateral e dá uma volta completa antes da oferta. */
const VitrineAdsV2: React.FC = () => (
  <Quadro trilha="10-vitrine-v2-ads">
    <Take
      arquivo="loop-vitrine"
      from={0}
      duracao={135}
      inicio={57}
      x={50}
      y={160}
      largura={630}
    />
    <Take
      arquivo="loop-vitrine"
      from={135}
      duracao={81}
      inicio={0}
      x={50}
      y={160}
      largura={630}
    />
    <Sequence name="Preço" durationInFrames={36}>
      <Etiqueta />
    </Sequence>
    <Sequence name="Oferta" from={216} durationInFrames={75}>
      <OfertaVitrine />
    </Sequence>
  </Quadro>
);

/** 11 refinado: abertura curta, cabedal, solado, calcanhar e par inteiro. */
const ReviewOrganicoV2: React.FC = () => (
  <Quadro trilha="11-review-rapido-v2-organico">
    <Take arquivo="linye" from={0} duracao={35} inicio={44} />
    <Take arquivo="linye" from={35} duracao={130} inicio={216} />
    <Take arquivo="linye" from={165} duracao={70} inicio={484} />
    <Take arquivo="linye" from={235} duracao={60} inicio={688} />
    <Take arquivo="linye" from={295} duracao={55} inicio={799} />
  </Quadro>
);

/** Cadarços → calcanhar → palmilha → lateral → solado → par. */
const DetalhesPremium: React.FC = () => (
  <Quadro trilha="13-detalhes-premium-organico">
    <Take arquivo="vini-preta" from={0} duracao={35} inicio={8} />
    <Take arquivo="vini-preta" from={35} duracao={34} inicio={48} />
    <Take arquivo="vini-preta" from={69} duracao={49} inicio={82} />
    <Take arquivo="vini-preta" from={118} duracao={67} inicio={131} />
    <Take arquivo="vini-preta" from={185} duracao={110} inicio={198} />
    <Take arquivo="vini-preta" from={295} duracao={53} inicio={308} />
    <Take arquivo="vini-par" from={348} duracao={102} inicio={0} />
  </Quadro>
);

/** Take único: calcanhar → solas → travas → lateral do par. */
const Solado360: React.FC = () => (
  <Quadro trilha="15-solado-360-organico">
    <Take arquivo="mbappe-solado" from={0} duracao={360} inicio={4} />
  </Quadro>
);

/** CR7 vermelha (4 s) → branca (6 s), corte na mesma posição. */
const EscolhaUm: React.FC = () => (
  <Quadro trilha="12-escolha-um-organico">
    <Take
      arquivo="escolha-um-seq"
      from={0}
      duracao={300}
      inicio={0}
      x={80}
      y={268}
      largura={569}
    />
  </Quadro>
);

/** Par → solas → lateral → solado → calcanhar → textura. */
const VitrineLoja: React.FC = () => (
  <Quadro trilha="14-vitrine-loja-organico">
    <Take arquivo="mbappe-loja" from={0} duracao={82} inicio={0} />
    <Take arquivo="mbappe-loja" from={82} duracao={99} inicio={205} />
    <Take arquivo="mbappe-loja" from={181} duracao={115} inicio={326} />
    <Take arquivo="mbappe-loja" from={296} duracao={64} inicio={464} />
  </Quadro>
);

/** Falas de public/voz-vini, no quadro em que cada uma entra. */
const FALAS_VINI = [9, 127, 309, 590, 722, 910, 1062];

/** Vídeo de 44 s na ordem original, com narração brasileira e trilha própria. */
const ViniNarrado: React.FC = () => (
  <AbsoluteFill style={{ backgroundColor: "black", overflow: "hidden" }}>
    <Take arquivo="field-a" from={0} duracao={1101} inicio={0} />
    <Take
      arquivo="field-b"
      from={1101}
      duracao={216}
      inicio={0}
      x={70}
      y={336}
      largura={531}
    />
    {FALAS_VINI.map((from, i) => (
      <Audio
        key={from}
        name={`Fala ${i + 1}`}
        src={staticFile(`voz-vini/f${i + 1}.wav`)}
        from={from}
        volume={i === 3 ? 1.05 : 1.25}
      />
    ))}
    <Audio
      name="Trilha"
      src={staticFile("sons/referencias/16-vini-narrado-organico.wav")}
      volume={0.13}
    />
  </AbsoluteFill>
);

export const REFINOS = [
  { id: "10-vitrine-ads-v2", duracao: 291, componente: VitrineAdsV2 },
  {
    id: "11-review-rapido-organico-v2",
    duracao: 350,
    componente: ReviewOrganicoV2,
  },
  { id: "13-detalhes-premium", duracao: 450, componente: DetalhesPremium },
  { id: "15-solado-360", duracao: 360, componente: Solado360 },
  { id: "12-escolha-um", duracao: 300, componente: EscolhaUm },
  { id: "14-vitrine-loja", duracao: 360, componente: VitrineLoja },
  { id: "16-vini-narrado", duracao: 1317, componente: ViniNarrado },
];
