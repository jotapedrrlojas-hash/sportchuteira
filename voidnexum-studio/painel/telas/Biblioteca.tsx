import { useRef, useState } from "react";
import { TIPOS_TAKE } from "../../compartilhado/tipos.ts";
import type { Take, TipoTake } from "../../compartilhado/tipos.ts";
import { api, enviarArquivo, useLoja } from "../loja.tsx";
import {
  Confirmar,
  filtrar,
  Filtros,
  Icone,
  MiniTake,
  Modal,
  segundos,
  SEM_FILTRO,
  Vazio,
} from "../pecas.tsx";

const Tipos: React.FC<{ valor: TipoTake; aoMudar: (t: TipoTake) => void }> = ({
  valor,
  aoMudar,
}) => (
  <label>
    Tipo de take
    <select value={valor} onChange={(e) => aoMudar(e.target.value as TipoTake)}>
      {Object.entries(TIPOS_TAKE).map(([k, v]) => (
        <option key={k} value={k}>
          {v}
        </option>
      ))}
    </select>
  </label>
);

type Envio = {
  arquivo: File;
  estado: "espera" | "enviando" | "pronto" | "erro";
  p: number;
  erro?: string;
};

const Importar: React.FC<{ inicial: File[]; aoFechar: () => void }> = ({
  inicial,
  aoFechar,
}) => {
  const { takes, mudar } = useLoja();
  const [envios, setEnvios] = useState<Envio[]>(
    inicial.map((arquivo) => ({ arquivo, estado: "espera", p: 0 })),
  );
  const [marca, setMarca] = useState("");
  const [modelo, setModelo] = useState("");
  const [tipo, setTipo] = useState<TipoTake>("par");
  const [ocupado, setOcupado] = useState(false);
  const campo = useRef<HTMLInputElement>(null);
  const unicos = (k: "marca" | "modelo") => [
    ...new Set(takes.map((t) => t[k]).filter(Boolean)),
  ];
  const pendentes = envios.filter((e) => e.estado !== "pronto").length;

  const enviar = async () => {
    setOcupado(true);
    for (const [i, e] of envios.entries()) {
      if (e.estado === "pronto") continue;
      const m = (p: Partial<Envio>) =>
        setEnvios((l) => l.map((x, j) => (j === i ? { ...x, ...p } : x)));
      m({ estado: "enviando", p: 0, erro: undefined });
      try {
        const t = await enviarArquivo(
          e.arquivo,
          { marca: marca.trim(), modelo: modelo.trim(), tipo },
          (p) => m({ p }),
        );
        mudar((s) => ({ takes: [t, ...s.takes] }));
        m({ estado: "pronto", p: 1 });
      } catch (x) {
        m({ estado: "erro", erro: (x as Error).message });
      }
    }
    setOcupado(false);
  };

  return (
    <Modal titulo="Importar mídia" aoFechar={aoFechar}>
      <form
        className="formulario"
        onSubmit={(e) => {
          e.preventDefault();
          void enviar();
        }}
      >
        <input
          ref={campo}
          type="file"
          id="arquivos"
          multiple
          className="escondido"
          accept="video/*,image/jpeg,image/png,image/webp,audio/*"
          onChange={(e) => {
            const novos = [...(e.target.files ?? [])];
            setEnvios((l) => [
              ...l,
              ...novos.map((arquivo) => ({
                arquivo,
                estado: "espera" as const,
                p: 0,
              })),
            ]);
            e.target.value = "";
          }}
        />
        <button
          type="button"
          className="solta"
          onClick={() => campo.current?.click()}
        >
          <Icone nome="enviar" />
          Escolher vídeos, imagens ou trilhas
          <small>MP4, MOV, WebM, JPG, PNG, WebP, WAV, MP3, até 2 GB</small>
        </button>
        {envios.length ? (
          <ul className="envios">
            {envios.map((e, i) => (
              <li key={i}>
                <span>{e.arquivo.name}</span>
                {e.estado === "erro" ? (
                  <em className="ruim">{e.erro}</em>
                ) : e.estado === "enviando" ? (
                  e.p < 1 ? (
                    <progress value={e.p} />
                  ) : (
                    <em>Conferindo e convertendo…</em>
                  )
                ) : (
                  <em className={e.estado === "pronto" ? "bom" : ""}>
                    {e.estado === "pronto" ? "Na biblioteca" : "Aguardando"}
                  </em>
                )}
              </li>
            ))}
          </ul>
        ) : null}
        <div className="dupla">
          <label>
            Marca
            <input
              list="marcas"
              value={marca}
              maxLength={40}
              onChange={(e) => setMarca(e.target.value)}
            />
          </label>
          <label>
            Modelo
            <input
              list="modelos"
              value={modelo}
              maxLength={80}
              onChange={(e) => setModelo(e.target.value)}
            />
          </label>
        </div>
        <datalist id="marcas">
          {unicos("marca").map((x) => (
            <option key={x} value={x} />
          ))}
        </datalist>
        <datalist id="modelos">
          {unicos("modelo").map((x) => (
            <option key={x} value={x} />
          ))}
        </datalist>
        <Tipos valor={tipo} aoMudar={setTipo} />
        <footer>
          <button type="button" onClick={aoFechar}>
            {pendentes && !ocupado ? "Cancelar" : "Fechar"}
          </button>
          <button className="principal" disabled={ocupado || !pendentes}>
            {ocupado
              ? "Importando…"
              : pendentes
                ? `Importar ${pendentes} arquivo${pendentes > 1 ? "s" : ""}`
                : envios.length
                  ? "Tudo importado"
                  : "Importar"}
          </button>
        </footer>
      </form>
    </Modal>
  );
};

const FichaTake: React.FC<{ take: Take; aoFechar: () => void }> = ({
  take,
  aoFechar,
}) => {
  const { mudar, tentar, avisar } = useLoja();
  const [f, setF] = useState({
    nome: take.nome,
    tipo: take.tipo,
    marca: take.marca,
    modelo: take.modelo,
    inicio: take.inicio,
    duracao: take.duracao,
    zoom: take.zoom,
    px: take.px,
    py: take.py,
  });
  const video = useRef<HTMLVideoElement>(null);
  const m = (p: Partial<typeof f>) => setF((x) => ({ ...x, ...p }));
  const tempo = take.midia.tipo !== "imagem";
  const fim = f.inicio + f.duracao;
  const arred = (n: number) => Math.round(n * 1000) / 1000;
  const marcar = (ponta: "inicio" | "fim") => {
    const t = video.current?.currentTime ?? 0;
    if (ponta === "inicio")
      m({ inicio: arred(t), duracao: arred(Math.max(0.3, fim - t)) });
    else m({ duracao: arred(Math.max(0.3, t - f.inicio)) });
  };
  const salvar = (novo: boolean) =>
    tentar(async () => {
      const r = await api<{ take: Take }>(
        novo ? "POST" : "PUT",
        novo ? `takes/${take.id}/cortes` : `takes/${take.id}`,
        f,
      );
      mudar((s) => ({
        takes: novo
          ? [r.take, ...s.takes]
          : s.takes.map((t) => (t.id === take.id ? r.take : t)),
      }));
      avisar(novo ? "Novo corte criado." : "Take salvo.");
      aoFechar();
    });

  return (
    <Modal titulo={take.nome} aoFechar={aoFechar} largo>
      <div className="ficha">
        <div className="ficha-midia">
          {take.midia.tipo === "video" ? (
            <video
              ref={video}
              src={take.midia.url}
              controls
              muted
              playsInline
              onLoadedMetadata={(e) =>
                (e.currentTarget.currentTime = take.inicio)
              }
            />
          ) : take.midia.tipo === "imagem" ? (
            <img src={take.midia.url} alt={take.nome} />
          ) : (
            <audio src={take.midia.url} controls />
          )}
          <small>
            {take.midia.nome}
            {take.midia.largura
              ? ` · ${take.midia.largura}×${take.midia.altura}`
              : ""}
            {tempo ? ` · ${segundos(take.midia.duracao)}` : ""}
          </small>
        </div>
        <form
          className="formulario"
          onSubmit={(e) => {
            e.preventDefault();
            void salvar(false);
          }}
        >
          <label>
            Nome
            <input
              required
              maxLength={80}
              value={f.nome}
              onChange={(e) => m({ nome: e.target.value })}
            />
          </label>
          <div className="dupla">
            <label>
              Marca
              <input
                maxLength={40}
                value={f.marca}
                onChange={(e) => m({ marca: e.target.value })}
              />
            </label>
            <label>
              Modelo
              <input
                maxLength={80}
                value={f.modelo}
                onChange={(e) => m({ modelo: e.target.value })}
              />
            </label>
          </div>
          <Tipos valor={f.tipo} aoMudar={(tipo) => m({ tipo })} />
          {take.midia.tipo === "video" ? (
            <fieldset>
              <legend>Corte</legend>
              <div className="dupla">
                <label>
                  Começa em (s)
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    value={arred(f.inicio)}
                    onChange={(e) => m({ inicio: Number(e.target.value) })}
                  />
                </label>
                <label>
                  Duração (s)
                  <input
                    type="number"
                    step="0.01"
                    min="0.3"
                    value={arred(f.duracao)}
                    onChange={(e) => m({ duracao: Number(e.target.value) })}
                  />
                </label>
              </div>
              <div className="linha">
                <button type="button" onClick={() => marcar("inicio")}>
                  Começar no quadro atual
                </button>
                <button type="button" onClick={() => marcar("fim")}>
                  Terminar no quadro atual
                </button>
              </div>
            </fieldset>
          ) : null}
          <footer>
            {take.midia.tipo === "video" ? (
              <button type="button" onClick={() => void salvar(true)}>
                <Icone nome="corte" /> Salvar como novo corte
              </button>
            ) : null}
            <button className="principal">Salvar</button>
          </footer>
        </form>
      </div>
    </Modal>
  );
};

export const CartaoTake: React.FC<{
  take: Take;
  aoAbrir: () => void;
  acao?: React.ReactNode;
}> = ({ take, aoAbrir, acao }) => {
  const [foco, setFoco] = useState(false);
  return (
    <li
      className="cartao"
      onMouseEnter={() => setFoco(true)}
      onMouseLeave={() => setFoco(false)}
    >
      <button
        className="cartao-abrir"
        onClick={aoAbrir}
        aria-label={`${take.nome}, ${take.marca} ${take.modelo}`}
      >
        <MiniTake take={take} tocando={foco} />
      </button>
      <div className="cartao-texto">
        <strong title={take.nome}>{take.nome}</strong>
        <small>
          {[take.marca, take.modelo].filter(Boolean).join(" ") ||
            take.midia.nome}
        </small>
        <div className="cartao-pe">
          <span className="ficha-tipo">{TIPOS_TAKE[take.tipo]}</span>
          {acao}
        </div>
      </div>
    </li>
  );
};

export const Biblioteca: React.FC = () => {
  const { takes, mudar, tentar } = useLoja();
  const [filtro, setFiltro] = useState(SEM_FILTRO);
  const [importar, setImportar] = useState<File[] | null>(null);
  const [aberto, setAberto] = useState<Take | null>(null);
  const [arrastando, setArrastando] = useState(false);
  const visiveis = filtrar(takes, filtro);
  const grupos = new Map<string, Take[]>();
  for (const t of visiveis) {
    const k =
      t.midia.tipo === "audio"
        ? "Trilhas"
        : [t.marca, t.modelo].filter(Boolean).join(" ") || "Sem marca";
    grupos.set(k, [...(grupos.get(k) ?? []), t]);
  }
  const ordem = [...grupos].sort(
    ([a], [b]) =>
      Number(a === "Trilhas") - Number(b === "Trilhas") ||
      a.localeCompare(b, "pt-BR"),
  );

  return (
    <section
      className={arrastando ? "tela arrastando" : "tela"}
      onDragOver={(e) => {
        e.preventDefault();
        setArrastando(true);
      }}
      onDragLeave={(e) =>
        e.currentTarget.contains(e.relatedTarget as Node) ||
        setArrastando(false)
      }
      onDrop={(e) => {
        e.preventDefault();
        setArrastando(false);
        if (e.dataTransfer.files.length) setImportar([...e.dataTransfer.files]);
      }}
    >
      <header className="topo">
        <h1>Biblioteca</h1>
        <button className="principal" onClick={() => setImportar([])}>
          <Icone nome="enviar" /> Importar mídia
        </button>
      </header>
      <Filtros takes={takes} valor={filtro} aoMudar={setFiltro} />
      {!visiveis.length ? (
        <Vazio titulo="Nenhum take com esses filtros">
          <button onClick={() => setFiltro(SEM_FILTRO)}>Limpar filtros</button>
        </Vazio>
      ) : null}
      {ordem.map(([nome, lista]) => (
        <div key={nome} className="grupo">
          <h2>
            {nome} <small>{lista.length}</small>
          </h2>
          <ul className="grade">
            {lista.map((t) => (
              <CartaoTake
                key={t.id}
                take={t}
                aoAbrir={() => setAberto(t)}
                acao={
                  <Confirmar
                    rotulo={`Remover ${t.nome}`}
                    pergunta="Remover?"
                    aoConfirmar={() =>
                      void tentar(async () => {
                        await api("DELETE", `takes/${t.id}`);
                        mudar((s) => ({
                          takes: s.takes.filter((x) => x.id !== t.id),
                        }));
                      })
                    }
                  />
                }
              />
            ))}
          </ul>
        </div>
      ))}
      {importar ? (
        <Importar inicial={importar} aoFechar={() => setImportar(null)} />
      ) : null}
      {aberto ? (
        <FichaTake
          key={aberto.id}
          take={aberto}
          aoFechar={() => setAberto(null)}
        />
      ) : null}
    </section>
  );
};
