import { Composition, Folder } from "remotion";
import { FORMATOS, novaImagem } from "../compartilhado/imagens.ts";
import { linhaDoTempo } from "../compartilhado/montagem.ts";
import { novoCriativo } from "../compartilhado/templates.ts";
import { ALTURA, FPS, LARGURA } from "../compartilhado/tipos.ts";
import type { PropsCriativo } from "../compartilhado/tipos.ts";
import { Criativo } from "./estudio/Criativo";
import { Cartaz } from "./imagens/Cartaz";
import { RemotionRoot as Fabrica } from "./legado/Root";

const vazio: PropsCriativo = {
  ...novoCriativo("anuncio", { nome: "", takes: [] }),
  takes: [],
  trilha: { url: null, volume: 1 },
};

export const Raiz: React.FC = () => (
  <>
    <Fabrica />
    <Folder name="Estudio">
      <Composition
        id="criativo"
        component={Criativo}
        width={LARGURA}
        height={ALTURA}
        fps={FPS}
        durationInFrames={30}
        defaultProps={vazio}
        calculateMetadata={({ props }) => ({
          durationInFrames: linhaDoTempo(props).total,
        })}
      />
      <Composition
        id="imagem"
        component={Cartaz}
        width={LARGURA}
        height={ALTURA}
        fps={FPS}
        durationInFrames={1}
        defaultProps={{ ...novaImagem("individual"), formato: "1080x1920" }}
        calculateMetadata={({ props }) => ({
          width: FORMATOS[props.formato].largura,
          height: FORMATOS[props.formato].altura,
        })}
      />
    </Folder>
  </>
);
