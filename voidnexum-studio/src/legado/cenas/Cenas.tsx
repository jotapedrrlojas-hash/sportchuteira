import { Video } from "@remotion/media";
import {
  AbsoluteFill,
  Easing,
  Img,
  interpolate,
  staticFile,
  useCurrentFrame,
} from "remotion";
import { SITE, SLOGAN } from "../anuncios";
import { Apoio, Entrada, FundoLoja, Titulo } from "../componentes/Base";
import { buscarProduto, FotoProduto } from "../componentes/FotoProduto";
import { economiaDaDupla, PlacaPreco, SeloFrete } from "../componentes/Preco";
import { VIDEO_ORIGINAL } from "../locucao";
import { COR, FONTE } from "../tema";
import type { Cena } from "../tipos";

type De<T extends Cena["tipo"]> = Extract<Cena, { tipo: T }>;

const coluna: React.CSSProperties = {
  position: "absolute",
  left: 70,
  right: 70,
  display: "flex",
  flexDirection: "column",
  alignItems: "center",
};

/** Take original sem nada sobre as mãos ou a chuteira do apresentador. */
export const CenaVendedor: React.FC<{
  cena: De<"vendedor">;
  corteOrigem: number;
  precoEm: number;
}> = ({ cena, corteOrigem, precoEm }) => (
  <AbsoluteFill style={{ backgroundColor: COR.noite }}>
    <Video
      muted
      src={staticFile(VIDEO_ORIGINAL)}
      trimBefore={corteOrigem}
      objectFit="cover"
      style={{ width: "100%", height: "100%" }}
    />
    <AbsoluteFill
      style={{
        background: "linear-gradient(rgba(5,10,28,0.75), transparent 17%)",
      }}
    />
    {cena.titulo ? (
      <div style={{ ...coluna, top: 110 }}>
        <Entrada>
          <Titulo tamanho={92}>{cena.titulo}</Titulo>
        </Entrada>
      </div>
    ) : null}
    {cena.oferta ? (
      <div style={{ ...coluna, top: 1340 }}>
        <PlacaPreco compacta oferta={cena.oferta} atraso={precoEm} />
      </div>
    ) : null}
  </AbsoluteFill>
);

export const CenaProduto: React.FC<{ cena: De<"produto"> }> = ({ cena }) => {
  const p = buscarProduto(cena.produto);
  return (
    <AbsoluteFill>
      <FundoLoja />
      <div style={{ ...coluna, top: 150 }}>
        <Entrada>
          <Titulo>{p.nome}</Titulo>
        </Entrada>
        <Entrada atraso={3}>
          <Apoio>{p.detalhe}</Apoio>
        </Entrada>
      </div>
      <div
        style={{ ...coluna, top: 360, height: 1070, justifyContent: "center" }}
      >
        <FotoProduto
          produto={cena.produto}
          largura={900}
          altura={1070}
          movimento={cena.movimento}
        />
      </div>
    </AbsoluteFill>
  );
};

export const CenaVersus: React.FC<{ cena: De<"versus"> }> = ({ cena }) => {
  const frame = useCurrentFrame();
  const lado = interpolate(frame, [0, 9], [260, 0], {
    easing: Easing.out(Easing.cubic),
    extrapolateRight: "clamp",
  });
  return (
    <AbsoluteFill>
      <FundoLoja />
      <div style={{ ...coluna, top: 190 }}>
        <Entrada>
          <Titulo tamanho={140}>{cena.titulo}</Titulo>
        </Entrada>
      </div>
      {cena.produtos.map((id, i) => (
        <div
          key={id}
          style={{
            position: "absolute",
            top: 420,
            left: i === 0 ? 50 : 550,
            width: 480,
            translate: `${i === 0 ? -lado : lado}px 0px`,
          }}
        >
          <div
            style={{
              height: 640,
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            <FotoProduto
              produto={id}
              largura={480}
              altura={640}
              movimento={i === 0 ? "aproxima" : "afasta"}
            />
          </div>
          <div style={{ marginTop: 40 }}>
            <Titulo tamanho={84}>{buscarProduto(id).nome}</Titulo>
          </div>
        </div>
      ))}
      <div style={{ ...coluna, top: 665 }}>
        <Entrada atraso={6}>
          <div
            style={{
              width: 150,
              height: 150,
              borderRadius: 75,
              background: COR.azul,
              boxShadow: `0 0 0 8px ${COR.noite}, 0 0 60px ${COR.luz}`,
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              color: "#fff",
              fontFamily: FONTE,
              fontWeight: 800,
              fontSize: 92,
              paddingBottom: 8,
              boxSizing: "border-box",
            }}
          >
            VS
          </div>
        </Entrada>
      </div>
    </AbsoluteFill>
  );
};

export const CenaOferta: React.FC<{ cena: De<"oferta"> }> = ({ cena }) => {
  const varias = cena.produtos.length > 1;
  const economia = economiaDaDupla(cena.ofertas);
  const cheia = cena.ofertas.length > 1;
  return (
    <AbsoluteFill>
      <FundoLoja />
      <div
        style={{
          ...coluna,
          top: 150,
          bottom: 400,
          justifyContent: "space-evenly",
        }}
      >
        <Entrada>
          <Titulo>{cena.titulo}</Titulo>
        </Entrada>
        <div
          style={{
            display: "flex",
            gap: 36,
            alignItems: "center",
            justifyContent: "center",
          }}
        >
          {cena.produtos.map((id, i) => (
            <FotoProduto
              key={id}
              produto={id}
              largura={varias ? 450 : 800}
              altura={cheia ? 520 : varias ? 600 : 780}
              movimento={i % 2 ? "afasta" : "aproxima"}
            />
          ))}
        </div>
        <div
          style={{
            display: "flex",
            flexDirection: "column",
            alignItems: "center",
            gap: 26,
          }}
        >
          {cena.ofertas.map((o, i) => (
            <PlacaPreco
              key={o.pares}
              oferta={o}
              atraso={4 + i * 6}
              compacta={cheia}
            />
          ))}
          {economia ? (
            <Entrada atraso={16}>
              <Apoio>{economia}</Apoio>
            </Entrada>
          ) : null}
          {cena.freteGratis ? <SeloFrete atraso={20} /> : null}
        </div>
      </div>
    </AbsoluteFill>
  );
};

export const CenaCta: React.FC<{ cena: De<"cta"> }> = ({ cena }) => {
  const frame = useCurrentFrame();
  const pulso = 1 + 0.025 * Math.sin(Math.max(0, frame - 14) / 5);
  return (
    <AbsoluteFill>
      <FundoLoja />
      <div
        style={{
          ...coluna,
          top: 190,
          bottom: 400,
          justifyContent: "space-evenly",
        }}
      >
        <Entrada>
          <Img
            src={staticFile("marca/logo.png")}
            style={{
              display: "block",
              width: cena.ofertas.length > 1 ? 390 : 520,
              borderRadius: 40,
              boxShadow: `0 0 0 4px ${COR.azul}, 0 0 60px rgba(20,115,255,0.6)`,
            }}
          />
        </Entrada>
        <Entrada atraso={3}>
          <Titulo>{cena.titulo}</Titulo>
        </Entrada>
        <div
          style={{
            display: "flex",
            flexDirection: "column",
            alignItems: "center",
            gap: 24,
          }}
        >
          {cena.ofertas.map((o, i) => (
            <PlacaPreco key={o.pares} oferta={o} atraso={6 + i * 4} compacta />
          ))}
          {cena.freteGratis ? <SeloFrete atraso={12} /> : null}
        </div>
        <Entrada atraso={10}>
          <div
            style={{
              scale: pulso,
              padding: "20px 70px 28px",
              borderRadius: 80,
              background: "#fff",
              color: COR.noite,
              fontFamily: FONTE,
              fontWeight: 800,
              fontSize: 88,
              lineHeight: 1,
              textTransform: "uppercase",
              whiteSpace: "nowrap",
            }}
          >
            {cena.botao}
          </div>
        </Entrada>
        <Entrada atraso={13}>
          <Titulo tamanho={84}>
            <span style={{ textTransform: "none" }}>{SITE}</span>
          </Titulo>
          <Apoio>{SLOGAN}</Apoio>
        </Entrada>
      </div>
    </AbsoluteFill>
  );
};
