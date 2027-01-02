import { Player } from "@remotion/player";
import type { PlayerRef } from "@remotion/player";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  ajustarDuracao,
  disponivel,
  duracaoTotal,
  fotoLarga,
  gerarVariacoes,
  linhaDoTempo,
  resolver,
} from "../../compartilhado/montagem.ts";
import { TEMPLATES } from "../../compartilhado/templates.ts";
import { ALTURA, FPS, LARGURA } from "../../compartilhado/tipos.ts";
import type {
  Criativo as TCriativo,
  Dados,
  Take,
  TakeUsado,
  TemplateSalvo,
} from "../../compartilhado/tipos.ts";
import { Criativo } from "../../src/estudio/Criativo.tsx";
import { cabeInteira } from "../foto.ts";
import { api, useCatalogo, useLoja } from "../loja.tsx";
import {
  filtrar,
  Filtros,
  Icone,
  Modal,
  segundos,
  SEM_FILTRO,
  Vazio,
} from "../pecas.tsx";
import { CartaoTake } from "./Biblioteca.tsx";
import { Vitrine } from "./Catalogo.tsx";

const Escolher: React.FC<{
  aoEscolher: (t: Take) => void;
  aoFechar: () => void;
}> = ({ aoEscolher, aoFechar }) => {
  const { takes } = useLoja();
  const visuais = takes.filter((t) => t.midia.tipo !== "audio");
  const [f, setF] = useState(SEM_FILTRO);
  const lista = filtrar(visuais, f);
  return (
    <Modal titulo="Escolher take" aoFechar={aoFechar} largo>
      <Filtros takes={visuais} valor={f} aoMudar={setF} />
      {lista.length ? (
        <ul className="grade menor">
          {lista.map((t) => (
            <CartaoTake key={t.id} take={t} aoAbrir={() => aoEscolher(t)} />
          ))}
        </ul>
      ) : (
        <Vazio titulo="Nenhum take com esses filtros" />
      )}
    </Modal>
  );
};

const Lote: React.FC<{
  criativo: TCriativo;
  dados: Dados;
  salvar: () => Promise<boolean>;
  aoFechar: () => void;
}> = ({ criativo, dados, salvar, aoFechar }) => {
  const { mapa, mudar, tentar, avisar } = useLoja();
  const usaGancho = TEMPLATES[dados.template].usaGancho;
  const [quantidade, setQuantidade] = useState(3);
  const [ganchos, setGanchos] = useState("");
  const [ctas, setCtas] = useState("");
  const [ordem, setOrdem] = useState(dados.template !== "unboxing");
  const [ritmo, setRitmo] = useState(false);
  const [ocupado, setOcupado] = useState(false);
  const linhas = (s: string) =>
    s
      .split("\n")
      .map((x) => x.trim())
      .filter(Boolean);
  const o = {
    quantidade,
    ganchos: usaGancho ? linhas(ganchos) : [],
    ctas: linhas(ctas),
    ordem,
    ritmo,
  };
  const lista = gerarVariacoes(dados, o, mapa);
  const falta = lista.length < quantidade;
  const gerar = async (renderizar: boolean) => {
    setOcupado(true);
    await tentar(async () => {
      if (!(await salvar())) return;
      const r = await api<{ lote: string; criativos: TCriativo[] }>(
        "POST",
        `criativos/${criativo.id}/variacoes`,
        { ...o, renderizar },
      );
      mudar((s) => ({ criativos: [...r.criativos, ...s.criativos] }));
      avisar(
        renderizar
          ? `${r.criativos.length} variações entraram na fila.`
          : `${r.criativos.length} variações criadas.`,
      );
      location.hash = renderizar ? "#/fila" : `#/criativos/${r.lote}`;
    });
    setOcupado(false);
  };
  return (
    <Modal titulo="Gerar variações" aoFechar={aoFechar} largo>
      <div className="lote">
        <div className="formulario">
          <label>
            Quantas variações
            <input
              type="number"
              min={1}
              max={20}
              value={quantidade}
              onChange={(e) =>
                setQuantidade(
                  Math.min(20, Math.max(1, Math.round(+e.target.value) || 1)),
                )
              }
            />
          </label>
          {usaGancho ? (
            <label>
              Ganchos, um por linha
              <textarea
                rows={4}
                value={ganchos}
                placeholder={dados.textos.gancho}
                onChange={(e) => setGanchos(e.target.value)}
              />
            </label>
          ) : null}
          {dados.oferta.ativa ? (
            <label>
              CTAs, um por linha
              <textarea
                rows={3}
                value={ctas}
                placeholder={dados.textos.cta}
                onChange={(e) => setCtas(e.target.value)}
              />
            </label>
          ) : null}
          <label className="caixa">
            <input
              type="checkbox"
              checked={ordem}
              onChange={(e) => setOrdem(e.target.checked)}
            />
            Mudar o take que abre o vídeo
          </label>
          <label className="caixa">
            <input
              type="checkbox"
              checked={ritmo}
              onChange={(e) => setRitmo(e.target.checked)}
            />
            Variar o ritmo dos cortes
          </label>
        </div>
        <div>
          <h3>O que vai ser criado</h3>
          <ol className="previa-lote">
            {lista.map((v, i) => (
              <li key={i}>
                <span>{v.resumo}</span>
                <small>{segundos(duracaoTotal(v.dados))}</small>
              </li>
            ))}
          </ol>
          {falta ? (
            <p className="ruim">
              Estas opções rendem {lista.length} de {quantidade}. Acrescente
              textos ou ligue ordem e ritmo.
            </p>
          ) : null}
        </div>
      </div>
      <footer>
        <button disabled={falta || ocupado} onClick={() => void gerar(false)}>
          Só criar
        </button>
        <button
          className="principal"
          disabled={falta || ocupado}
          onClick={() => void gerar(true)}
        >
          Criar e renderizar {lista.length}
        </button>
      </footer>
    </Modal>
  );
};

const Faixa: React.FC<{
  rotulo: string;
  valor: number;
  min?: number;
  max?: number;
  passo?: number;
  mostra?: string;
  aoMudar: (n: number) => void;
}> = ({ rotulo, valor, min = 0, max = 1, passo = 0.01, mostra, aoMudar }) => (
  <label className="faixa">
    <span>
      {rotulo} {mostra ? <small>{mostra}</small> : null}
    </span>
    <input
      type="range"
      min={min}
      max={max}
      step={passo}
      value={valor}
      onChange={(e) => aoMudar(Number(e.target.value))}
    />
  </label>
);

/** Número que só vale ao sair do campo, para dar para digitar "1" antes de "12". */
const Numero: React.FC<{
  rotulo: string;
  valor: number;
  min: number;
  max: number;
  passo?: number;
  casas?: number;
  aoMudar: (n: number) => void;
}> = ({ rotulo, valor, min, max, passo = 0.1, casas = 2, aoMudar }) => {
  const [t, setT] = useState<string | null>(null);
  const aplicar = () => {
    const n = Number((t ?? "").replace(",", "."));
    if (t !== null && t.trim() && Number.isFinite(n))
      aoMudar(Math.min(max, Math.max(min, n)));
    setT(null);
  };
  return (
    <label>
      {rotulo}
      <input
        type="number"
        step={passo}
        min={min}
        max={max}
        value={t ?? Number(valor.toFixed(casas))}
        onChange={(e) => setT(e.target.value)}
        onBlur={aplicar}
        onKeyDown={(e) => e.key === "Enter" && aplicar()}
      />
    </label>
  );
};

const Mesa: React.FC<{ criativo: TCriativo }> = ({ criativo }) => {
  const { takes, mapa, mudar, tentar, avisar } = useLoja();
  const [nome, setNome] = useState(criativo.nome);
  const [d, setD] = useState<Dados>(criativo.dados);
  const [sel, setSel] = useState<string | null>(d.takes[0]?.uid ?? null);
  const [escolher, setEscolher] = useState<"novo" | "troca" | null>(null);
  const [lote, setLote] = useState(false);
  const [puxar, setPuxar] = useState(false);
  const itensLoja = useCatalogo();
  const daLoja = itensLoja?.find((i) => i.id === d.oferta.loja);
  const nomeLoja = daLoja ? `${daLoja.nome} (${daLoja.cor})` : d.oferta.loja;
  const [estado, setEstado] = useState<"salvo" | "editando" | "erro">("salvo");
  const player = useRef<PlayerRef>(null);
  const tpl = TEMPLATES[d.template];

  // Salvamento automático: sempre grava a última versão, inclusive ao sair da tela.
  const vivo = useRef({ nome, d, gravado: JSON.stringify([nome, d]) });
  vivo.current.nome = nome;
  vivo.current.d = d;
  const salvar = async (): Promise<boolean> => {
    const v = vivo.current;
    const retrato = JSON.stringify([v.nome, v.d]);
    if (retrato === v.gravado) return true;
    try {
      const r = await api<{ criativo: TCriativo }>(
        "PUT",
        `criativos/${criativo.id}`,
        { nome: v.nome, dados: v.d },
      );
      v.gravado = retrato;
      mudar((s) => ({
        criativos: s.criativos.map((c) =>
          c.id === criativo.id ? r.criativo : c,
        ),
      }));
      setEstado(
        JSON.stringify([v.nome, v.d]) === retrato ? "salvo" : "editando",
      );
      return true;
    } catch (e) {
      setEstado("erro");
      avisar(`Não salvou: ${(e as Error).message}`, true);
      return false;
    }
  };
  const salvarRef = useRef(salvar);
  salvarRef.current = salvar;
  useEffect(() => {
    if (JSON.stringify([nome, d]) === vivo.current.gravado) return;
    setEstado("editando");
    const t = setTimeout(() => void salvarRef.current(), 600);
    return () => clearTimeout(t);
  }, [nome, d]);
  useEffect(() => () => void salvarRef.current(), []);

  const props = useMemo(() => resolver(d, mapa, true), [d, mapa]);
  const tempo = linhaDoTempo(props);
  const total = tempo.total / FPS;
  const perdidos = d.takes.length - props.takes.length;
  const i = d.takes.findIndex((t) => t.uid === sel);
  const atual = i >= 0 ? d.takes[i] : null;
  const fonte = atual ? mapa.get(atual.takeId) : undefined;

  const textos = (p: Partial<Dados["textos"]>) =>
    setD((x) => ({ ...x, textos: { ...x.textos, ...p } }));
  const oferta = (p: Partial<Dados["oferta"]>) =>
    setD((x) => ({ ...x, oferta: { ...x.oferta, ...p } }));
  const take = (uid: string, p: Partial<TakeUsado>) =>
    setD((x) => ({
      ...x,
      takes: x.takes.map((t) => (t.uid === uid ? { ...t, ...p } : t)),
    }));
  const mover = (de: number, para: number) =>
    setD((x) => {
      const l = [...x.takes];
      l.splice(para, 0, ...l.splice(de, 1));
      return { ...x, takes: l };
    });
  const irPara = (uid: string) => {
    setSel(uid);
    const k = props.takes.findIndex((t) => t.uid === uid);
    if (k >= 0) player.current?.seekTo(tempo.takes[k].de);
  };
  const colocar = async (t: Take) => {
    const inteira = (await cabeInteira(t)) || undefined;
    const campos = {
      inteira,
      takeId: t.id,
      inicio: t.inicio,
      zoom: t.zoom,
      px: t.px,
      py: t.py,
    };
    const maximo = t.midia.tipo === "imagem" ? 60 : Math.max(0.3, t.duracao);
    if (escolher === "troca" && atual)
      take(atual.uid, { ...campos, duracao: Math.min(atual.duracao, maximo) });
    else {
      const uid = crypto.randomUUID().slice(0, 8);
      setD((x) => ({
        ...x,
        takes: [
          ...x.takes,
          {
            uid,
            ...campos,
            duracao: Math.min(2, maximo),
            rotulo: "",
            lado: atual?.lado ?? "A",
          },
        ],
      }));
      setSel(uid);
    }
    setEscolher(null);
  };
  const campo = (
    k: keyof Dados["textos"],
    rotulo: string,
    max: number,
  ): React.ReactNode => (
    <label key={k}>
      {rotulo}
      <input
        value={d.textos[k]}
        maxLength={max}
        onChange={(e) => textos({ [k]: e.target.value })}
      />
    </label>
  );
  const trilhas = takes.filter((t) => t.midia.tipo === "audio");

  return (
    <div className="editor">
      <header className="editor-topo">
        <a className="so-icone" href="#/criativos" aria-label="Voltar">
          <Icone nome="voltar" />
        </a>
        <input
          className="editor-nome"
          aria-label="Nome do criativo"
          value={nome}
          maxLength={100}
          onChange={(e) => setNome(e.target.value)}
          onBlur={() => nome.trim() || setNome(criativo.nome)}
        />
        <small className={estado === "erro" ? "ruim" : "quieto"} role="status">
          {estado === "salvo"
            ? "Salvo"
            : estado === "erro"
              ? "Não salvou"
              : "Salvando…"}
        </small>
        <button
          onClick={() =>
            void tentar(async () => {
              const r = await api<{ templates: TemplateSalvo[] }>(
                "POST",
                "templates",
                { nome, dados: d },
              );
              mudar(() => r);
              avisar("Template salvo em Novo criativo.");
            })
          }
        >
          Salvar como template
        </button>
        <button disabled={!d.takes.length} onClick={() => setLote(true)}>
          <Icone nome="lote" /> Gerar variações
        </button>
        <button
          className="principal"
          disabled={!d.takes.length}
          onClick={() =>
            void tentar(async () => {
              if (!(await salvar())) return;
              await api("POST", "trabalhos", { criativoId: criativo.id });
              avisar("Entrou na fila.");
              location.hash = "#/fila";
            })
          }
        >
          Renderizar
        </button>
      </header>

      <div className="painel-takes">
        <h2>
          Takes <small>{d.takes.length}</small>
        </h2>
        <ol className="sequencia">
          {d.takes.map((t, k) => {
            const f = mapa.get(t.takeId);
            return (
              <li key={t.uid} aria-current={t.uid === sel || undefined}>
                <button className="seq-abrir" onClick={() => irPara(t.uid)}>
                  {f?.mini ? <img src={f.mini} alt="" /> : <i />}
                  <span>
                    <strong>{f?.nome ?? "Take removido"}</strong>
                    <small>
                      {segundos(t.duracao)}
                      {d.template === "comparacao" ? ` · lado ${t.lado}` : ""}
                    </small>
                  </span>
                </button>
                <div className="seq-acoes">
                  <button
                    className="so-icone"
                    aria-label="Mover para cima"
                    disabled={!k}
                    onClick={() => mover(k, k - 1)}
                  >
                    <Icone nome="subir" />
                  </button>
                  <button
                    className="so-icone"
                    aria-label="Mover para baixo"
                    disabled={k === d.takes.length - 1}
                    onClick={() => mover(k, k + 1)}
                  >
                    <Icone nome="descer" />
                  </button>
                </div>
              </li>
            );
          })}
        </ol>
        <button
          disabled={d.takes.length >= 30}
          onClick={() => setEscolher("novo")}
        >
          <Icone nome="criar" /> Adicionar take
        </button>
      </div>

      <div className="palco">
        {props.takes.length || d.oferta.ativa ? (
          <div className="quadro">
            <Player
              ref={player}
              component={Criativo}
              inputProps={props}
              durationInFrames={tempo.total}
              fps={FPS}
              compositionWidth={LARGURA}
              compositionHeight={ALTURA}
              controls
              loop
              acknowledgeRemotionLicense
              style={{ width: "100%" }}
            />
          </div>
        ) : (
          <Vazio titulo="Adicione um take para ver a prévia" />
        )}
        {perdidos ? (
          <p className="ruim">
            {perdidos} take(s) não estão mais na biblioteca. Troque antes de
            renderizar.
          </p>
        ) : null}
      </div>

      <div className="painel-campos formulario">
        <fieldset>
          <legend>Duração</legend>
          <Numero
            rotulo="Vídeo inteiro (s)"
            valor={total}
            min={1}
            max={180}
            passo={0.5}
            casas={1}
            aoMudar={(n) => {
              const novo = ajustarDuracao(d, n, mapa);
              setD(novo);
              const real = duracaoTotal(novo);
              if (Math.abs(real - n) > 0.1)
                avisar(
                  `Com estes takes o vídeo fica em ${segundos(real)}. Adicione takes ou mude a oferta para chegar a ${segundos(n)}.`,
                );
            }}
          />
        </fieldset>

        {atual ? (
          <fieldset>
            <legend>Take {i + 1}</legend>
            {fonte ? (
              <>
                <div className="dupla">
                  <Numero
                    rotulo="Duração (s)"
                    valor={atual.duracao}
                    min={0.3}
                    max={Math.max(0.3, Math.min(60, disponivel(atual, mapa)))}
                    aoMudar={(duracao) => take(atual.uid, { duracao })}
                  />
                  {fonte.midia.tipo === "video" ? (
                    <Numero
                      rotulo="Começa em (s)"
                      valor={atual.inicio}
                      min={0}
                      max={Math.max(0, fonte.midia.duracao - atual.duracao)}
                      aoMudar={(inicio) => take(atual.uid, { inicio })}
                    />
                  ) : null}
                </div>
                {fotoLarga(fonte.midia) ? (
                  <label className="caixa">
                    <input
                      type="checkbox"
                      checked={!!atual.inteira}
                      onChange={(e) =>
                        take(atual.uid, { inteira: e.target.checked })
                      }
                    />
                    Mostrar a foto inteira
                  </label>
                ) : null}
                <Faixa
                  rotulo="Zoom"
                  min={1}
                  max={Math.max(3, atual.zoom)}
                  valor={atual.zoom}
                  mostra={`${atual.zoom.toFixed(2)}×`}
                  aoMudar={(zoom) => take(atual.uid, { zoom })}
                />
                <Faixa
                  rotulo="Posição horizontal"
                  valor={atual.px}
                  aoMudar={(px) => take(atual.uid, { px })}
                />
                <Faixa
                  rotulo="Posição vertical"
                  valor={atual.py}
                  aoMudar={(py) => take(atual.uid, { py })}
                />
              </>
            ) : null}
            {tpl.usaRotulos ? (
              <label>
                Texto deste take
                <input
                  value={atual.rotulo}
                  maxLength={60}
                  onChange={(e) => take(atual.uid, { rotulo: e.target.value })}
                />
              </label>
            ) : null}
            {d.template === "comparacao" ? (
              <label>
                Modelo
                <select
                  value={atual.lado}
                  onChange={(e) =>
                    take(atual.uid, { lado: e.target.value as "A" | "B" })
                  }
                >
                  <option value="A">A · {d.textos.ladoA}</option>
                  <option value="B">B · {d.textos.ladoB}</option>
                </select>
              </label>
            ) : null}
            <div className="linha">
              <button type="button" onClick={() => setEscolher("troca")}>
                <Icone nome="trocar" /> Trocar
              </button>
              <button
                type="button"
                onClick={() => {
                  setD((x) => ({
                    ...x,
                    takes: x.takes.filter((t) => t.uid !== atual.uid),
                  }));
                  setSel(d.takes[i + 1]?.uid ?? d.takes[i - 1]?.uid ?? null);
                }}
              >
                <Icone nome="lixo" /> Tirar
              </button>
            </div>
          </fieldset>
        ) : null}

        <fieldset>
          <legend>Textos</legend>
          {tpl.usaGancho ? campo("gancho", "Gancho", 80) : null}
          {tpl.usaGancho && d.template !== "comparacao"
            ? campo("apoio", "Linha de apoio", 80)
            : null}
          {d.template === "comparacao" ? (
            <div className="dupla">
              {campo("ladoA", "Nome do modelo A", 40)}
              {campo("ladoB", "Nome do modelo B", 40)}
            </div>
          ) : null}
          {!tpl.usaGancho ? (
            <p className="quieto">
              A vitrine não leva texto sobre o produto. Edite a oferta abaixo.
            </p>
          ) : null}
        </fieldset>

        <fieldset>
          <legend>Oferta e CTA</legend>
          <label className="caixa">
            <input
              type="checkbox"
              checked={d.oferta.ativa}
              onChange={(e) => oferta({ ativa: e.target.checked })}
            />
            Tela de oferta no final
          </label>
          <label className="caixa">
            <input
              type="checkbox"
              checked={d.oferta.etiqueta}
              onChange={(e) => oferta({ etiqueta: e.target.checked })}
            />
            Primeiro preço sobre os takes
          </label>
          {d.oferta.ativa ? (
            <>
              {campo("cta", "Botão (CTA)", 40)}
              <label>
                Título da oferta
                <input
                  value={d.oferta.titulo}
                  maxLength={40}
                  onChange={(e) => oferta({ titulo: e.target.value })}
                />
              </label>
            </>
          ) : null}
          {d.oferta.ativa || d.oferta.etiqueta ? (
            <>
              {d.oferta.linhas.map((l, k) => {
                const linha = (p: Partial<typeof l>) =>
                  oferta({
                    linhas: d.oferta.linhas.map((x, j) =>
                      j === k ? { ...x, ...p } : x,
                    ),
                  });
                return (
                  <div className="preco" key={k}>
                    <input
                      aria-label={`Descrição do preço ${k + 1}`}
                      value={l.rotulo}
                      maxLength={20}
                      onChange={(e) => linha({ rotulo: e.target.value })}
                    />
                    <div className="reais">
                      R$
                      <input
                        aria-label={`Valor do preço ${k + 1}`}
                        inputMode="numeric"
                        value={(l.centavos / 100).toLocaleString("pt-BR", {
                          minimumFractionDigits: 2,
                        })}
                        onChange={(e) =>
                          linha({
                            centavos: Number(
                              e.target.value.replace(/\D/g, "").slice(-8),
                            ),
                          })
                        }
                      />
                    </div>
                    <button
                      type="button"
                      className="so-icone"
                      aria-label={`Tirar preço ${k + 1}`}
                      onClick={() =>
                        oferta({
                          linhas: d.oferta.linhas.filter((_, j) => j !== k),
                        })
                      }
                    >
                      <Icone nome="x" />
                    </button>
                  </div>
                );
              })}
              {d.oferta.linhas.length < 3 ? (
                <button
                  type="button"
                  onClick={() =>
                    oferta({
                      linhas: [
                        ...d.oferta.linhas,
                        {
                          rotulo: ["1 par", "2 pares", "3 pares"][
                            d.oferta.linhas.length
                          ],
                          centavos: 0,
                        },
                      ],
                    })
                  }
                >
                  <Icone nome="criar" /> Adicionar preço
                </button>
              ) : null}
              <button type="button" onClick={() => setPuxar(true)}>
                <Icone nome="loja" /> Puxar preços da loja
              </button>
              {d.oferta.loja ? (
                <small className="quieto">
                  Preços de {nomeLoja}, conferidos antes de renderizar.{" "}
                  <button
                    type="button"
                    className="texto"
                    onClick={() =>
                      oferta({
                        loja: undefined,
                        linhas: d.oferta.linhas.map(({ rotulo, centavos }) => ({
                          rotulo,
                          centavos,
                        })),
                      })
                    }
                  >
                    Desvincular
                  </button>
                </small>
              ) : (
                <small className="quieto">
                  Preço digitado não é conferido com a loja.
                </small>
              )}
            </>
          ) : null}
          {d.oferta.ativa ? (
            <>
              <label className="caixa">
                <input
                  type="checkbox"
                  checked={d.oferta.freteGratis}
                  onChange={(e) => oferta({ freteGratis: e.target.checked })}
                />
                Frete grátis
              </label>
              <div className="dupla">
                {campo("site", "Site", 60)}
                <Numero
                  rotulo="Tempo na tela (s)"
                  valor={d.oferta.duracao}
                  min={1}
                  max={8}
                  passo={0.5}
                  aoMudar={(duracao) => oferta({ duracao })}
                />
              </div>
            </>
          ) : null}
        </fieldset>

        <fieldset>
          <legend>Trilha e cores</legend>
          <label>
            Trilha
            <select
              value={d.trilha.takeId ?? ""}
              onChange={(e) =>
                setD((x) => ({
                  ...x,
                  trilha: { ...x.trilha, takeId: e.target.value || null },
                }))
              }
            >
              <option value="">Sem trilha</option>
              {trilhas.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.nome}
                </option>
              ))}
            </select>
          </label>
          <Faixa
            rotulo="Volume"
            valor={d.trilha.volume}
            mostra={`${Math.round(d.trilha.volume * 100)}%`}
            aoMudar={(volume) =>
              setD((x) => ({ ...x, trilha: { ...x.trilha, volume } }))
            }
          />
          <div className="cores">
            {(
              [
                ["fundo", "Fundo"],
                ["destaque", "Destaque"],
                ["preco", "Preço"],
              ] as const
            ).map(([k, r]) => (
              <label key={k}>
                <input
                  type="color"
                  value={d.cores[k]}
                  onChange={(e) =>
                    setD((x) => ({
                      ...x,
                      cores: { ...x.cores, [k]: e.target.value },
                    }))
                  }
                />
                {r}
              </label>
            ))}
          </div>
        </fieldset>
      </div>

      {escolher ? (
        <Escolher aoEscolher={colocar} aoFechar={() => setEscolher(null)} />
      ) : null}
      {puxar ? (
        <Modal
          titulo="Puxar preços da loja"
          aoFechar={() => setPuxar(false)}
          largo
        >
          <Vitrine
            aoClicar={(i) =>
              void tentar(async () => {
                const r = await api<{ linhas: Dados["oferta"]["linhas"] }>(
                  "POST",
                  `catalogo/${i.id}/precos`,
                  {},
                );
                oferta({ loja: i.id, linhas: r.linhas });
                setPuxar(false);
              })
            }
          />
        </Modal>
      ) : null}
      {lote ? (
        <Lote
          criativo={criativo}
          dados={d}
          salvar={salvar}
          aoFechar={() => setLote(false)}
        />
      ) : null}
    </div>
  );
};

export const Editor: React.FC<{ id: string }> = ({ id }) => {
  const { criativos } = useLoja();
  const c = criativos.find((x) => x.id === id);
  return c ? (
    <Mesa criativo={c} />
  ) : (
    <Vazio titulo="Este criativo não existe mais">
      <a className="botao" href="#/criativos">
        Ver criativos
      </a>
    </Vazio>
  );
};
