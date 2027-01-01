import { useEffect, useState } from "react";
import type { Trabalho } from "../../compartilhado/tipos.ts";
import { api, useLoja } from "../loja.tsx";
import { Confirmar, Icone, megas, Modal, segundos, Vazio } from "../pecas.tsx";
import { ROTULO } from "./Criativos.tsx";

const ABAS = {
  todos: "Todos",
  andamento: "Em andamento",
  revisar: "Para revisar",
  aprovados: "Aprovados",
  falhas: "Com erro",
} as const;
type Aba = keyof typeof ABAS;
const cabe = (t: Trabalho, a: Aba) =>
  a === "todos" ||
  (a === "andamento" && (t.status === "fila" || t.status === "processando")) ||
  (a === "revisar" && t.status === "concluido" && t.aprovacao === "pendente") ||
  (a === "aprovados" && t.aprovacao === "aprovado") ||
  (a === "falhas" && (t.status === "erro" || t.status === "cancelado"));

const quando = (iso: string) =>
  new Date(iso).toLocaleString("pt-BR", {
    day: "2-digit",
    month: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
const passou = (de: string, ate: number) => {
  const s = Math.max(0, Math.round((ate - Date.parse(de)) / 1000));
  return s < 60 ? `${s} s` : `${Math.floor(s / 60)} min ${s % 60} s`;
};

const Item: React.FC<{ t: Trabalho; agora: number; aoVer: () => void }> = ({
  t,
  agora,
  aoVer,
}) => {
  const { mudar, tentar } = useLoja();
  const acao = (rota: string, corpo: unknown = {}) =>
    tentar(async () => {
      const r = await api<{ trabalho: Trabalho }>(
        "POST",
        `trabalhos/${t.id}/${rota}`,
        corpo,
      );
      mudar((s) => ({
        trabalhos: s.trabalhos.map((x) => (x.id === t.id ? r.trabalho : x)),
      }));
    });
  const pronto = t.status === "concluido";
  const aprovar = (a: Trabalho["aprovacao"]) =>
    void acao("aprovacao", { aprovacao: t.aprovacao === a ? "pendente" : a });
  return (
    <li className="trabalho" data-status={t.status}>
      <button
        className="linha-capa"
        disabled={!pronto}
        onClick={aoVer}
        aria-label={`Assistir ${t.nome}`}
      >
        {t.mini ? <img src={t.mini} alt="" /> : null}
        {pronto ? <Icone nome="tocar" /> : null}
      </button>
      <div className="linha-nome">
        <strong>{t.nome}</strong>
        <small>
          {[
            quando(t.criadoEm),
            pronto && t.duracao ? segundos(t.duracao) : "",
            pronto && t.tamanho ? megas(t.tamanho) : "",
            t.iniciadoEm && t.terminadoEm
              ? `levou ${passou(t.iniciadoEm, Date.parse(t.terminadoEm))}`
              : "",
            t.tentativas > 1 ? `${t.tentativas} tentativas` : "",
          ]
            .filter(Boolean)
            .join(" · ")}
        </small>
        {t.status === "processando" ? (
          <div className="andamento">
            <progress value={t.progresso} aria-label="Progresso" />
            <small>
              {Math.round(t.progresso * 100)}% · {t.etapa}
              {t.totalQuadros
                ? ` · quadro ${t.quadros} de ${t.totalQuadros}`
                : ""}
              {t.iniciadoEm ? ` · ${passou(t.iniciadoEm, agora)}` : ""}
            </small>
          </div>
        ) : null}
        {t.status === "fila" && t.etapa !== "Na fila" ? (
          <small>{t.etapa}</small>
        ) : null}
        {t.erro ? (
          <details className="erro">
            <summary>{t.erro.split("\n")[0].slice(0, 160)}</summary>
            <pre>{t.erro}</pre>
          </details>
        ) : null}
      </div>
      <div className="acoes">
        {pronto ? (
          <>
            <button
              className="pequeno aprova"
              aria-pressed={t.aprovacao === "aprovado"}
              onClick={() => aprovar("aprovado")}
            >
              <Icone nome="certo" />
              {t.aprovacao === "aprovado" ? "Aprovado" : "Aprovar"}
            </button>
            <button
              className="pequeno reprova"
              aria-pressed={t.aprovacao === "reprovado"}
              onClick={() => aprovar("reprovado")}
            >
              <Icone nome="x" />
              {t.aprovacao === "reprovado" ? "Reprovado" : "Reprovar"}
            </button>
            <a
              className="botao pequeno"
              href={`/api/trabalhos/${t.id}/video?baixar`}
              download
            >
              <Icone nome="baixar" /> Baixar MP4
            </a>
          </>
        ) : t.status === "erro" || t.status === "cancelado" ? (
          <>
            <span className={`selo s-${t.status}`}>{ROTULO[t.status]}</span>
            <button className="pequeno" onClick={() => void acao("repetir")}>
              <Icone nome="repetir" /> Tentar de novo
            </button>
          </>
        ) : (
          <>
            {t.status === "fila" ? (
              <span className="selo s-fila">Na fila</span>
            ) : null}
            <button
              className="pequeno"
              disabled={t.etapa === "Cancelando"}
              onClick={() => void acao("cancelar")}
            >
              {t.etapa === "Cancelando" ? "Cancelando…" : "Cancelar"}
            </button>
          </>
        )}
        {t.status !== "fila" && t.status !== "processando" ? (
          <Confirmar
            rotulo={`Excluir ${t.nome} do histórico`}
            pergunta="Excluir?"
            aoConfirmar={() =>
              void tentar(async () => {
                await api("DELETE", `trabalhos/${t.id}`);
                mudar((s) => ({
                  trabalhos: s.trabalhos.filter((x) => x.id !== t.id),
                }));
              })
            }
          />
        ) : null}
      </div>
    </li>
  );
};

export const Fila: React.FC = () => {
  const { trabalhos } = useLoja();
  const [aba, setAba] = useState<Aba>("todos");
  const [vendo, setVendo] = useState<Trabalho | null>(null);
  const [agora, setAgora] = useState(Date.now());
  const rodando = trabalhos.some((t) => t.status === "processando");
  useEffect(() => {
    if (!rodando) return;
    const i = setInterval(() => setAgora(Date.now()), 1000);
    return () => clearInterval(i);
  }, [rodando]);
  const lista = trabalhos.filter((t) => cabe(t, aba));
  return (
    <section className="tela">
      <header className="topo">
        <h1>Fila e vídeos</h1>
      </header>
      <div className="abas" role="group" aria-label="Filtrar">
        {(Object.keys(ABAS) as Aba[]).map((a) => (
          <button key={a} aria-pressed={aba === a} onClick={() => setAba(a)}>
            {ABAS[a]}{" "}
            <small>{trabalhos.filter((t) => cabe(t, a)).length}</small>
          </button>
        ))}
      </div>
      {lista.length ? (
        <ul className="linhas">
          {lista.map((t) => (
            <Item key={t.id} t={t} agora={agora} aoVer={() => setVendo(t)} />
          ))}
        </ul>
      ) : (
        <Vazio titulo="Nada por aqui">
          <span>Renderize um criativo ou uma composição pronta.</span>
        </Vazio>
      )}
      {vendo ? (
        <Modal titulo={vendo.nome} aoFechar={() => setVendo(null)}>
          <video
            className="assistir"
            src={`/api/trabalhos/${vendo.id}/video?v=${vendo.terminadoEm}`}
            controls
            autoPlay
            playsInline
          />
        </Modal>
      ) : null}
    </section>
  );
};
