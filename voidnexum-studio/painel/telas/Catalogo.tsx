import { useMemo, useState } from "react";
import {
  CORES_LOJA,
  enderecoLoja,
  filtrarCatalogo,
  fotoDaLoja,
  SEM_FILTRO_CATALOGO,
  totalDoPedido,
} from "../../compartilhado/catalogo.ts";
import type {
  FiltroCatalogo,
  ItemCatalogo,
} from "../../compartilhado/catalogo.ts";
import { novaImagem } from "../../compartilhado/imagens.ts";
import type { Imagem } from "../../compartilhado/imagens.ts";
import type { Take } from "../../compartilhado/tipos.ts";
import { formatarPreco } from "../../src/legado/tema.ts";
import { produtoDaLoja } from "../foto.ts";
import { api, useCatalogo, useLoja } from "../loja.tsx";
import { Icone, Modal, Vazio } from "../pecas.tsx";

const unicos = (l: string[]) =>
  [...new Set(l.filter(Boolean))].sort((a, b) => a.localeCompare(b, "pt-BR"));
const PAGINA = 48;

const sincronizar = (completa: boolean) =>
  api("POST", "catalogo/sincronizar", { completa });

const Situacao: React.FC = () => {
  const { catalogo: c } = useLoja();
  if (c.situacao === "lendo")
    return (
      <div className="situacao" role="status">
        <p>
          {c.total
            ? `Lendo a loja: ${c.feitos} de ${c.total} produtos`
            : "Vendo o que mudou na loja"}
        </p>
        <progress value={c.total ? c.feitos / c.total : undefined} />
      </div>
    );
  return (
    <div className="situacao" role="status">
      {c.situacao === "erro" ? (
        <p className="ruim">
          {c.erro}
          {c.terminouEm ? " A lista abaixo é a anterior." : ""}
        </p>
      ) : null}
      {c.terminouEm ? (
        <p className="quieto">
          Atualizado em{" "}
          {new Date(c.terminouEm).toLocaleString("pt-BR", {
            dateStyle: "short",
            timeStyle: "short",
          })}
          {c.falhas
            ? `. ${c.falhas} ${c.falhas === 1 ? "produto não respondeu e ficou" : "produtos não responderam e ficaram"} com os dados anteriores`
            : ""}
        </p>
      ) : null}
    </div>
  );
};

/** Busca, filtros e cartões. A mesma peça serve à tela e à janela de escolha. */
export const Vitrine: React.FC<{
  aoClicar: (i: ItemCatalogo) => void;
  marcados?: string[];
}> = ({ aoClicar, marcados }) => {
  const itens = useCatalogo();
  const { catalogo, tentar } = useLoja();
  const [f, setF] = useState<FiltroCatalogo>(SEM_FILTRO_CATALOGO);
  const [limite, setLimite] = useState(PAGINA);
  const m = (p: Partial<FiltroCatalogo>) => {
    setF((x) => ({ ...x, ...p }));
    setLimite(PAGINA);
  };
  const lista = useMemo(() => filtrarCatalogo(itens ?? [], f), [itens, f]);
  const opcoes = useMemo(() => {
    const de = (k: keyof FiltroCatalogo) => filtrarCatalogo(itens ?? [], f, k);
    return {
      marca: unicos(de("marca").map((i) => i.marca)),
      categoria: unicos(de("categoria").map((i) => i.categoria)),
      craque: unicos(de("craque").flatMap((i) => i.craques)),
      modelo: unicos(de("modelo").map((i) => i.nome)),
      cor: CORES_LOJA.filter(([, r]) =>
        de("cor").some((i) => i.cor.toLowerCase().includes(r)),
      ).map(([n]) => n),
    };
  }, [itens, f]);
  if (!itens) return <p className="quieto">Abrindo o catálogo…</p>;
  if (!itens.length)
    return (
      <Vazio titulo="O catálogo ainda não foi lido">
        <span>
          O estúdio lê as páginas públicas da loja. Nada é alterado no site.
        </span>
        <button
          className="principal"
          disabled={catalogo.situacao === "lendo"}
          onClick={() => void tentar(() => sincronizar(true))}
        >
          {catalogo.situacao === "lendo" ? "Lendo a loja…" : "Ler o catálogo"}
        </button>
      </Vazio>
    );
  const escolha = (
    k: "marca" | "categoria" | "craque" | "modelo" | "cor",
    rotulo: string,
    todos: string,
  ) => (
    <select
      aria-label={rotulo}
      value={f[k]}
      onChange={(e) => m({ [k]: e.target.value })}
    >
      <option value="">{todos}</option>
      {opcoes[k].map((x) => (
        <option key={x}>{x}</option>
      ))}
    </select>
  );
  return (
    <>
      <div className="filtros filtros-loja">
        <input
          type="search"
          aria-label="Buscar no catálogo"
          placeholder="Buscar por nome, craque ou cor"
          value={f.busca}
          onChange={(e) => m({ busca: e.target.value })}
        />
        {escolha("marca", "Marca", "Todas as marcas")}
        {escolha("categoria", "Categoria", "Todas as categorias")}
        {escolha("craque", "Craque", "Todos os craques")}
        {escolha("modelo", "Modelo", "Todos os modelos")}
        {escolha("cor", "Cor", "Todas as cores")}
        <label className="caixa">
          <input
            type="checkbox"
            checked={f.disponiveis}
            onChange={(e) => m({ disponiveis: e.target.checked })}
          />
          Só disponíveis
        </label>
      </div>
      <p className="quieto contagem" role="status">
        {lista.length} {lista.length === 1 ? "produto" : "produtos"}
      </p>
      {lista.length ? (
        <ul className="grade menor">
          {lista.slice(0, limite).map((i) => (
            <li key={i.id} className="cartao">
              <button
                className="cartao-abrir"
                aria-pressed={marcados?.includes(i.id)}
                onClick={() => aoClicar(i)}
              >
                <div className="mini quadrada">
                  {i.fotos[0] ? (
                    <img
                      src={fotoDaLoja(i.fotos[0], 240)}
                      alt=""
                      loading="lazy"
                    />
                  ) : null}
                </div>
                <div className="cartao-texto">
                  <strong title={i.nome}>{i.nome}</strong>
                  <small title={i.cor}>
                    {i.categoria} · {i.cor}
                  </small>
                  <small className={i.centavos ? "valor" : "ruim"}>
                    {i.centavos
                      ? `${i.varia ? "A partir de " : ""}${formatarPreco(i.centavos)}`
                      : "Esgotado"}
                    {i.de ? <s>{formatarPreco(i.de)}</s> : null}
                  </small>
                </div>
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <Vazio titulo="Nenhum produto com estes filtros">
          <button onClick={() => m(SEM_FILTRO_CATALOGO)}>Limpar filtros</button>
        </Vazio>
      )}
      {lista.length > limite ? (
        <button className="mais" onClick={() => setLimite((n) => n + PAGINA)}>
          Mostrar mais
        </button>
      ) : null}
    </>
  );
};

const Detalhe: React.FC<{ item: ItemCatalogo; aoFechar: () => void }> = ({
  item: i,
  aoFechar,
}) => {
  const { mudar, tentar, avisar } = useLoja();
  const [ocupado, setOcupado] = useState(false);
  const fazer = async (f: () => Promise<void>) => {
    setOcupado(true);
    await tentar(f);
    setOcupado(false);
  };
  const dois = i.centavos && !i.outroDesconto ? totalDoPedido([i, i]) : 0;
  return (
    <Modal titulo={i.nome} aoFechar={aoFechar} largo>
      <div className="detalhe-loja">
        <div className="detalhe-fotos">
          {i.fotos.slice(0, 4).map((f) => (
            <img key={f} src={fotoDaLoja(f, 480)} alt="" loading="lazy" />
          ))}
        </div>
        <dl>
          <dt>Preço</dt>
          <dd>
            {i.centavos
              ? `${i.varia ? "A partir de " : ""}${formatarPreco(i.centavos)}`
              : "Esgotado"}
            {i.de ? ` (de ${formatarPreco(i.de)})` : ""}
          </dd>
          {i.centavos && dois && dois < i.centavos * 2 ? (
            <>
              <dt>Dois pares</dt>
              <dd>{formatarPreco(dois)} no carrinho</dd>
            </>
          ) : null}
          {i.promocoes.length ? (
            <>
              <dt>Promoções</dt>
              <dd>{i.promocoes.join(" ")}</dd>
            </>
          ) : null}
          <dt>Numerações à venda</dt>
          <dd>{i.numeracoes.join(", ") || "Nenhuma"}</dd>
          <dt>Cor</dt>
          <dd>{i.cor}</dd>
          <dt>Marca e categoria</dt>
          <dd>
            {i.marca} · {i.categoria}
          </dd>
          {i.craques.length ? (
            <>
              <dt>Craque</dt>
              <dd>{i.craques.join(", ")}</dd>
            </>
          ) : null}
          <dt>Identificador</dt>
          <dd>
            <a href={enderecoLoja(i.id)} target="_blank" rel="noreferrer">
              {i.id}
            </a>
          </dd>
        </dl>
      </div>
      <footer>
        <button
          disabled={ocupado || !i.fotos.length}
          onClick={() =>
            void fazer(async () => {
              const r = await api<{ novas: number; takes: Take[] }>(
                "POST",
                `catalogo/${i.id}/biblioteca`,
                {},
              );
              mudar(() => ({ takes: r.takes }));
              avisar(
                r.novas
                  ? `${r.novas} ${r.novas === 1 ? "foto entrou" : "fotos entraram"} na Biblioteca.`
                  : "As fotos já estavam na Biblioteca.",
              );
            })
          }
        >
          Fotos para a Biblioteca
        </button>
        <button
          className="principal"
          disabled={ocupado || !i.centavos}
          onClick={() =>
            void fazer(async () => {
              const p = await produtoDaLoja(i.id);
              const r = await api<{ imagem: Imagem }>("POST", "imagens", {
                nome: `Oferta ${p.nome}`.slice(0, 100),
                dados: novaImagem("individual", [p]),
              });
              mudar((s) => ({ imagens: [r.imagem, ...s.imagens] }));
              location.hash = `#/imagem/${r.imagem.id}`;
            })
          }
        >
          Criar imagem
        </button>
      </footer>
    </Modal>
  );
};

export const Catalogo: React.FC = () => {
  const { catalogo, tentar } = useLoja();
  const itens = useCatalogo();
  const [aberto, setAberto] = useState<string | null>(null);
  const item = itens?.find((i) => i.id === aberto);
  const lendo = catalogo.situacao === "lendo";
  return (
    <section className="tela">
      <header className="topo">
        <h1>Catálogo</h1>
        {itens?.length ? (
          <div className="acoes">
            <button
              disabled={lendo}
              title="Abre todos os produtos de novo. Leva alguns minutos."
              onClick={() => void tentar(() => sincronizar(true))}
            >
              Ler tudo de novo
            </button>
            <button
              className="principal"
              disabled={lendo}
              onClick={() => void tentar(() => sincronizar(false))}
            >
              <Icone nome="repetir" /> Atualizar
            </button>
          </div>
        ) : null}
      </header>
      <Situacao />
      <Vitrine aoClicar={(i) => setAberto(i.id)} />
      {item ? <Detalhe item={item} aoFechar={() => setAberto(null)} /> : null}
    </section>
  );
};
