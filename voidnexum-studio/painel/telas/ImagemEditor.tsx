import { useEffect, useRef, useState } from "react";
import { fotoDaLoja, idDaLoja } from "../../compartilhado/catalogo.ts";
import type { Conferencia } from "../../compartilhado/catalogo.ts";
import {
  FORMATOS,
  gerarVariacoesImagem,
  IDS_FORMATO,
  pendencia,
  TEMPLATES_IMAGEM,
  usaPreco,
} from "../../compartilhado/imagens.ts";
import type {
  DadosImagem,
  Formato,
  Imagem,
  Produto,
} from "../../compartilhado/imagens.ts";
import { formatarPreco } from "../../src/legado/tema.ts";
import { produtoDaLoja, produtoDoTake } from "../foto.ts";
import { api, useCatalogo, useLoja } from "../loja.tsx";
import { Icone, Modal, Vazio } from "../pecas.tsx";
import { Vitrine } from "./Catalogo.tsx";
import { Exportados, PreviaImagem } from "./Imagens.tsx";

const EscolherProduto: React.FC<{
  varios: boolean;
  aoEscolher: (p: Produto[]) => void;
  aoFechar: () => void;
}> = ({ varios, aoEscolher, aoFechar }) => {
  const { takes, tentar } = useLoja();
  const [aba, setAba] = useState<"loja" | "fotos">("loja");
  const [marcados, setMarcados] = useState<string[]>([]);
  const [ocupado, setOcupado] = useState(false);
  const fotos = takes.filter((t) => t.midia.tipo === "imagem");
  const usar = async (ids: string[]) => {
    setOcupado(true);
    await tentar(async () => {
      const abrir = (id: string) =>
        aba === "loja"
          ? produtoDaLoja(id)
          : produtoDoTake(fotos.find((t) => t.id === id)!);
      aoEscolher(await Promise.all(ids.map(abrir)));
    });
    setOcupado(false);
  };
  const clicar = (id: string) => {
    if (ocupado) return;
    if (!varios) return void usar([id]);
    setMarcados((m) =>
      m.includes(id) ? m.filter((x) => x !== id) : [...m, id],
    );
  };
  return (
    <Modal
      titulo={varios ? "Escolher produtos" : "Escolher produto"}
      aoFechar={aoFechar}
      largo
    >
      <div className="abas" role="group" aria-label="De onde vem o produto">
        {(
          [
            ["loja", "Catálogo da loja"],
            ["fotos", "Fotos da Biblioteca"],
          ] as const
        ).map(([k, r]) => (
          <button
            key={k}
            aria-pressed={aba === k}
            onClick={() => {
              setAba(k);
              setMarcados([]);
            }}
          >
            {r}
          </button>
        ))}
      </div>
      {aba === "loja" ? (
        <Vitrine
          aoClicar={(i) => clicar(i.id)}
          marcados={varios ? marcados : undefined}
        />
      ) : fotos.length ? (
        <ul className="grade menor">
          {fotos.map((t) => (
            <li key={t.id} className="cartao">
              <button
                className="cartao-abrir"
                aria-pressed={varios ? marcados.includes(t.id) : undefined}
                onClick={() => clicar(t.id)}
              >
                <div className="mini quadrada">
                  <img src={t.midia.url} alt="" loading="lazy" />
                </div>
                <div className="cartao-texto">
                  <strong>{t.nome}</strong>
                  <small>{`${t.marca} ${t.modelo}`.trim()}</small>
                </div>
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <Vazio titulo="Nenhuma foto na Biblioteca" />
      )}
      <footer>
        <small className="quieto" role="status">
          {ocupado
            ? "Buscando o preço e a foto…"
            : aba === "fotos"
              ? "Foto da Biblioteca não tem preço: ele é digitado e não é conferido."
              : ""}
        </small>
        {varios ? (
          <button
            className="principal"
            disabled={!marcados.length || ocupado}
            onClick={() => void usar(marcados)}
          >
            Usar {marcados.length || ""}
          </button>
        ) : null}
      </footer>
    </Modal>
  );
};

/** Compara a peça com a loja assim que os preços mudam. Não altera nada sozinho. */
const ConferirLoja: React.FC<{
  dados: DadosImagem;
  aoCorrigir: (d: DadosImagem) => void;
}> = ({ dados, aoCorrigir }) => {
  const [r, setR] = useState<Conferencia | { falha: string } | null>(null);
  const [vez, setVez] = useState(0);
  const daLoja = dados.produtos.filter((p) => idDaLoja(p.origem));
  const cheia = dados.produtos.length >= TEMPLATES_IMAGEM[dados.template].min;
  const chave = JSON.stringify([
    dados.template,
    dados.mostrarPreco,
    dados.combo,
    dados.produtos.map((p) => [p.origem, p.centavos]),
  ]);
  const vivo = useRef(dados);
  vivo.current = dados;
  const ativo = cheia && (daLoja.length > 0 || dados.template === "dupla");
  useEffect(() => {
    setR(null);
    if (!ativo) return;
    let vale = true;
    const t = setTimeout(() => {
      api<Conferencia>("POST", "imagens/conferir", {
        dados: vivo.current,
      }).then(
        (x) => vale && setR(x),
        (e: Error) => vale && setR({ falha: e.message }),
      );
    }, 500);
    return () => {
      vale = false;
      clearTimeout(t);
    };
  }, [chave, ativo, vez]);
  if (!ativo) return null;
  if (!r)
    return (
      <p className="quieto" role="status">
        Conferindo na loja…
      </p>
    );
  if ("falha" in r)
    return (
      <div className="conferencia ruim" role="status">
        <p>{r.falha}</p>
        <button className="pequeno" onClick={() => setVez((v) => v + 1)}>
          Tentar de novo
        </button>
      </div>
    );
  const { corrigida } = r;
  const muda =
    corrigida.combo !== dados.combo ||
    corrigida.produtos.some(
      (p, i) => p.centavos !== dados.produtos[i]?.centavos,
    );
  return r.erros.length ? (
    <div className="conferencia ruim" role="status">
      {r.erros.map((e) => (
        <p key={e}>{e}</p>
      ))}
      {muda ? (
        <button className="pequeno" onClick={() => aoCorrigir(corrigida)}>
          Usar os preços da loja
        </button>
      ) : null}
    </div>
  ) : (
    <p className="conferencia certo" role="status">
      <Icone nome="certo" />
      {daLoja.length < dados.produtos.length
        ? "Produtos da loja conferidos. Os demais têm preço digitado."
        : usaPreco(dados)
          ? "Preços e disponibilidade iguais aos da loja."
          : "Disponível na loja."}
    </p>
  );
};

/** Troca a foto do produto por outra da página dele na loja. */
const FotosDaLoja: React.FC<{
  produto: Produto;
  aoTrocar: (p: Partial<Produto>) => void;
}> = ({ produto, aoTrocar }) => {
  const id = idDaLoja(produto.origem);
  const fotos = useCatalogo()?.find((i) => i.id === id)?.fotos ?? [];
  const { tentar } = useLoja();
  const [ocupado, setOcupado] = useState(false);
  if (!id || fotos.length < 2) return null;
  return (
    <div className="fotos-loja" role="group" aria-label="Foto do produto">
      {fotos.slice(0, 8).map((f, n) => (
        <button
          key={f}
          type="button"
          disabled={ocupado}
          aria-label={`Usar a foto ${n + 1}`}
          onClick={async () => {
            setOcupado(true);
            await tentar(async () => {
              const { foto, fundo, caixa, proporcao } = await produtoDaLoja(
                id,
                n,
              );
              aoTrocar({
                ...{ foto, fundo, caixa, proporcao },
                ...{ zoom: 1, px: 0.5, py: 0.5 },
              });
            });
            setOcupado(false);
          }}
        >
          <img src={fotoDaLoja(f, 240)} alt="" loading="lazy" />
        </button>
      ))}
    </div>
  );
};

const LoteImagens: React.FC<{
  imagem: Imagem;
  dados: DadosImagem;
  salvar: () => Promise<boolean>;
  aoFechar: () => void;
}> = ({ imagem, dados, salvar, aoFechar }) => {
  const { mudar, tentar, avisar } = useLoja();
  const um = TEMPLATES_IMAGEM[dados.template].max === 1;
  const [quantidade, setQuantidade] = useState(3);
  const [titulos, setTitulos] = useState("");
  const [ctas, setCtas] = useState("");
  const [produtos, setProdutos] = useState<Produto[]>([]);
  const [arranjo, setArranjo] = useState(true);
  const [ordem, setOrdem] = useState(!um);
  const [formatos, setFormatos] = useState<Formato[]>(IDS_FORMATO);
  const [escolher, setEscolher] = useState(false);
  const [ocupado, setOcupado] = useState(false);
  const linhas = (s: string, max: number) =>
    s
      .split("\n")
      .map((x) => x.trim().slice(0, max))
      .filter(Boolean)
      .slice(0, 20);
  const o = {
    quantidade,
    titulos: linhas(titulos, 50),
    ctas: linhas(ctas, 24),
    produtos,
    arranjo,
    ordem,
  };
  const lista = gerarVariacoesImagem(dados, o);
  const falta = lista.length < quantidade;
  const incompleta = lista.map((v) => pendencia(v.dados)).find(Boolean);
  const gerar = async (exportar: boolean) => {
    setOcupado(true);
    await tentar(async () => {
      if (!(await salvar())) return;
      const r = await api<{ lote: string; imagens: Imagem[] }>(
        "POST",
        `imagens/${imagem.id}/variacoes`,
        { ...o, formatos: exportar ? formatos : [] },
      );
      mudar((s) => ({ imagens: [...r.imagens, ...s.imagens] }));
      avisar(
        exportar
          ? `${r.imagens.length * formatos.length} PNGs entraram na fila.`
          : `${r.imagens.length} variações criadas.`,
      );
      location.hash = `#/imagens/${r.lote}`;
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
          <label>
            Títulos, um por linha
            <textarea
              rows={3}
              value={titulos}
              placeholder={dados.textos.titulo || "O nome do produto"}
              onChange={(e) => setTitulos(e.target.value)}
            />
          </label>
          <label>
            CTAs, um por linha
            <textarea
              rows={3}
              value={ctas}
              placeholder={dados.textos.cta}
              onChange={(e) => setCtas(e.target.value)}
            />
          </label>
          {um ? (
            <button onClick={() => setEscolher(true)}>
              {produtos.length
                ? `${produtos.length} produtos no lote`
                : "Variar o produto"}
            </button>
          ) : (
            <label className="caixa">
              <input
                type="checkbox"
                checked={ordem}
                onChange={(e) => setOrdem(e.target.checked)}
              />
              Mudar a ordem dos produtos
            </label>
          )}
          <label className="caixa">
            <input
              type="checkbox"
              checked={arranjo}
              onChange={(e) => setArranjo(e.target.checked)}
            />
            Variar o arranjo
          </label>
          <div className="linha" role="group" aria-label="Formatos">
            {IDS_FORMATO.map((f) => (
              <label key={f} className="caixa">
                <input
                  type="checkbox"
                  checked={formatos.includes(f)}
                  onChange={() =>
                    setFormatos((l) =>
                      l.includes(f) ? l.filter((x) => x !== f) : [...l, f],
                    )
                  }
                />
                {f.replace("x", "×")}
              </label>
            ))}
          </div>
        </div>
        <div>
          <h3>O que vai ser criado</h3>
          <ol className="previa-lote imagens">
            {lista.map((v, i) => (
              <li key={i}>
                <i>
                  <PreviaImagem dados={v.dados} formato="1080x1080" />
                </i>
                <span>{v.resumo}</span>
              </li>
            ))}
          </ol>
          {falta ? (
            <p className="ruim">
              Estas opções rendem {lista.length} de {quantidade}. Acrescente
              textos{um ? " ou produtos" : ""}.
            </p>
          ) : incompleta ? (
            <p className="ruim">{incompleta}</p>
          ) : null}
        </div>
      </div>
      <footer>
        <button disabled={falta || ocupado} onClick={() => void gerar(false)}>
          Só criar
        </button>
        <button
          className="principal"
          disabled={falta || ocupado || !!incompleta || !formatos.length}
          onClick={() => void gerar(true)}
        >
          Criar e exportar {lista.length * formatos.length} PNGs
        </button>
      </footer>
      {escolher ? (
        <EscolherProduto
          varios
          aoFechar={() => setEscolher(false)}
          aoEscolher={(p) => {
            setProdutos(p.slice(0, 20));
            setEscolher(false);
          }}
        />
      ) : null}
    </Modal>
  );
};

/** Aceita 149,90, 149.90, 1.459,60 e 1459. Nulo quando não dá para entender. */
const lerReais = (t: string) => {
  const limpo = t.replace(/[^\d,.]/g, "");
  // Sem vírgula, o ponto só é decimal com uma ou duas casas no fim: 1.459 é mil e tantos.
  const n = Number(
    limpo.includes(",")
      ? limpo.replaceAll(".", "").replace(",", ".")
      : /^\d+\.\d{1,2}$/.test(limpo)
        ? limpo
        : limpo.replaceAll(".", ""),
  );
  return limpo && Number.isFinite(n) && n > 0 && n < 1_000_000
    ? Math.round(n * 100)
    : null;
};
/** Vale enquanto se digita; ao sair, mostra o valor formatado. */
const Reais: React.FC<{
  rotulo: string;
  valor: number | null;
  aoMudar: (c: number | null) => void;
}> = ({ rotulo, valor, aoMudar }) => {
  const [t, setT] = useState<string | null>(null);
  return (
    <label>
      {rotulo}
      <input
        inputMode="decimal"
        placeholder="R$ 0,00"
        value={
          // O valor pode mudar por fora ("Usar os preços da loja"): vale o novo.
          t !== null && lerReais(t) === valor
            ? t
            : valor
              ? formatarPreco(valor)
              : ""
        }
        onChange={(e) => {
          setT(e.target.value);
          aoMudar(lerReais(e.target.value));
        }}
        onBlur={() => setT(null)}
      />
    </label>
  );
};

const Mesa: React.FC<{ imagem: Imagem }> = ({ imagem }) => {
  const { mudar, tentar, avisar } = useLoja();
  const [nome, setNome] = useState(imagem.nome);
  const [d, setD] = useState<DadosImagem>(imagem.dados);
  const [sel, setSel] = useState<string | null>(d.produtos[0]?.uid ?? null);
  const [escolher, setEscolher] = useState<"novo" | "troca" | null>(
    d.produtos.length ? null : "novo",
  );
  const [lote, setLote] = useState(false);
  const [formato, setFormato] = useState<Formato>("1080x1920");
  const [estado, setEstado] = useState<"salvo" | "editando" | "erro">("salvo");
  const tpl = TEMPLATES_IMAGEM[d.template];

  // Salvamento automático: sempre grava a última versão, inclusive ao sair da tela.
  const vivo = useRef({ nome, d, gravado: JSON.stringify([nome, d]) });
  vivo.current.nome = nome;
  vivo.current.d = d;
  const salvar = async (): Promise<boolean> => {
    const v = vivo.current;
    const retrato = JSON.stringify([v.nome, v.d]);
    if (retrato === v.gravado) return true;
    try {
      const r = await api<{ imagem: Imagem }>("PUT", `imagens/${imagem.id}`, {
        nome: v.nome,
        dados: v.d,
      });
      v.gravado = retrato;
      mudar((s) => ({
        imagens: s.imagens.map((i) => (i.id === imagem.id ? r.imagem : i)),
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

  const atual = d.produtos.find((p) => p.uid === sel);
  const falta = pendencia(d);
  const textos = (p: Partial<DadosImagem["textos"]>) =>
    setD((x) => ({ ...x, textos: { ...x.textos, ...p } }));
  const produto = (p: Partial<Produto>) =>
    setD((x) => ({
      ...x,
      produtos: x.produtos.map((y) => (y.uid === sel ? { ...y, ...p } : y)),
    }));
  const mover = (de: number, para: number) =>
    setD((x) => {
      const l = [...x.produtos];
      l.splice(para, 0, ...l.splice(de, 1));
      return { ...x, produtos: l };
    });
  const colocar = (novos: Produto[]) => {
    if (escolher === "troca" && atual)
      setD((x) => ({
        ...x,
        // O total dos dois pares era do produto antigo.
        combo: null,
        produtos: x.produtos.map((p) => (p.uid === sel ? novos[0] : p)),
      }));
    else
      setD((x) => ({
        ...x,
        combo: null,
        produtos: [...x.produtos, ...novos].slice(0, tpl.max),
      }));
    setSel(novos[0]?.uid ?? null);
    setEscolher(null);
  };
  const campo = (
    k: keyof DadosImagem["textos"],
    rotulo: string,
    max: number,
    dica?: string,
  ) => (
    <label>
      {rotulo}
      <input
        value={d.textos[k]}
        maxLength={max}
        placeholder={dica}
        onChange={(e) => textos({ [k]: e.target.value })}
      />
    </label>
  );
  const doProduto = (
    k: "nome" | "craque" | "marca" | "linha",
    rotulo: string,
    max: number,
  ) => (
    <label>
      {rotulo}
      <input
        value={atual?.[k] ?? ""}
        maxLength={max}
        onChange={(e) => produto({ [k]: e.target.value })}
      />
    </label>
  );
  const ajuste = (
    k: "zoom" | "px" | "py",
    rotulo: string,
    min: number,
    max: number,
  ) => (
    <label className="faixa">
      <span>
        {rotulo}
        {k === "zoom" ? <small>{atual?.zoom.toFixed(2)}×</small> : null}
      </span>
      <input
        type="range"
        min={min}
        max={max}
        step={0.01}
        value={atual?.[k] ?? 0.5}
        onChange={(e) => produto({ [k]: Number(e.target.value) })}
      />
    </label>
  );

  return (
    <div className="editor">
      <header className="editor-topo">
        <a
          className="so-icone"
          href={imagem.lote ? `#/imagens/${imagem.lote}` : "#/imagens"}
          aria-label="Voltar"
        >
          <Icone nome="voltar" />
        </a>
        <input
          className="editor-nome"
          aria-label="Nome da imagem"
          value={nome}
          maxLength={100}
          onChange={(e) => setNome(e.target.value)}
          onBlur={() => nome.trim() || setNome(imagem.nome)}
        />
        <small className={estado === "erro" ? "ruim" : "quieto"} role="status">
          {estado === "salvo"
            ? "Salvo"
            : estado === "erro"
              ? "Não salvou"
              : "Salvando…"}
        </small>
        <button disabled={!d.produtos.length} onClick={() => setLote(true)}>
          <Icone nome="lote" /> Gerar variações
        </button>
        <button
          className="principal"
          disabled={!!falta}
          title={falta ?? undefined}
          onClick={() =>
            void tentar(async () => {
              if (!(await salvar())) return;
              await api("POST", "imagens/exportar", {
                ids: [imagem.id],
                formatos: IDS_FORMATO,
              });
              avisar("Os dois formatos entraram na fila.");
            })
          }
        >
          Exportar PNG
        </button>
      </header>

      <div className="painel-takes">
        <h2>
          Produtos <small>{d.produtos.length}</small>
        </h2>
        <ol className="sequencia">
          {d.produtos.map((p, k) => (
            <li key={p.uid} aria-current={p.uid === sel || undefined}>
              <button className="seq-abrir" onClick={() => setSel(p.uid)}>
                <img className="quadrada" src={p.foto} alt="" />
                <span>
                  <strong>{p.craque || p.nome || "Sem nome"}</strong>
                  <small>
                    {p.centavos ? formatarPreco(p.centavos) : "Sem preço"}
                  </small>
                </span>
              </button>
              {d.produtos.length > 1 ? (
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
                    disabled={k === d.produtos.length - 1}
                    onClick={() => mover(k, k + 1)}
                  >
                    <Icone nome="descer" />
                  </button>
                </div>
              ) : null}
            </li>
          ))}
        </ol>
        {d.produtos.length < tpl.max ? (
          <button onClick={() => setEscolher("novo")}>
            <Icone nome="criar" /> Adicionar produto
          </button>
        ) : null}
        <Exportados id={imagem.id} />
      </div>

      <div className="palco">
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
        <div className={`quadro q-${formato}`}>
          <PreviaImagem dados={d} formato={formato} />
        </div>
        {falta ? <p className="ruim">{falta}</p> : null}
        <ConferirLoja dados={d} aoCorrigir={setD} />
      </div>

      <div className="painel-campos formulario">
        {atual ? (
          <fieldset>
            <legend>Produto</legend>
            {doProduto("nome", "Modelo", 60)}
            {d.template === "craques"
              ? doProduto("craque", "Craque", 40)
              : null}
            <div className="dupla">
              {doProduto("marca", "Marca", 40)}
              {doProduto("linha", "Linha", 40)}
            </div>
            {usaPreco(d) ? (
              <Reais
                rotulo="Preço do par"
                valor={atual.centavos}
                aoMudar={(centavos) => produto({ centavos })}
              />
            ) : null}
            <FotosDaLoja produto={atual} aoTrocar={produto} />
            {ajuste("zoom", "Zoom", 0.5, 3)}
            {ajuste("px", "Posição horizontal", 0, 1)}
            {ajuste("py", "Posição vertical", 0, 1)}
            <div className="linha">
              <button type="button" onClick={() => setEscolher("troca")}>
                <Icone nome="trocar" /> Trocar
              </button>
              {tpl.max > 1 ? (
                <button
                  type="button"
                  onClick={() => {
                    const resto = d.produtos.filter((p) => p.uid !== sel);
                    setD((x) => ({ ...x, combo: null, produtos: resto }));
                    setSel(resto[0]?.uid ?? null);
                  }}
                >
                  <Icone nome="lixo" /> Tirar
                </button>
              ) : null}
            </div>
          </fieldset>
        ) : null}
        <fieldset>
          <legend>Textos</legend>
          {campo(
            "titulo",
            "Título",
            50,
            tpl.max === 1 ? "O nome do produto" : undefined,
          )}
          {campo("selo", "Campanha", 30)}
          {d.template === "premium"
            ? null
            : campo("apoio", "Linha de apoio", 50)}
          {campo("cta", "Botão (CTA)", 24)}
        </fieldset>
        {d.template === "dupla" || d.template === "premium" ? (
          <fieldset>
            <legend>Oferta</legend>
            {d.template === "dupla" ? (
              <>
                <Reais
                  rotulo="Preço dos dois pares"
                  valor={d.combo}
                  aoMudar={(combo) => setD((x) => ({ ...x, combo }))}
                />
                <small className="quieto">
                  O total é conferido com a promoção em vigor na loja.
                </small>
              </>
            ) : (
              <label className="caixa">
                <input
                  type="checkbox"
                  checked={d.mostrarPreco}
                  onChange={(e) =>
                    setD((x) => ({ ...x, mostrarPreco: e.target.checked }))
                  }
                />
                Mostrar o preço
              </label>
            )}
          </fieldset>
        ) : null}
        <fieldset>
          <legend>Aparência</legend>
          <label>
            Arranjo
            <select
              value={d.arranjo}
              onChange={(e) =>
                setD((x) => ({ ...x, arranjo: Number(e.target.value) }))
              }
            >
              {tpl.arranjos.map((a, i) => (
                <option key={a} value={i}>
                  {a}
                </option>
              ))}
            </select>
          </label>
          <div className="cores quatro">
            {(
              [
                ["fundo", "Fundo"],
                ["destaque", "Destaque"],
                ["luz", "Detalhes"],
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
        <EscolherProduto
          varios={escolher === "novo" && tpl.max > 1}
          aoEscolher={colocar}
          aoFechar={() => setEscolher(null)}
        />
      ) : null}
      {lote ? (
        <LoteImagens
          imagem={imagem}
          dados={d}
          salvar={salvar}
          aoFechar={() => setLote(false)}
        />
      ) : null}
    </div>
  );
};

export const ImagemEditor: React.FC<{ id?: string }> = ({ id }) => {
  const { imagens } = useLoja();
  const imagem = imagens.find((i) => i.id === id);
  return imagem ? (
    <Mesa imagem={imagem} />
  ) : (
    <Vazio titulo="Esta imagem não existe mais">
      <a className="botao" href="#/imagens">
        Ver imagens
      </a>
    </Vazio>
  );
};
