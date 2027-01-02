import { Thumbnail } from "@remotion/player";
import { useState } from "react";
import {
  FORMATOS,
  IDS_FORMATO,
  IDS_IMAGEM,
  loteCraques,
  novaImagem,
  pendencia,
  TEMPLATES_IMAGEM,
} from "../../compartilhado/imagens.ts";
import type {
  DadosImagem,
  Formato,
  Imagem,
  TemplateImagem,
} from "../../compartilhado/imagens.ts";
import { Cartaz } from "../../src/imagens/Cartaz.tsx";
import { api, useLoja } from "../loja.tsx";
import { Confirmar, Icone, Vazio } from "../pecas.tsx";
import { ROTULO } from "./Criativos.tsx";
import { Ver } from "./Fila.tsx";

/** A mesma composição que gera o PNG, em tamanho de tela. */
export const PreviaImagem: React.FC<{
  dados: DadosImagem;
  formato: Formato;
}> = ({ dados, formato }) => (
  <Thumbnail
    component={Cartaz}
    inputProps={{ ...dados, formato }}
    compositionWidth={FORMATOS[formato].largura}
    compositionHeight={FORMATOS[formato].altura}
    durationInFrames={1}
    fps={30}
    frameToDisplay={0}
    style={{ width: "100%" }}
  />
);

/** Situação do último arquivo de cada formato. */
export const Exportados: React.FC<{ id: string }> = ({ id }) => {
  const { trabalhos } = useLoja();
  const [vendo, setVendo] = useState<string | null>(null);
  return (
    <div className="exportados">
      {IDS_FORMATO.map((f) => {
        const t = trabalhos.find((x) => x.imagemId === id && x.formato === f);
        if (!t) return null;
        const pronto = t.status === "concluido";
        const classe =
          pronto && t.aprovacao === "reprovado" ? "erro" : t.status;
        const texto = `${FORMATOS[f].nome}: ${
          pronto && t.aprovacao !== "pendente"
            ? t.aprovacao === "aprovado"
              ? "aprovado"
              : "reprovado"
            : ROTULO[t.status].toLowerCase()
        }`;
        return pronto ? (
          <button
            key={f}
            className={`selo s-${classe}`}
            onClick={() => setVendo(t.id)}
          >
            {texto}
          </button>
        ) : (
          <a key={f} href="#/fila" className={`selo s-${classe}`}>
            {texto}
          </a>
        );
      })}
      {vendo ? <Ver id={vendo} aoFechar={() => setVendo(null)} /> : null}
    </div>
  );
};

const exemplos = loteCraques();
const EXEMPLO: Record<TemplateImagem, DadosImagem> = {
  individual: exemplos[0].dados,
  craques: exemplos[3].dados,
  dupla: exemplos[6].dados,
  premium: exemplos[9].dados,
};

export const Imagens: React.FC<{ lote?: string }> = ({ lote }) => {
  const { imagens, mudar, tentar, avisar } = useLoja();
  const [formato, setFormato] = useState<Formato>("1080x1920");
  const [ocupado, setOcupado] = useState(false);
  const lista = lote ? imagens.filter((i) => i.lote === lote) : imagens;
  const prontas = lista.filter((i) => !pendencia(i.dados));
  const criar = (t: TemplateImagem) =>
    tentar(async () => {
      const r = await api<{ imagem: Imagem }>("POST", "imagens", {
        nome: TEMPLATES_IMAGEM[t].nome,
        dados: novaImagem(t),
      });
      mudar((s) => ({ imagens: [r.imagem, ...s.imagens] }));
      location.hash = `#/imagem/${r.imagem.id}`;
    });
  const criarLote = async () => {
    setOcupado(true);
    await tentar(async () => {
      const r = await api<{ lote: string; imagens: Imagem[] }>(
        "POST",
        "imagens/lote-craques",
        {},
      );
      mudar((s) => ({ imagens: [...r.imagens, ...s.imagens] }));
      location.hash = `#/imagens/${r.lote}`;
    });
    setOcupado(false);
  };
  const exportar = (ids: string[]) =>
    tentar(async () => {
      const r = await api<{ trabalhos: unknown[] }>(
        "POST",
        "imagens/exportar",
        { ids, formatos: IDS_FORMATO },
      );
      avisar(`${r.trabalhos.length} PNGs entraram na fila.`);
    });

  return (
    <section className="tela">
      <header className="topo">
        <h1>{lote ? "Lote de imagens" : "Imagens"}</h1>
        <div className="acoes">
          {lote ? (
            <a className="botao" href="#/imagens">
              Ver todas
            </a>
          ) : (
            <button disabled={ocupado} onClick={() => void criarLote()}>
              <Icone nome="lote" /> Criar lote dos craques
            </button>
          )}
          {lote && prontas.length ? (
            <button
              className="principal"
              onClick={() => void exportar(prontas.map((i) => i.id))}
            >
              Exportar {prontas.length * 2} PNGs
            </button>
          ) : null}
        </div>
      </header>
      {lote ? null : (
        <div className="modelos-imagem">
          {IDS_IMAGEM.map((t) => (
            <button key={t} className="modelo" onClick={() => void criar(t)}>
              <i className="modelo-previa" aria-hidden="true">
                <PreviaImagem dados={EXEMPLO[t]} formato="1080x1080" />
              </i>
              <strong>{TEMPLATES_IMAGEM[t].nome}</strong>
              <span>{TEMPLATES_IMAGEM[t].descricao}</span>
            </button>
          ))}
        </div>
      )}
      {lista.length ? (
        <>
          <div className="abas" role="group" aria-label="Formato da prévia">
            {IDS_FORMATO.map((f) => (
              <button
                key={f}
                aria-pressed={f === formato}
                onClick={() => setFormato(f)}
              >
                {FORMATOS[f].nome} <small>{f.replace("x", "×")}</small>
              </button>
            ))}
          </div>
          <ul className="grade imagens">
            {lista.map((i) => {
              const falta = pendencia(i.dados);
              return (
                <li key={i.id}>
                  <a className="peca" href={`#/imagem/${i.id}`}>
                    <PreviaImagem dados={i.dados} formato={formato} />
                  </a>
                  <div className="cartao-texto">
                    <strong title={i.nome}>{i.nome}</strong>
                    <small>
                      {falta ?? TEMPLATES_IMAGEM[i.dados.template].nome}
                    </small>
                  </div>
                  <Exportados id={i.id} />
                  <div className="cartao-pe">
                    <button
                      className="pequeno"
                      disabled={!!falta}
                      onClick={() => void exportar([i.id])}
                    >
                      Exportar
                    </button>
                    <span>
                      <button
                        className="so-icone"
                        aria-label={`Duplicar ${i.nome}`}
                        title={`Duplicar ${i.nome}`}
                        onClick={() =>
                          void tentar(async () => {
                            const r = await api<{ imagem: Imagem }>(
                              "POST",
                              `imagens/${i.id}/duplicar`,
                              {},
                            );
                            mudar((s) => ({
                              imagens: [r.imagem, ...s.imagens],
                            }));
                            avisar("Imagem duplicada.");
                          })
                        }
                      >
                        <Icone nome="copiar" />
                      </button>
                      <Confirmar
                        rotulo={`Excluir ${i.nome}`}
                        pergunta="Excluir?"
                        aoConfirmar={() =>
                          void tentar(async () => {
                            await api("DELETE", `imagens/${i.id}`);
                            mudar((s) => ({
                              imagens: s.imagens.filter((x) => x.id !== i.id),
                            }));
                          })
                        }
                      />
                    </span>
                  </div>
                </li>
              );
            })}
          </ul>
        </>
      ) : (
        <Vazio titulo="Nenhuma imagem ainda">
          <span>Escolha um modelo acima ou crie o lote dos craques.</span>
        </Vazio>
      )}
    </section>
  );
};
