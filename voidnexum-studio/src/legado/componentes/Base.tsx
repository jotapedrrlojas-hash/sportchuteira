import {
  AbsoluteFill,
  Easing,
  Img,
  interpolate,
  staticFile,
  useCurrentFrame,
  useVideoConfig,
} from "remotion";
import type { CSSProperties, ReactNode } from "react";
import { COR, FONTE } from "../tema";

/** Cenário da loja (quadro do vídeo aprovado, desfocado) com a luz azul. */
export const FundoLoja: React.FC = () => {
  const frame = useCurrentFrame();
  return (
    <AbsoluteFill style={{ backgroundColor: COR.noite }}>
      <Img
        src={staticFile("marca/fundo-loja.jpg")}
        style={{
          width: "100%",
          height: "100%",
          objectFit: "cover",
          scale: 1.1,
          translate: `${frame * -0.4}px 0px`,
        }}
      />
      <AbsoluteFill
        style={{
          background:
            "radial-gradient(900px 700px at 50% 42%, rgba(20,115,255,0.38), transparent 70%), linear-gradient(rgba(5,10,28,0.45), rgba(5,10,28,0.25) 45%, rgba(5,10,28,0.35))",
        }}
      />
    </AbsoluteFill>
  );
};

/** Entrada curta usada por textos, preços e botões. */
export const Entrada: React.FC<{
  atraso?: number;
  style?: CSSProperties;
  children: ReactNode;
}> = ({ atraso = 0, style, children }) => {
  const frame = useCurrentFrame();
  const p = interpolate(frame, [atraso, atraso + 7], [0, 1], {
    easing: Easing.out(Easing.cubic),
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });
  return (
    <div
      style={{
        ...style,
        opacity: p,
        translate: `0px ${(1 - p) * 36}px`,
        scale: 0.94 + p * 0.06,
      }}
    >
      {children}
    </div>
  );
};

export const Titulo: React.FC<{ children: ReactNode; tamanho?: number }> = ({
  children,
  tamanho = 124,
}) => (
  <div
    style={{
      fontFamily: FONTE,
      fontWeight: 800,
      fontSize: tamanho,
      lineHeight: 0.95,
      color: COR.branco,
      textTransform: "uppercase",
      textAlign: "center",
      textShadow: "0 4px 24px rgba(0,0,0,0.75)",
    }}
  >
    {children}
  </div>
);

export const Apoio: React.FC<{ children: ReactNode }> = ({ children }) => (
  <div
    style={{
      fontFamily: FONTE,
      fontWeight: 700,
      fontSize: 54,
      lineHeight: 1.1,
      color: "#cfe6ff",
      textAlign: "center",
      textShadow: "0 2px 14px rgba(0,0,0,0.8)",
    }}
  >
    {children}
  </div>
);

/** Clarão azul de 5 quadros na troca de cena. */
export const Corte: React.FC = () => {
  const frame = useCurrentFrame();
  const { width } = useVideoConfig();
  if (frame > 6) return null;
  return (
    <div
      style={{
        position: "absolute",
        top: 0,
        bottom: 0,
        left: -width,
        width: width * 3,
        opacity: interpolate(frame, [0, 6], [0.4, 0], {
          extrapolateRight: "clamp",
        }),
        background: `linear-gradient(105deg, transparent 38%, ${COR.luz} 50%, transparent 62%)`,
        translate: `${interpolate(frame, [0, 6], [-width * 0.5, width * 0.7])}px 0px`,
      }}
    />
  );
};
