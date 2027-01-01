import type { ComponentType } from "react";
import { ANUNCIOS } from "./legado/anuncios";
import { AnuncioVideo } from "./legado/AnuncioVideo";
import { montar } from "./legado/locucao";
import { DURACAO_CRAQUES, PromocaoCraques } from "./legado/PromocaoCraques";
import { REFERENCIAS } from "./legado/referencias/Composicoes";
import { CTA } from "./legado/referencias/Pecas";
import { REFINOS } from "./legado/referencias/Refinos";

export type Pronta = {
  id: string;
  grupo: "Anúncios" | "Referências" | "Refinos e novos";
  duracao: number;
  componente: ComponentType<Record<string, unknown>>;
  props: Record<string, unknown>;
};

const c = (x: unknown) => x as Pronta["componente"];

/** As composições da fábrica original, com os mesmos ids, durações e props. */
export const PRONTAS: Pronta[] = [
  ...ANUNCIOS.map((a) => ({
    id: a.id,
    grupo: "Anúncios" as const,
    duracao: montar(a).total,
    componente: c(AnuncioVideo),
    props: { id: a.id },
  })),
  {
    id: "05-promocao-craques",
    grupo: "Anúncios",
    duracao: DURACAO_CRAQUES,
    componente: c(PromocaoCraques),
    props: {},
  },
  ...REFERENCIAS.flatMap(({ id, duracao, componente }) =>
    [false, true].map((ads) => ({
      id: `${id}-${ads ? "ads" : "organico"}`,
      grupo: "Referências" as const,
      duracao: duracao + (ads ? CTA : 0),
      componente: c(componente),
      props: { ads },
    })),
  ),
  ...REFINOS.map(({ id, duracao, componente }) => ({
    id,
    grupo: "Refinos e novos" as const,
    duracao,
    componente: c(componente),
    props: {},
  })),
];
