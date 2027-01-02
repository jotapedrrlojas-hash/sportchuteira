import { useEffect, useState } from "react";
import type { Trabalho } from "../../compartilhado/tipos.ts";
import { api, useLoja } from "../loja.tsx";
import type { Tudo } from "../loja.tsx";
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

const useAcao = (t: Trabalho) => {
  const { mudar, tentar } = useLoja();
  return (rota: string, corpo: unknown = {}) =>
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
};

/** Aprovar, reprovar e baixar: as mesmas ações na fila, na aba Imagens e na visualização. */
const Decisao: React.FC<{ t: Trabalho }> = ({ t }) => {
  const acao = useAcao(t);
  const aprovar = (a: Trabalho["aprovacao"]) =>
    void acao("aprovacao", { aprovacao: t.aprovacao === a ? "pendente" : a });
  return (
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
        href={`/api/trabalhos/${t.id}/arquivo?baixar`}
        download
      >
        <Icone nome="baixar" />{" "}
        {t.tipo === "imagem" ? "Baixar PNG" : "Baixar MP4"}
      </a>
    </>
  );
};

export const Ver: React.FC<{ id: string; aoFechar: () => void }> = ({
  id,
  aoFechar,
}) => {
  const t = useLoja().trabalhos.find((x) => x.id === id);
  if (!t) return null;
  const url = `/api/trabalhos/${t.id}/arquivo?v=${t.terminadoEm}`;
  return (
    <Modal titulo={t.nome} aoFechar={aoFechar}>
      {t.tipo === "imagem" ? (
        <img className="assistir" src={url} alt={t.nome} />
      ) : (
        <video className="assistir" src={url} controls autoPlay playsInline />
      )}
      <footer>
        <Decisao t={t} />
      </footer>
    </Modal>
  );
};

const SITUACAO: Record<Tudo["loja"]["situacao"], string> = {
  desligado: "Não conectado à loja",
  conectando: "Conectando à loja…",
  online: "Conectado à loja",
  offline: "Loja fora de alcance",
  recusado: "Conexão desligada",
};
/** Ligação com a aba Fábrica de Criativos do painel da loja. */
const ConexaoLoja: React.FC = () => {
  const { loja, mudar, tentar, avisar } = useLoja();
  const [aberto, setAberto] = useState(false);
  const [codigo, setCodigo] = useState("");
  const [ocupado, setOcupado] = useState(false);
  const ligado = loja.situacao !== "desligado" && loja.situacao !== "recusado";
  const fazer = async (rota: string, corpo: object, texto: string) => {
    setOcupado(true);
    await tentar(async () => {
      const r = await api<Pick<Tudo, "loja" | "envios">>(
        "POST",
        `loja/${rota}`,
        corpo,
      );
      mudar(() => r);
      setCodigo("");
      setAberto(false);
      avisar(texto);
    });
    setOcupado(false);
  };
  return (
    <>
      <button className="ligacao" onClick={() => setAberto(true)}>
        <i data-situacao={loja.situacao} />
        {SITUACAO[loja.situacao]}
        {loja.situacao === "online" && loja.enviando
          ? ` · enviando ${loja.enviando}`
          : ""}
      </button>
      {aberto ? (
        <Modal titulo="Painel da loja" aoFechar={() => setAberto(false)}>
          {loja.erro ? <p className="ruim">{loja.erro}</p> : null}
          {ligado ? (
            <>
              <p>
                Este estúdio aparece no painel como <b>{loja.nome}</b>. As novas
                exportações são enviadas sozinhas.
              </p>
              <p className="quieto">
                {loja.sincronizadoEm
                  ? `Última conversa com a loja: ${quando(loja.sincronizadoEm)}.`
                  : "Ainda sem resposta da loja."}{" "}
                Sem internet, o estúdio segue normal e envia depois.
              </p>
              <footer>
                <small className="quieto">
                  Para invalidar a chave, desconecte também no painel da loja.
                </small>
                <button
                  className="perigo"
                  disabled={ocupado}
                  onClick={() =>
                    void fazer("desconectar", {}, "Estúdio desconectado.")
                  }
                >
                  Desconectar
                </button>
              </footer>
            </>
          ) : (
            <form
              className="formulario"
              onSubmit={(e) => {
                e.preventDefault();
                void fazer("conectar", { codigo }, "Conectado à loja.");
              }}
            >
              <p className="quieto">
                No painel da loja, abra Marketing, Fábrica de Criativos, toque
                em Conectar Studio e cole o código aqui.
              </p>
              <label>
                Código de conexão
                <input
                  type="password"
                  autoComplete="off"
                  spellCheck={false}
                  value={codigo}
                  onChange={(e) => setCodigo(e.target.value)}
                />
              </label>
              <footer>
                <button
                  className="principal"
                  disabled={!codigo.trim() || ocupado}
                >
                  {ocupado ? "Conectando…" : "Conectar"}
                </button>
              </footer>
            </form>
          )}
        </Modal>
      ) : null}
    </>
  );
};

const NaLoja: React.FC<{ t: Trabalho }> = ({ t }) => {
  const { loja, envios, mudar, tentar } = useLoja();
  if (t.status !== "concluido" || loja.situacao === "desligado") return null;
  const e = envios.find((x) => x.id === t.id);
  const mandar = (rotulo: string) => (
    <button
      className="texto"
      disabled={loja.situacao === "recusado"}
      onClick={() =>
        void tentar(async () => {
          const r = await api<Pick<Tudo, "envios">>(
            "POST",
            `trabalhos/${t.id}/loja`,
            {},
          );
          mudar(() => ({ envios: r.envios }));
        })
      }
    >
      {rotulo}
    </button>
  );
  return (
    <small className={e?.situacao === "erro" ? "ruim" : ""}>
      {!e ? (
        mandar("Enviar ao painel da loja")
      ) : e.situacao === "removida" ? (
        <>Removida no painel da loja. {mandar("Enviar de novo")}</>
      ) : e.situacao === "erro" ? (
        <>
          {e.erro} {mandar("Tentar agora")}
        </>
      ) : (
        {
          enviado: "No painel da loja",
          enviando: "Enviando ao painel da loja…",
          esperando: "Na fila para o painel da loja",
        }[e.situacao]
      )}
    </small>
  );
};

const Item: React.FC<{ t: Trabalho; agora: number; aoVer: () => void }> = ({
  t,
  agora,
  aoVer,
}) => {
  const { mudar, tentar } = useLoja();
  const acao = useAcao(t);
  const pronto = t.status === "concluido";
  const imagem = t.tipo === "imagem";
  return (
    <li className="trabalho" data-status={t.status}>
      <button
        className="linha-capa"
        disabled={!pronto}
        onClick={aoVer}
        aria-label={`${imagem ? "Ver" : "Assistir"} ${t.nome}`}
      >
        {t.mini ? <img src={t.mini} alt="" /> : null}
        {pronto && !imagem ? <Icone nome="tocar" /> : null}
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
        <NaLoja t={t} />
        {t.status === "processando" ? (
          <div className="andamento">
            <progress
              value={imagem ? undefined : t.progresso}
              aria-label="Progresso"
            />
            <small>
              {imagem ? "" : `${Math.round(t.progresso * 100)}% · `}
              {t.etapa}
              {t.totalQuadros && !imagem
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
          <Decisao t={t} />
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
  const [vendo, setVendo] = useState<string | null>(null);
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
        <h1>Fila e exportações</h1>
        <ConexaoLoja />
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
            <Item key={t.id} t={t} agora={agora} aoVer={() => setVendo(t.id)} />
          ))}
        </ul>
      ) : (
        <Vazio titulo="Nada por aqui">
          <span>
            Renderize um criativo, uma imagem ou uma composição pronta.
          </span>
        </Vazio>
      )}
      {vendo ? <Ver id={vendo} aoFechar={() => setVendo(null)} /> : null}
    </section>
  );
};
