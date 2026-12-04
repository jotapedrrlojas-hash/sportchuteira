const palette = new Set('amarelo azul bege branco caramelo celeste ciano cinza cobre coral creme dourado gelo grafite laranja lilás lima magenta marinho marrom menta multicolorido palha pervinca petróleo prata pêssego rosa rosé roxo salmão turquesa verde vermelho vinho'.split(' '));
const aliases = {branca:'branco',brancos:'branco',brancas:'branco',preta:'preto',pretas:'preto',pretos:'preto',vermelha:'vermelho',amarela:'amarelo',amarelos:'amarelo',dourada:'dourado',douradas:'dourado',dourados:'dourado',prateado:'prata',prateada:'prata',roxa:'roxo',azuis:'azul',acinzentado:'cinza',multicolorida:'multicolorido'};
palette.add('preto');
export function colorsOf(description){
  const words=String(description??'').toLowerCase().match(/[a-zà-ú]+/g)??[];
  return [...new Set(words.map(w=>aliases[w]??w).filter(w=>palette.has(w)))];
}
