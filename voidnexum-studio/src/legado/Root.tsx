import { Composition, Folder } from "remotion";
import { ANUNCIOS } from "./anuncios";
import { AnuncioVideo } from "./AnuncioVideo";
import { FPS, montar } from "./locucao";
import { DURACAO_CRAQUES, PromocaoCraques } from "./PromocaoCraques";
import { REFERENCIAS } from "./referencias/Composicoes";
import { CTA } from "./referencias/Pecas";
import { REFINOS } from "./referencias/Refinos";

/** Uma composição por item da lista: novos anúncios aparecem aqui sozinhos. */
export const RemotionRoot: React.FC = () => (
  <>
    <Folder name="Anuncios">
      {ANUNCIOS.map((anuncio) => (
        <Composition
          key={anuncio.id}
          id={anuncio.id}
          component={AnuncioVideo}
          width={1080}
          height={1920}
          fps={FPS}
          durationInFrames={montar(anuncio).total}
          defaultProps={{ id: anuncio.id }}
        />
      ))}
      <Composition
        id="05-promocao-craques"
        component={PromocaoCraques}
        width={1080}
        height={1920}
        fps={FPS}
        durationInFrames={DURACAO_CRAQUES}
      />
    </Folder>
    <Folder name="Referencias">
      {REFERENCIAS.flatMap(({ id, duracao, componente }) =>
        [false, true].map((ads) => (
          <Composition
            key={`${id}-${ads}`}
            id={`${id}-${ads ? "ads" : "organico"}`}
            component={componente}
            width={1080}
            height={1920}
            fps={FPS}
            durationInFrames={duracao + (ads ? CTA : 0)}
            defaultProps={{ ads }}
          />
        )),
      )}
    </Folder>
    <Folder name="Refinos">
      {REFINOS.map(({ id, duracao, componente }) => (
        <Composition
          key={id}
          id={id}
          component={componente}
          width={1080}
          height={1920}
          fps={FPS}
          durationInFrames={duracao}
        />
      ))}
    </Folder>
  </>
);
