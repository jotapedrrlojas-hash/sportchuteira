import { loadFont } from "@remotion/google-fonts/BarlowCondensed";

export const { fontFamily: FONTE } = loadFont("italic", {
  weights: ["700", "800"],
  subsets: ["latin"],
});
export const COR = {
  azul: "#1473ff",
  luz: "#4db4ff",
  noite: "#050a1c",
  branco: "#ffffff",
  preco: "#ffd21f",
};

const inteiro = (c: number) => Math.floor(c / 100).toLocaleString("pt-BR");
export const partesPreco = (c: number) => ({
  reais: inteiro(c),
  centavos: String(c % 100).padStart(2, "0"),
});
export const formatarPreco = (c: number) =>
  `R$ ${partesPreco(c).reais},${partesPreco(c).centavos}`;
