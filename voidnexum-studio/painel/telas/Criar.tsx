import { useState } from "react";
import { novoCriativo, TEMPLATES } from "../../compartilhado/templates.ts";
import { TEMPLATES_ID } from "../../compartilhado/tipos.ts";
import type {
  Criativo,
  Dados,
  Take,
  TemplateId,
  TemplateSalvo,
} from "../../compartilhado/tipos.ts";
import { cabeInteira } from "../foto.ts";
import { api, useLoja } from "../loja.tsx";
import { Confirmar, Vazio } from "../pecas.tsx";

/** Desenho do ritmo do template: takes em cinza, oferta no fim. */
const Esquema: React.FC<{ id: TemplateId }> = ({ id }) => {
  const t = TEMPLATES[id];
  return (
    <div className={`esquema e-${id}`} aria-hidden="true">
      {id === "comparacao" ? <i className="dividido" /> : null}
      {t.espacos.map((e, i) => (
        <i key={i} style={{ flexGrow: e.duracao }} />
      ))}
      {t.oferta.ativa ? <i className="oferta" /> : null}
    </div>
  );
};

export const Criar: React.FC = () => {
  const { takes, templates, mudar, tentar } = useLoja();
  const [tpl, setTpl] = useState<TemplateId>("anuncio");
  const modelos = new Map<string, Take[]>();
  for (const t of takes)
    if (t.midia.tipo !== "audio" && (t.marca || t.modelo)) {
      const k = `${t.marca} ${t.modelo}`.trim();
      modelos.set(k, [...(modelos.get(k) ?? []), t]);
    }
  const nomes = [...modelos.keys()].sort((a, b) => a.localeCompare(b, "pt-BR"));
  const [a, setA] = useState("");
  const [b, setB] = useState("");
  const A = a || nomes[0];
  const B = b || nomes.find((n) => n !== A) || "";
  const trilha =
    takes.find(
      (t) =>
        t.midia.tipo === "audio" &&
        t.nome.toLowerCase().includes(tpl === "comparacao" ? "escolha" : tpl),
    ) ?? takes.find((t) => t.midia.tipo === "audio");

  const criar = (nome: string, dados: Dados) =>
    tentar(async () => {
      const r = await api<{ criativo: Criativo }>("POST", "criativos", {
        nome: nome.slice(0, 100),
        dados,
      });
      mudar((s) => ({ criativos: [r.criativo, ...s.criativos] }));
      location.hash = `#/editor/${r.criativo.id}`;
    });
  /** Foto de produto nasce inteira; a que encosta na borda segue preenchendo a tela. */
  const montar = async (nome: string, dados: Dados) => {
    const porId = new Map(takes.map((t) => [t.id, t]));
    const prontos = await Promise.all(
      dados.takes.map(async (t) => {
        const fonte = porId.get(t.takeId);
        return fonte && (await cabeInteira(fonte))
          ? { ...t, inteira: true }
          : t;
      }),
    );
    await criar(nome, { ...dados, takes: prontos });
  };
  const escolha = (
    valor: string,
    aoMudar: (v: string) => void,
    rotulo: string,
  ) => (
    <label>
      {rotulo}
      <select value={valor} onChange={(e) => aoMudar(e.target.value)}>
        {nomes.map((n) => (
          <option key={n} value={n}>
            {n} ({modelos.get(n)!.length})
          </option>
        ))}
      </select>
    </label>
  );

  return (
    <section className="tela estreita">
      <header className="topo">
        <h1>Novo criativo</h1>
      </header>
      <div className="modelos" role="radiogroup" aria-label="Template">
        {TEMPLATES_ID.map((id) => (
          <button
            key={id}
            role="radio"
            aria-checked={tpl === id}
            className="modelo"
            onClick={() => setTpl(id)}
          >
            <Esquema id={id} />
            <strong>{TEMPLATES[id].nome}</strong>
            <span>{TEMPLATES[id].descricao}</span>
          </button>
        ))}
      </div>
      {nomes.length ? (
        <form
          className="criar-pe"
          onSubmit={(e) => {
            e.preventDefault();
            const nome = tpl === "comparacao" ? `${A} × ${B}` : A;
            void montar(
              `${TEMPLATES[tpl].nome} · ${nome}`,
              novoCriativo(
                tpl,
                { nome: A, takes: modelos.get(A)! },
                tpl === "comparacao"
                  ? { nome: B, takes: modelos.get(B) ?? [] }
                  : undefined,
                trilha?.id ?? null,
              ),
            );
          }}
        >
          {escolha(A, setA, tpl === "comparacao" ? "Modelo A" : "Modelo")}
          {tpl === "comparacao" ? escolha(B, setB, "Modelo B") : null}
          <button className="principal">Montar e abrir no editor</button>
        </form>
      ) : (
        <Vazio titulo="Importe mídias com marca e modelo para começar">
          <a className="botao" href="#/biblioteca">
            Ir para a biblioteca
          </a>
        </Vazio>
      )}
      <div className="grupo">
        <h2>Meus templates</h2>
        {templates.length ? (
          <ul className="linhas">
            {templates.map((t) => (
              <li key={t.id}>
                <div className="linha-nome">
                  <strong>{t.nome}</strong>
                  <small>{TEMPLATES[t.dados.template].nome}</small>
                </div>
                <button
                  className="pequeno"
                  onClick={() => void criar(t.nome, t.dados)}
                >
                  Usar template
                </button>
                <Confirmar
                  rotulo={`Remover ${t.nome}`}
                  pergunta="Remover?"
                  aoConfirmar={() =>
                    void tentar(async () => {
                      const r = await api<{ templates: TemplateSalvo[] }>(
                        "DELETE",
                        `templates/${t.id}`,
                      );
                      mudar(() => r);
                    })
                  }
                />
              </li>
            ))}
          </ul>
        ) : (
          <p className="quieto">
            No editor, use “Salvar como template” para guardar textos, cores e
            oferta e reaproveitar aqui.
          </p>
        )}
      </div>
    </section>
  );
};
