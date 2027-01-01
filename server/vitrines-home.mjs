/**
 * Fileiras de produtos da página inicial com variedade (painel → Página inicial → Vitrines inteligentes).
 * Um card por família (modelo + versão + solado), sem repetir família entre fileiras e alternando linhas e marcas.
 * As regras ficam em admin-web/vitrines-inteligentes.mjs; aqui só se busca uma lista maior e se monta cada fileira.
 */
import { parseCatalogQuery } from './catalog-data.mjs';
import { categoryGuide } from './store-markup.mjs';
import { montarFileira } from '../admin-web/vitrines-inteligentes.mjs';

const POOL = 48;
const lista = (query, limit = POOL) => ({ ...parseCatalogQuery(query), limit });
/** Alterna as listas: 1º de cada, 2º de cada… */
const alternar = (listas) => Array.from({ length: Math.max(0, ...listas.map((l) => l.length)) }, (_, i) => listas.map((l) => l[i])).flat().filter(Boolean);

/**
 * settings: configuração da home. featured: cards de settings.featured (lista manual, mostrada como foi escolhida).
 * depts: departamentos fora chuteiras que têm produto. Retorna os produtos de cada fileira (só das seções ativas).
 */
export async function fileirasDaHome({ settings, repo, merch, featured = [], depts = [] }) {
  const { fixos } = settings.vitrines;
  const ativas = settings.sections.filter((s) => s.active).map((s) => s.id);
  const on = (id) => ativas.includes(id);
  const nada = { products: [] };
  const idsFixos = Object.values(fixos).flat();
  const [recentes, vendidos, ofertas, premiumSlugs, porCategoria, listasDepto, cardsFixos] = await Promise.all([
    on('novidades') ? repo.list(lista({ ordem: 'recentes' })) : nada,
    on('mais-vendidos') ? repo.list(lista({ ordem: 'mais-vendidos', disponivel: '1' })) : nada,
    on('ofertas') ? repo.list(lista({ promocao: '1', disponivel: '1', ordem: 'recentes' })) : nada,
    on('premium') ? merch.collectionSlugs('premium', 60) : [],
    on('destaques') && !featured.length ? Promise.all(categoryGuide.map(([slug]) => repo.list(lista({ categoria: slug, disponivel: '1', ordem: 'mais-vendidos' }, 24)))) : [],
    on('bolas-acessorios') ? Promise.all(depts.map((d) => repo.list(lista({ departamento: d.key, disponivel: '1', ordem: 'recentes' }, 24)))) : [],
    idsFixos.length ? repo.cards(idsFixos, 60) : [],
  ]);
  const premium = premiumSlugs.length ? await repo.cards(premiumSlugs, 60) : [];
  // Fixado só entra se a fileira continuar verdadeira: com estoque, em oferta, com venda real, na coleção Premium.
  const fixado = (id, vale = () => true) => (fixos[id] ?? []).map((s) => cardsFixos.find((p) => p.slug === s)).filter((p) => p && p.available !== false && vale(p));
  const vendeu = (p) => Number(p.sold) > 0;
  const usadas = new Set();
  const montar = {
    destaques: () => montarFileira(alternar(porCategoria.map((d) => d.products)), { usadas, fixos: featured }),
    premium: () => montarFileira(premium, { usadas, fixos: fixado('premium', (p) => premiumSlugs.includes(p.slug)) }),
    ofertas: () => montarFileira(ofertas.products, { usadas, fixos: fixado('ofertas', (p) => p.has_sale) }),
    'mais-vendidos': () => montarFileira(vendidos.products.filter(vendeu), { usadas, fixos: fixado('mais-vendidos', vendeu) }),
    novidades: () => montarFileira(recentes.products, { usadas, fixos: fixado('novidades') }),
    'bolas-acessorios': () => montarFileira(alternar(listasDepto.map((d) => d.products)), { usadas, porMarca: Infinity, porLinha: Infinity }),
  };
  const fileiras = {};
  for (const id of ativas) if (montar[id]) fileiras[id] = montar[id]();
  return { fileiras, gearDepts: depts.filter((_, i) => listasDepto[i]?.products?.length) };
}
