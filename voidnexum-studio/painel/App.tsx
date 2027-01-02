import { useEffect, useState } from "react";
import { api, Provedor, useLoja } from "./loja.tsx";
import { Icone } from "./pecas.tsx";
import type { NomeIcone } from "./pecas.tsx";
import { Biblioteca } from "./telas/Biblioteca.tsx";
import { Catalogo } from "./telas/Catalogo.tsx";
import { Criar } from "./telas/Criar.tsx";
import { Criativos } from "./telas/Criativos.tsx";
import { Editor } from "./telas/Editor.tsx";
import { Fila } from "./telas/Fila.tsx";
import { ImagemEditor } from "./telas/ImagemEditor.tsx";
import { Imagens } from "./telas/Imagens.tsx";
import { Prontas } from "./telas/Prontas.tsx";

const useRota = () => {
  const [h, setH] = useState(location.hash);
  useEffect(() => {
    const f = () => setH(location.hash);
    addEventListener("hashchange", f);
    return () => removeEventListener("hashchange", f);
  }, []);
  const [tela, id] = h.replace(/^#\/?/, "").split("/");
  return { tela: tela || "biblioteca", id };
};
const MENU: [string, NomeIcone, string][] = [
  ["biblioteca", "biblioteca", "Biblioteca"],
  ["catalogo", "loja", "Catálogo"],
  ["criar", "criar", "Novo criativo"],
  ["criativos", "criativos", "Criativos"],
  ["imagens", "imagens", "Imagens"],
  ["prontas", "prontas", "Composições prontas"],
  ["fila", "fila", "Exportações"],
];

const Casca: React.FC = () => {
  const { tela, id } = useRota();
  const { motor, online, trabalhos, avisos, tentar } = useLoja();
  const ativos = trabalhos.filter(
    (t) => t.status === "fila" || t.status === "processando",
  ).length;
  const rodando = trabalhos.find((t) => t.status === "processando");
  useEffect(() => {
    // Chaves de propósito: o Chrome novo devolve uma Promise aqui.
    void window.scrollTo(0, 0);
  }, [tela, id]);

  return (
    <div className="casca">
      <aside>
        <a className="marca" href="#/biblioteca">
          <svg viewBox="0 0 32 32" aria-hidden="true">
            <path d="M5 7l11 19L27 7M11 7l5 9 5-9" />
          </svg>
          <span>
            VOIDNEXUM <em>Studio</em>
          </span>
        </a>
        <nav aria-label="Principal">
          {MENU.map(([k, ic, nome]) => (
            <a
              key={k}
              href={`#/${k}`}
              aria-current={
                tela === k ||
                (k === "criativos" && tela === "editor") ||
                (k === "imagens" && tela === "imagem")
                  ? "page"
                  : undefined
              }
            >
              <Icone nome={ic} />
              <span>{nome}</span>
              {k === "fila" && ativos ? <b>{ativos}</b> : null}
            </a>
          ))}
        </nav>
        <div className="motor" role="status">
          {!online ? (
            <p className="ruim">Sem conexão com o estúdio. Reconectando…</p>
          ) : motor.estado === "erro" ? (
            <>
              <p className="ruim">O motor de vídeo falhou</p>
              <small>{motor.erro}</small>
              <button
                className="pequeno"
                onClick={() =>
                  void tentar(() => api("POST", "motor/refazer", {}))
                }
              >
                Tentar de novo
              </button>
            </>
          ) : motor.estado === "preparando" ? (
            <>
              <p>Preparando o motor de vídeo</p>
              <progress value={motor.progresso} />
            </>
          ) : rodando ? (
            <a href="#/fila">
              <p title={rodando.nome}>{rodando.nome}</p>
              {rodando.tipo === "imagem" ? (
                <progress />
              ) : (
                <progress value={rodando.progresso} />
              )}
            </a>
          ) : (
            <p className="quieto">Motor pronto, fila vazia</p>
          )}
        </div>
      </aside>
      <main>
        {tela === "catalogo" ? (
          <Catalogo />
        ) : tela === "criar" ? (
          <Criar />
        ) : tela === "criativos" ? (
          <Criativos lote={id} />
        ) : tela === "editor" ? (
          <Editor key={id} id={id} />
        ) : tela === "imagens" ? (
          <Imagens lote={id} />
        ) : tela === "imagem" ? (
          <ImagemEditor key={id} id={id} />
        ) : tela === "prontas" ? (
          <Prontas />
        ) : tela === "fila" ? (
          <Fila />
        ) : (
          <Biblioteca />
        )}
      </main>
      <div className="avisos" role="alert">
        {avisos.map((a) => (
          <p key={a.id} className={a.erro ? "ruim" : ""}>
            {a.texto}
          </p>
        ))}
      </div>
    </div>
  );
};

export const App: React.FC = () => (
  <Provedor>
    <Casca />
  </Provedor>
);
