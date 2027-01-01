import {
  Img,
  interpolate,
  staticFile,
  useCurrentFrame,
  useVideoConfig,
} from "remotion";
import { PRODUTOS } from "../anuncios";
import type { IdProduto } from "../tipos";
import { COR } from "../tema";

export const buscarProduto = (id: IdProduto) => {
  const p = PRODUTOS[id];
  if (!p)
    throw new Error(`Produto "${id}" não está cadastrado em src/anuncios.ts`);
  return p;
};

/**
 * Foto real do modelo, sem filtro de cor e sem deformar.
 * O cartão cabe em largura × altura mantendo a proporção da foto; o movimento é só de câmera.
 */
export const FotoProduto: React.FC<{
  produto: IdProduto;
  largura: number;
  altura: number;
  movimento?: "aproxima" | "afasta";
}> = ({ produto, largura, altura, movimento = "aproxima" }) => {
  const frame = useCurrentFrame();
  const { durationInFrames } = useVideoConfig();
  const p = buscarProduto(produto);
  const w = Math.min(largura, altura * p.proporcao);
  const zoom = interpolate(
    frame,
    [0, durationInFrames],
    movimento === "aproxima" ? [1, 1.07] : [1.07, 1],
  );
  return (
    <div
      style={{
        width: w,
        height: w / p.proporcao,
        overflow: "hidden",
        borderRadius: 36,
        boxShadow: `0 0 0 5px ${COR.azul}, 0 0 70px rgba(20,115,255,0.65), 0 30px 60px rgba(0,0,0,0.55)`,
      }}
    >
      <Img
        src={staticFile(`produtos/${p.foto}`)}
        style={{
          display: "block",
          width: "100%",
          height: "100%",
          objectFit: "cover",
          transformOrigin: p.foco,
          scale: zoom,
        }}
      />
    </div>
  );
};
