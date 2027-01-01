import { Entrada } from "./Base";
import { COR, FONTE, formatarPreco, partesPreco } from "../tema";
import type { Oferta } from "../tipos";

export const PlacaPreco: React.FC<{
  oferta: Oferta;
  atraso?: number;
  compacta?: boolean;
}> = ({ oferta, atraso = 0, compacta }) => {
  const { reais, centavos } = partesPreco(oferta.centavos);
  const t = compacta ? 0.72 : 1;
  return (
    <Entrada atraso={atraso}>
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          gap: 34 * t,
          padding: `${14 * t}px ${40 * t}px`,
          borderRadius: 30 * t,
          background: "rgba(4,10,30,0.92)",
          boxShadow: `0 0 0 4px ${COR.azul}, 0 0 50px rgba(20,115,255,0.55)`,
          fontFamily: FONTE,
          fontWeight: 800,
          whiteSpace: "nowrap",
        }}
      >
        <div
          style={{
            color: COR.branco,
            fontSize: 84 * t,
            lineHeight: 0.9,
            textTransform: "uppercase",
          }}
        >
          {oferta.pares === 1 ? "1 par" : `${oferta.pares} pares`}
        </div>
        <div
          style={{
            display: "flex",
            alignItems: "flex-start",
            color: COR.preco,
            lineHeight: 1,
          }}
        >
          <span
            style={{ fontSize: 76 * t, marginTop: 20 * t, marginRight: 12 * t }}
          >
            R$
          </span>
          <span style={{ fontSize: 190 * t }}>{reais}</span>
          <span style={{ fontSize: 96 * t, marginTop: 16 * t }}>
            ,{centavos}
          </span>
        </div>
      </div>
    </Entrada>
  );
};

/** Calculada a partir dos preços; some se a dupla não compensar. */
export const economiaDaDupla = (ofertas: Oferta[]) => {
  const um = ofertas.find((o) => o.pares === 1);
  const dois = ofertas.find((o) => o.pares === 2);
  const diferenca = um && dois ? um.centavos * 2 - dois.centavos : 0;
  return diferenca > 0
    ? `Economize ${formatarPreco(diferenca)} na dupla`
    : null;
};

export const SeloFrete: React.FC<{ atraso?: number }> = ({ atraso = 0 }) => (
  <Entrada atraso={atraso}>
    <div
      style={{
        padding: "12px 44px 16px",
        borderRadius: 60,
        background: COR.azul,
        color: COR.branco,
        fontFamily: FONTE,
        fontWeight: 800,
        fontSize: 72,
        lineHeight: 1,
        textTransform: "uppercase",
      }}
    >
      Frete grátis
    </div>
  </Entrada>
);
