import { Audio } from "@remotion/media";
import {
  AbsoluteFill,
  Easing,
  Img,
  interpolate,
  OffthreadVideo,
  Sequence,
  staticFile,
  useCurrentFrame,
} from "remotion";
import { FPS, VIDEO_ORIGINAL } from "./locucao";
import { FONTE } from "./tema";

/**
 * Anúncio 05 · filmagem real + selo SportsChuteiras no lugar do BLACK FRIDAY.
 * Textos, tempos (segundos) e falas ficam nestas duas listas.
 */
const AZUL = "#086BFF";
const PRETO = "#050608";
export const DURACAO_CRAQUES = 23 * FPS;

type Linha = { texto: string; tamanho: number; cor?: string };
const TEXTOS: { de: number; ate: number; linhas: Linha[]; site?: string }[] = [
  {
    de: 0,
    ate: 3,
    linhas: [
      { texto: "PROMOÇÃO", tamanho: 110 },
      { texto: "DOS CRAQUES", tamanho: 92, cor: AZUL },
    ],
  },
  {
    de: 3,
    ate: 8,
    linhas: [
      { texto: "1 PAR POR", tamanho: 70 },
      { texto: "R$149,90", tamanho: 142 },
    ],
  },
  {
    de: 8,
    ate: 14,
    linhas: [
      { texto: "2 PARES POR", tamanho: 70 },
      { texto: "R$249,90", tamanho: 142 },
    ],
  },
  {
    de: 14,
    ate: 18,
    linhas: [
      { texto: "ECONOMIZE", tamanho: 60 },
      { texto: "R$49,90", tamanho: 118 },
      { texto: "NA DUPLA", tamanho: 60 },
    ],
  },
  {
    de: 18,
    ate: 23,
    linhas: [
      { texto: "FRETE GRÁTIS", tamanho: 92 },
      { texto: "• MODELOS SELECIONADOS", tamanho: 49 },
    ],
    site: "SPORTSCHUTEIRAS.COM",
  },
];

/**
 * Locução já aprovada nos anúncios 01–04, encaixada na oferta que está na tela.
 * `de`/`ate` são segundos do arquivo original, cortados nas pausas entre as frases.
 */
const LOCUCAO = [
  { fala: "gancho", em: 0, de: 0, ate: 2.97 },
  { fala: "um par por R$149,90", em: 3.25, de: 4.74, ate: 7.1 },
  { fala: "dupla por R$249,90", em: 8.1, de: 7.1, ate: 9.8 },
  { fala: "modelos", em: 18.3, de: 2.98, ate: 4.73 },
];

const q = (s: number) => Math.round(s * FPS);

// O selo original ocupa x 339–743 e y 88–308 em 1080x1920: o cartão precisa cobrir essa área sempre.
const CARTAO = { x: 166, y: 74, largura: 748, altura: 248 };

const entrada = (frame: number, atraso: number) =>
  interpolate(frame, [atraso, atraso + 7], [0, 1], {
    easing: Easing.out(Easing.cubic),
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });

const Mensagem: React.FC<{ linhas: Linha[]; imediato: boolean }> = ({
  linhas,
  imediato,
}) => {
  const frame = useCurrentFrame() + (imediato ? 30 : 0);
  return (
    <div
      style={{
        position: "absolute",
        left: CARTAO.x + 238,
        top: CARTAO.y,
        width: CARTAO.largura - 262,
        height: CARTAO.altura,
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        justifyContent: "center",
      }}
    >
      {linhas.map((l, i) => {
        const p = entrada(frame, i * 2);
        return (
          <div
            key={l.texto}
            style={{
              fontFamily: FONTE,
              fontStyle: "italic",
              fontWeight: 800,
              fontSize: l.tamanho,
              lineHeight: 0.96,
              whiteSpace: "nowrap",
              color: l.cor ?? "#fff",
              opacity: p,
              translate: `${(1 - p) * 34}px 0px`,
            }}
          >
            {l.texto}
          </div>
        );
      })}
    </div>
  );
};

const Site: React.FC<{ texto: string }> = ({ texto }) => {
  const p = entrada(useCurrentFrame(), 5);
  return (
    <div
      style={{
        position: "absolute",
        left: CARTAO.x,
        top: CARTAO.y + CARTAO.altura,
        width: CARTAO.largura,
        height: 82,
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        backgroundColor: AZUL,
        color: "#fff",
        fontFamily: FONTE,
        fontStyle: "italic",
        fontWeight: 800,
        fontSize: 70,
        letterSpacing: 1,
        clipPath: `inset(0 ${(1 - p) * 100}% 0 0)`,
      }}
    >
      {texto}
    </div>
  );
};

/** Traço azul que atravessa a base do cartão a cada troca de mensagem. */
const Traco: React.FC<{ imediato: boolean }> = ({ imediato }) => {
  const p = entrada(useCurrentFrame() + (imediato ? 30 : 0), 0);
  return (
    <div
      style={{
        position: "absolute",
        left: CARTAO.x,
        top: CARTAO.y + CARTAO.altura - 8,
        width: CARTAO.largura * p,
        height: 8,
        backgroundColor: AZUL,
      }}
    />
  );
};

const falando = (f: number) =>
  LOCUCAO.some(
    ({ em, de, ate }) => f >= q(em) - 4 && f <= q(em + ate - de) + 4,
  );

export const PromocaoCraques: React.FC = () => (
  <AbsoluteFill style={{ backgroundColor: "#000" }}>
    {/* Master 1080x1920 da filmagem (arquivo de origem veio truncado em 22,3 s: 3% mais lento para fechar 23 s).
        O áudio original foi retirado: falava em Black, brinde e contato de outra loja. */}
    <OffthreadVideo
      name="Filmagem real"
      muted
      src={staticFile("video/filmagem-chuteiras.mp4")}
      style={{ width: "100%", height: "100%", objectFit: "cover" }}
    />
    <div
      style={{
        position: "absolute",
        left: CARTAO.x,
        top: CARTAO.y,
        width: CARTAO.largura,
        height: CARTAO.altura,
        backgroundColor: PRETO,
      }}
    />
    {TEXTOS.map((t, i) => (
      <Sequence
        key={t.de}
        name={`${t.de}–${t.ate}s · ${t.linhas.map((l) => l.texto).join(" ")}`}
        from={q(t.de)}
        durationInFrames={q(t.ate) - q(t.de)}
      >
        <Traco imediato={i === 0} />
        <Mensagem linhas={t.linhas} imediato={i === 0} />
        {t.site ? <Site texto={t.site} /> : null}
      </Sequence>
    ))}
    <Img
      name="Logo oficial"
      src={staticFile("marca/logo-selo.png")}
      style={{
        position: "absolute",
        left: CARTAO.x + 12,
        top: CARTAO.y + 10,
        width: 222,
        height: 222,
      }}
    />

    {LOCUCAO.map(({ fala, em, de, ate }) => (
      <Audio
        key={fala}
        name={`Locução aprovada: ${fala}`}
        src={staticFile(VIDEO_ORIGINAL)}
        from={q(em)}
        trimBefore={q(de)}
        durationInFrames={q(ate) - q(de)}
        volume={0.86}
      />
    ))}
    <Audio
      name="Trilha sintetizada (scripts/gerar-trilha.mjs)"
      src={staticFile("sons/trilha-craques.wav")}
      volume={(f) =>
        interpolate(
          [-6, -3, 0, 3, 6].filter((d) => falando(f + d)).length,
          [0, 5],
          [0.46, 0.14],
        )
      }
    />
    {TEXTOS.slice(1).map((t) => (
      <Audio
        key={t.de}
        name="Efeito: passagem"
        src={staticFile("sons/passagem.wav")}
        from={q(t.de) - 4}
        durationInFrames={12}
        volume={0.26}
      />
    ))}
  </AbsoluteFill>
);
