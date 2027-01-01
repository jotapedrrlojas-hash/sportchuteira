import { Player } from "@remotion/player";
import { useState } from "react";
import { ALTURA, FPS, LARGURA } from "../../compartilhado/tipos.ts";
import { PRONTAS } from "../../src/catalogo.ts";
import type { Pronta } from "../../src/catalogo.ts";
import { api, useLoja } from "../loja.tsx";
import { segundos } from "../pecas.tsx";

const GRUPOS = ["Anúncios", "Referências", "Refinos e novos"] as const;

export const Prontas: React.FC = () => {
  const { tentar, avisar } = useLoja();
  const [p, setP] = useState<Pronta>(PRONTAS[PRONTAS.length - 1]);
  return (
    <section className="tela">
      <header className="topo">
        <h1>Composições prontas</h1>
      </header>
      <p className="quieto intro">
        As composições originais da fábrica, com os mesmos cortes, textos e
        trilhas. Dá para assistir e renderizar; para mudar algo, use um
        template.
      </p>
      <div className="prontas">
        <div className="palco">
          <Player
            key={p.id}
            component={p.componente}
            inputProps={p.props}
            durationInFrames={p.duracao}
            fps={FPS}
            compositionWidth={LARGURA}
            compositionHeight={ALTURA}
            controls
            acknowledgeRemotionLicense
            style={{ width: "100%" }}
          />
          <div className="palco-pe">
            <div className="linha-nome">
              <strong>{p.id}</strong>
              <small>{segundos(p.duracao / FPS)}</small>
            </div>
            <button
              className="principal"
              onClick={() =>
                void tentar(async () => {
                  await api("POST", "trabalhos", { composicao: p.id });
                  avisar(`“${p.id}” entrou na fila.`);
                })
              }
            >
              Renderizar
            </button>
          </div>
        </div>
        <div>
          {GRUPOS.map((g) => (
            <div key={g} className="grupo">
              <h2>{g}</h2>
              <ul className="escolhas">
                {PRONTAS.filter((x) => x.grupo === g).map((x) => (
                  <li key={x.id}>
                    <button
                      aria-pressed={x.id === p.id}
                      onClick={() => setP(x)}
                    >
                      <span>{x.id}</span>
                      <small>{segundos(x.duracao / FPS)}</small>
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
};
