import { useEffect, useState } from "react";
import { cancelRender, useDelayRender } from "remotion";
import arquivo from "./barlow-condensed-800-italic.ttf";

export const FONTE = "Barlow Craques";
export const ROTULO = "Arial, Helvetica, sans-serif";

let carga: Promise<unknown> | null = null;
const carregar = () =>
  (carga ??= new FontFace(FONTE, `url(${arquivo})`).load().then((f) => {
    document.fonts.add(f);
  }));

/** Segura a exportação até a fonte do lote estar pronta; sem ela as medidas saem erradas. */
export const useFonte = () => {
  const { delayRender, continueRender } = useDelayRender();
  const [pronta, setPronta] = useState(false);
  const [espera] = useState(() => delayRender("Fonte das imagens"));
  useEffect(() => {
    carregar().then(() => setPronta(true), cancelRender);
  }, []);
  useEffect(() => {
    if (pronta) continueRender(espera);
  }, [pronta, espera, continueRender]);
  return pronta;
};

let tela: CanvasRenderingContext2D | null = null;
/** Maior tamanho de letra, até o máximo, em que o texto cabe na largura. */
export const caber = (
  texto: string,
  largura: number,
  maximo: number,
  rotulo = false,
) => {
  tela ??= document.createElement("canvas").getContext("2d")!;
  tela.font = rotulo ? `700 100px ${ROTULO}` : `100px "${FONTE}"`;
  // O rótulo tem 1,3 px de espaço entre letras, que o canvas não conta.
  const espacos = rotulo ? texto.length * 1.3 : 0;
  const medida = tela.measureText(texto).width / 100;
  return medida ? Math.min(maximo, (largura - espacos) / medida) : maximo;
};
