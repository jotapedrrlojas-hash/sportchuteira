import { duracaoTotal } from "../../compartilhado/montagem.ts";
import { TEMPLATES } from "../../compartilhado/templates.ts";
import type { Criativo, Trabalho } from "../../compartilhado/tipos.ts";
import { api, useLoja } from "../loja.tsx";
import { Confirmar, Icone, segundos, Vazio } from "../pecas.tsx";

export const ROTULO: Record<Trabalho["status"], string> = {
  fila: "Na fila",
  processando: "Renderizando",
  concluido: "Pronto",
  erro: "Falhou",
  cancelado: "Cancelado",
};

export const Criativos: React.FC<{ lote?: string }> = ({ lote }) => {
  const { criativos, trabalhos, mapa, mudar, tentar, avisar } = useLoja();
  const lista = lote ? criativos.filter((c) => c.lote === lote) : criativos;
  const ultimo = (id: string) => trabalhos.find((t) => t.criativoId === id);
  const renderizar = (c: Criativo) =>
    tentar(async () => {
      await api("POST", "trabalhos", { criativoId: c.id });
      avisar(`“${c.nome}” entrou na fila.`);
    });

  return (
    <section className="tela">
      <header className="topo">
        <h1>{lote ? "Variações do lote" : "Criativos"}</h1>
        {lote ? (
          <a className="botao" href="#/criativos">
            Ver todos
          </a>
        ) : (
          <a className="botao principal" href="#/criar">
            <Icone nome="criar" /> Novo criativo
          </a>
        )}
      </header>
      {lista.length ? (
        <ul className="linhas">
          {lista.map((c) => {
            const t = ultimo(c.id);
            const capa = mapa.get(c.dados.takes[0]?.takeId)?.mini;
            return (
              <li key={c.id}>
                <a
                  href={`#/editor/${c.id}`}
                  className="linha-capa"
                  tabIndex={-1}
                  aria-hidden="true"
                >
                  {capa ? <img src={capa} alt="" /> : null}
                </a>
                <div className="linha-nome">
                  <a href={`#/editor/${c.id}`}>
                    <strong>{c.nome}</strong>
                  </a>
                  <small>
                    {TEMPLATES[c.dados.template].nome} ·{" "}
                    {segundos(duracaoTotal(c.dados))}
                    {c.dados.textos.gancho
                      ? ` · “${c.dados.textos.gancho}”`
                      : ""}
                  </small>
                </div>
                {t ? (
                  <a
                    href="#/fila"
                    className={`selo s-${t.status === "concluido" && t.aprovacao === "reprovado" ? "erro" : t.status}`}
                  >
                    {t.status === "processando"
                      ? `${Math.round(t.progresso * 100)}%`
                      : t.status === "concluido" && t.aprovacao !== "pendente"
                        ? t.aprovacao === "aprovado"
                          ? "Aprovado"
                          : "Reprovado"
                        : ROTULO[t.status]}
                  </a>
                ) : null}
                <button className="pequeno" onClick={() => void renderizar(c)}>
                  Renderizar
                </button>
                <button
                  className="so-icone"
                  title="Duplicar"
                  aria-label={`Duplicar ${c.nome}`}
                  onClick={() =>
                    void tentar(async () => {
                      const r = await api<{ criativo: Criativo }>(
                        "POST",
                        `criativos/${c.id}/duplicar`,
                        {},
                      );
                      mudar((s) => ({
                        criativos: [r.criativo, ...s.criativos],
                      }));
                    })
                  }
                >
                  <Icone nome="copiar" />
                </button>
                <Confirmar
                  rotulo={`Excluir ${c.nome}`}
                  pergunta="Excluir?"
                  aoConfirmar={() =>
                    void tentar(async () => {
                      await api("DELETE", `criativos/${c.id}`);
                      mudar((s) => ({
                        criativos: s.criativos.filter((x) => x.id !== c.id),
                      }));
                    })
                  }
                />
              </li>
            );
          })}
        </ul>
      ) : (
        <Vazio titulo="Nenhum criativo ainda">
          <a className="botao principal" href="#/criar">
            Criar o primeiro
          </a>
        </Vazio>
      )}
    </section>
  );
};
