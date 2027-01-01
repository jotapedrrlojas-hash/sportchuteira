import { FONTE } from "../tema";
import { Entrada } from "./Base";

/** Transcrição da locução original, acima da área de botões do TikTok e do Reels. */
export const Legenda: React.FC<{ texto: string }> = ({ texto }) => (
  <div
    style={{
      position: "absolute",
      left: 80,
      right: 80,
      top: 1462,
      display: "flex",
      justifyContent: "center",
    }}
  >
    <Entrada>
      <div
        style={{
          padding: "8px 30px 12px",
          borderRadius: 20,
          background: "rgba(4,10,30,0.82)",
          color: "#fff",
          fontFamily: FONTE,
          fontWeight: 700,
          fontSize: 64,
          lineHeight: 1.05,
          whiteSpace: "nowrap",
        }}
      >
        {texto}
      </div>
    </Entrada>
  </div>
);
