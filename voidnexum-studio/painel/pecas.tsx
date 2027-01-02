import { useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { TIPOS_TAKE } from "../compartilhado/tipos.ts";
import type { Take, TipoTake } from "../compartilhado/tipos.ts";

const TRACOS = {
  biblioteca: "M4 5h7v6H4zM13 5h7v6h-7zM4 13h7v6H4zM13 13h7v6h-7z",
  criar: "M12 5v14M5 12h14",
  criativos: "M7 3h10v18H7zM10.5 9l4 3-4 3z",
  imagens: "M4 5h16v14H4zM4 16l5-5 4 4 2-2 5 5M15.5 9.5h.01",
  loja: "M4 9l2-5h12l2 5M5 9v11h14V9M4 9h16M9.5 20v-6h5v6",
  fila: "M4 6h16M4 12h10M4 18h6M17 14v6l4-3z",
  prontas: "M4 7l8-4 8 4-8 4zM4 12l8 4 8-4M4 17l8 4 8-4",
  baixar: "M12 4v11M7 11l5 5 5-5M5 20h14",
  certo: "M5 12.5l4.5 4.5L19 7",
  x: "M6 6l12 12M18 6L6 18",
  repetir: "M19 12a7 7 0 1 1-2-5M19 4v4h-4",
  tocar: "M8 5l11 7-11 7z",
  subir: "M6 14l6-6 6 6",
  descer: "M6 10l6 6 6-6",
  lixo: "M5 7h14M10 7V4h4v3M7 7l1 13h8l1-13",
  copiar: "M9 9h11v11H9zM5 15V4h11",
  lote: "M4 4h9v9H4zM8 16h8V8M11 20h9v-9",
  editar: "M4 20l1-5L16 4l4 4L9 19z",
  voltar: "M14 6l-6 6 6 6",
  enviar: "M12 20V8M7 12l5-5 5 5M5 4h14",
  corte: "M6 4v16M18 4v16M6 12h12",
  trocar: "M4 8h14l-3-3M20 16H6l3 3",
};
export type NomeIcone = keyof typeof TRACOS;
export const Icone: React.FC<{ nome: NomeIcone }> = ({ nome }) => (
  <svg viewBox="0 0 24 24" className="icone" aria-hidden="true">
    <path d={TRACOS[nome]} />
  </svg>
);

export const Modal: React.FC<{
  titulo: string;
  aoFechar: () => void;
  largo?: boolean;
  children: ReactNode;
}> = ({ titulo, aoFechar, largo, children }) => {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current!;
    d.showModal();
    return () => d.close();
  }, []);
  return (
    <dialog
      ref={ref}
      className={largo ? "modal largo" : "modal"}
      aria-label={titulo}
      onCancel={(e) => {
        e.preventDefault();
        aoFechar();
      }}
      onMouseDown={(e) => e.target === ref.current && aoFechar()}
    >
      <div className="modal-corpo">
        <header>
          <h2>{titulo}</h2>
          <button className="so-icone" onClick={aoFechar} aria-label="Fechar">
            <Icone nome="x" />
          </button>
        </header>
        {children}
      </div>
    </dialog>
  );
};

/** Botão que pede um segundo clique antes de remover. */
export const Confirmar: React.FC<{
  rotulo: string;
  pergunta: string;
  aoConfirmar: () => void;
}> = ({ rotulo, pergunta, aoConfirmar }) => {
  const [armado, setArmado] = useState(false);
  useEffect(() => {
    if (!armado) return;
    const t = setTimeout(() => setArmado(false), 4000);
    return () => clearTimeout(t);
  }, [armado]);
  return armado ? (
    <button className="perigo pequeno" onClick={aoConfirmar}>
      {pergunta}
    </button>
  ) : (
    <button
      className="so-icone"
      aria-label={rotulo}
      title={rotulo}
      onClick={() => setArmado(true)}
    >
      <Icone nome="lixo" />
    </button>
  );
};

export const segundos = (s: number) =>
  `${s.toLocaleString("pt-BR", { maximumFractionDigits: 1 })} s`;
export const megas = (b: number) =>
  `${(b / 1048576).toLocaleString("pt-BR", { maximumFractionDigits: 1 })} MB`;

/** Miniatura que toca o trecho exato do take ao passar o mouse ou focar. */
export const MiniTake: React.FC<{ take: Take; tocando?: boolean }> = ({
  take,
  tocando,
}) => {
  const ref = useRef<HTMLVideoElement>(null);
  const toca = tocando && take.midia.tipo === "video";
  return (
    <div className="mini">
      {take.mini ? (
        <img src={take.mini} alt="" loading="lazy" />
      ) : (
        <div className="mini-som">
          <i />
          <i />
          <i />
          <i />
          <i />
        </div>
      )}
      {toca ? (
        <video
          ref={ref}
          src={`${take.midia.url}#t=${take.inicio}`}
          muted
          autoPlay
          playsInline
          onTimeUpdate={(e) => {
            const v = e.currentTarget;
            if (v.currentTime >= take.inicio + take.duracao)
              v.currentTime = take.inicio;
          }}
        />
      ) : null}
      {take.midia.tipo !== "imagem" ? (
        <span className="mini-tempo">{segundos(take.duracao)}</span>
      ) : null}
    </div>
  );
};

export type Filtro = {
  busca: string;
  marca: string;
  modelo: string;
  tipo: string;
};
export const SEM_FILTRO: Filtro = {
  busca: "",
  marca: "",
  modelo: "",
  tipo: "",
};

export const filtrar = (takes: Take[], f: Filtro) => {
  const alvo = f.busca.trim().toLocaleLowerCase("pt-BR");
  return takes.filter(
    (t) =>
      (!f.marca || t.marca === f.marca) &&
      (!f.modelo || t.modelo === f.modelo) &&
      (!f.tipo || t.tipo === f.tipo) &&
      (!alvo ||
        `${t.nome} ${t.marca} ${t.modelo} ${TIPOS_TAKE[t.tipo]} ${t.midia.nome}`
          .toLocaleLowerCase("pt-BR")
          .includes(alvo)),
  );
};

const unicos = (l: string[]) =>
  [...new Set(l.filter(Boolean))].sort((a, b) => a.localeCompare(b, "pt-BR"));

export const Filtros: React.FC<{
  takes: Take[];
  valor: Filtro;
  aoMudar: (f: Filtro) => void;
}> = ({ takes, valor, aoMudar }) => {
  const m = (p: Partial<Filtro>) => aoMudar({ ...valor, ...p });
  const daMarca = takes.filter((t) => !valor.marca || t.marca === valor.marca);
  const tipos = unicos(takes.map((t) => t.tipo)) as TipoTake[];
  return (
    <div className="filtros">
      <input
        type="search"
        placeholder="Buscar por nome, marca ou modelo"
        aria-label="Buscar"
        value={valor.busca}
        onChange={(e) => m({ busca: e.target.value })}
      />
      <select
        aria-label="Marca"
        value={valor.marca}
        onChange={(e) => m({ marca: e.target.value, modelo: "" })}
      >
        <option value="">Todas as marcas</option>
        {unicos(takes.map((t) => t.marca)).map((x) => (
          <option key={x}>{x}</option>
        ))}
      </select>
      <select
        aria-label="Modelo"
        value={valor.modelo}
        onChange={(e) => m({ modelo: e.target.value })}
      >
        <option value="">Todos os modelos</option>
        {unicos(daMarca.map((t) => t.modelo)).map((x) => (
          <option key={x}>{x}</option>
        ))}
      </select>
      <select
        aria-label="Tipo de take"
        value={valor.tipo}
        onChange={(e) => m({ tipo: e.target.value })}
      >
        <option value="">Todos os takes</option>
        {tipos.map((x) => (
          <option key={x} value={x}>
            {TIPOS_TAKE[x]}
          </option>
        ))}
      </select>
    </div>
  );
};

export const Vazio: React.FC<{ titulo: string; children?: ReactNode }> = ({
  titulo,
  children,
}) => (
  <div className="vazio">
    <strong>{titulo}</strong>
    {children}
  </div>
);
