import { Montagem, Take } from "./Pecas";

type Props = { ads: boolean };

/** Cadarço → lateral → calcanhar → solado → par. */
const MacroPremium: React.FC<Props> = ({ ads }) => (
  <Montagem id="06-macro-premium" duracao={370} ads={ads}>
    <Take arquivo="soccer" from={0} duracao={54} inicio={59} />
    <Take arquivo="soccer" from={54} duracao={47} inicio={115} />
    <Take arquivo="soccer" from={101} duracao={44} inicio={164} />
    <Take arquivo="soccer" from={145} duracao={68} inicio={210} />
    <Take arquivo="soccer" from={213} duracao={53} inicio={5} />
    <Take arquivo="soccer" from={266} duracao={62} inicio={281} />
    <Take arquivo="soccer" from={328} duracao={42} inicio={346} />
  </Montagem>
);

/** Um único modelo girando na mão, sem corte e em loop. */
const LoopNaMao: React.FC<Props> = ({ ads }) => (
  <Montagem id="07-loop-na-mao" duracao={276} ads={ads}>
    <Take
      arquivo="loop-mao"
      from={0}
      duracao={276}
      inicio={0}
      x={50}
      y={210}
      largura={600}
    />
  </Montagem>
);

/** Apresentação do par → macros rápidos → par. */
const Revelacao: React.FC<Props> = ({ ads }) => (
  <Montagem id="08-revelacao" duracao={386} ads={ads}>
    <Take
      arquivo="puma"
      from={0}
      duracao={40}
      inicio={116}
      x={110}
      y={300}
      largura={550}
    />
    <Take arquivo="sdm" from={40} duracao={57} inicio={453} largura={544} />
    <Take
      arquivo="sdm"
      from={97}
      duracao={39}
      inicio={412}
      x={90}
      largura={544}
    />
    <Take
      arquivo="sdm"
      from={136}
      duracao={40}
      inicio={281}
      x={90}
      largura={544}
    />
    <Take arquivo="puma" from={176} duracao={35} inicio={199} />
    <Take arquivo="puma" from={211} duracao={38} inicio={235} />
    <Take arquivo="puma" from={249} duracao={35} inicio={274} />
    <Take arquivo="puma" from={284} duracao={33} inicio={310} />
    <Take arquivo="puma" from={317} duracao={32} inicio={345} />
    <Take arquivo="puma" from={349} duracao={37} inicio={377} />
  </Montagem>
);

/** Caixa → par → detalhes → solado. */
const Unboxing: React.FC<Props> = ({ ads }) => (
  <Montagem id="09-unboxing" duracao={450} ads={ads}>
    <Take
      arquivo="sdm"
      from={0}
      duracao={33}
      inicio={26}
      x={120}
      largura={544}
    />
    <Take
      arquivo="sdm"
      from={33}
      duracao={63}
      inicio={59}
      x={120}
      largura={544}
    />
    <Take
      arquivo="sdm"
      from={96}
      duracao={38}
      inicio={124}
      x={120}
      largura={544}
    />
    <Take
      arquivo="sdm"
      from={134}
      duracao={32}
      inicio={164}
      x={60}
      largura={544}
    />
    <Take
      arquivo="sdm"
      from={166}
      duracao={60}
      inicio={200}
      x={90}
      largura={544}
    />
    <Take
      arquivo="sdm"
      from={226}
      duracao={50}
      inicio={330}
      x={150}
      largura={544}
    />
    <Take arquivo="sdm" from={276} duracao={58} inicio={560} largura={544} />
    <Take arquivo="sdm" from={334} duracao={42} inicio={700} largura={544} />
    <Take
      arquivo="sdm"
      from={376}
      duracao={74}
      inicio={1073}
      x={60}
      largura={544}
    />
  </Montagem>
);

/** Par na mão diante da prateleira, em loop. */
const Vitrine: React.FC<Props> = ({ ads }) => (
  <Montagem id="10-vitrine" duracao={192} ads={ads}>
    <Take
      arquivo="loop-vitrine"
      from={0}
      duracao={192}
      inicio={0}
      x={50}
      y={160}
      largura={630}
    />
  </Montagem>
);

/** Visão superior → lateral → solado → calcanhar. */
const ReviewRapido: React.FC<Props> = ({ ads }) => (
  <Montagem id="11-review-rapido" duracao={360} ads={ads}>
    <Take arquivo="linye" from={0} duracao={75} inicio={10} />
    <Take arquivo="linye" from={75} duracao={100} inicio={300} />
    <Take arquivo="linye" from={175} duracao={100} inicio={482} />
    <Take arquivo="linye" from={275} duracao={85} inicio={688} />
  </Montagem>
);

export const REFERENCIAS = [
  { id: "06-macro-premium", duracao: 370, componente: MacroPremium },
  { id: "07-loop-na-mao", duracao: 276, componente: LoopNaMao },
  { id: "08-revelacao", duracao: 386, componente: Revelacao },
  { id: "09-unboxing", duracao: 450, componente: Unboxing },
  { id: "10-vitrine", duracao: 192, componente: Vitrine },
  { id: "11-review-rapido", duracao: 360, componente: ReviewRapido },
];
