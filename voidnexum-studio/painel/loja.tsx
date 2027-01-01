import { createContext, useContext, useEffect, useMemo, useState } from "react";
import type { ReactNode } from "react";
import type {
  Criativo,
  Motor,
  Take,
  TemplateSalvo,
  Trabalho,
} from "../compartilhado/tipos.ts";

export type Tudo = {
  motor: Motor;
  takes: Take[];
  criativos: Criativo[];
  templates: TemplateSalvo[];
  trabalhos: Trabalho[];
};

export const api = async <T,>(
  metodo: string,
  rota: string,
  corpo?: unknown,
): Promise<T> => {
  const r = await fetch(`/api/${rota}`, {
    method: metodo,
    headers: corpo ? { "Content-Type": "application/json" } : {},
    body: corpo ? JSON.stringify(corpo) : undefined,
  }).catch(() => {
    throw new Error("O estúdio não respondeu. Confira se ele está aberto.");
  });
  const j = (await r.json().catch(() => ({}))) as T & { erro?: string };
  if (!r.ok) throw new Error(j.erro ?? `Falha ${r.status}`);
  return j;
};

/** Envio com progresso real de upload. */
export const enviarArquivo = (
  arquivo: File,
  ficha: { marca: string; modelo: string; tipo: string },
  aoProgredir: (p: number) => void,
) =>
  new Promise<Take>((ok, falha) => {
    const x = new XMLHttpRequest();
    x.open(
      "POST",
      `/api/importar?${new URLSearchParams({ arquivo: arquivo.name, ...ficha })}`,
    );
    x.upload.onprogress = (e) =>
      e.lengthComputable && aoProgredir(e.loaded / e.total);
    x.onload = () => {
      const j = JSON.parse(x.responseText || "{}") as {
        take?: Take;
        erro?: string;
      };
      if (x.status === 200 && j.take) ok(j.take);
      else falha(new Error(j.erro ?? `Falha ${x.status}`));
    };
    x.onerror = () => falha(new Error("O envio foi interrompido."));
    x.send(arquivo);
  });

type Aviso = { id: number; texto: string; erro: boolean };
type Loja = Tudo & {
  online: boolean;
  mapa: Map<string, Take>;
  mudar: (f: (t: Tudo) => Partial<Tudo>) => void;
  avisar: (texto: string, erro?: boolean) => void;
  /** Executa e mostra o erro na tela, sem engolir nada. */
  tentar: <T>(f: () => Promise<T>) => Promise<T | undefined>;
  avisos: Aviso[];
};

const Ctx = createContext<Loja | null>(null);
export const useLoja = () => useContext(Ctx)!;

export const Provedor: React.FC<{ children: ReactNode }> = ({ children }) => {
  const [tudo, setTudo] = useState<Tudo | null>(null);
  const [falha, setFalha] = useState("");
  const [online, setOnline] = useState(false);
  const [avisos, setAvisos] = useState<Aviso[]>([]);

  useEffect(() => {
    const es = new EventSource("/api/eventos");
    // A cada (re)conexão busca o estado inteiro: nada se perde se o servidor reiniciar.
    es.onopen = () => {
      setOnline(true);
      api<Tudo>("GET", "tudo").then(setTudo, (e: Error) => setFalha(e.message));
    };
    es.onerror = () => setOnline(false);
    es.addEventListener("motor", (e) => {
      const motor = JSON.parse(e.data as string) as Motor;
      setTudo((t) => t && { ...t, motor });
    });
    es.addEventListener("trabalho", (e) => {
      const novo = JSON.parse(e.data as string) as Trabalho;
      setTudo(
        (t) =>
          t && {
            ...t,
            trabalhos: t.trabalhos.some((x) => x.id === novo.id)
              ? t.trabalhos.map((x) => (x.id === novo.id ? novo : x))
              : [novo, ...t.trabalhos],
          },
      );
    });
    return () => es.close();
  }, []);

  const takes = tudo?.takes;
  const mapa = useMemo(
    () => new Map((takes ?? []).map((t) => [t.id, t])),
    [takes],
  );
  const acoes = useMemo(() => {
    const avisar = (texto: string, erro = false) => {
      const id = Date.now() + Math.random();
      setAvisos((a) => [...a.slice(-3), { id, texto, erro }]);
      setTimeout(
        () => setAvisos((a) => a.filter((x) => x.id !== id)),
        erro ? 8000 : 3500,
      );
    };
    return {
      avisar,
      mudar: (f: (t: Tudo) => Partial<Tudo>) =>
        setTudo((t) => t && { ...t, ...f(t) }),
      tentar: async <T,>(f: () => Promise<T>) => {
        try {
          return await f();
        } catch (e) {
          avisar((e as Error).message, true);
          return undefined;
        }
      },
    };
  }, []);

  if (!tudo)
    return (
      <div className="abrindo" role="status">
        {falha || "Abrindo o estúdio…"}
      </div>
    );
  return (
    <Ctx.Provider value={{ ...tudo, ...acoes, online, mapa, avisos }}>
      {children}
    </Ctx.Provider>
  );
};
