import {loja} from './conexao.js'
export function ferramentas(box){
 box.innerHTML='<h2>Ferramentas</h2><form class="panel" id="utm"><h3>Link de campanha</h3><label>Página da loja<input type="url" name="destino" required></label><label>Origem<input name="origem" required maxlength="100"></label><label>Mídia<input name="meio" required maxlength="100"></label><label>Campanha<input name="campanha" required maxlength="120"></label><button>Gerar link</button><output></output></form><form class="panel" id="margem"><h3>Estimativa de margem por unidade</h3><label>Preço de venda (R$)<input name="preco" type="number" min="0.01" step="0.01" required></label><label>Custo do produto (R$)<input name="custo" type="number" min="0" step="0.01" required></label><label>Outras despesas por unidade (R$)<input name="despesas" type="number" min="0" step="0.01" required></label><button>Calcular estimativa</button><output></output></form>';
 const utm=box.querySelector('#utm');utm.destino.value=loja+'/';
 utm.onsubmit=e=>{
  e.preventDefault();
  const url=new URL(utm.destino.value),out=utm.querySelector('output');
  if(url.origin!==loja||url.username||url.password){out.textContent='Use uma página desta loja.';return}
  for(const [k,v] of [['utm_source',utm.origem.value],['utm_medium',utm.meio.value],['utm_campaign',utm.campanha.value]])url.searchParams.set(k,v.trim());
  const link=document.createElement('a');link.href=url.href;link.textContent=url.href;out.replaceChildren(link);
 };
 const f=box.querySelector('#margem');
 f.onsubmit=e=>{e.preventDefault();const preco=f.preco.valueAsNumber;
  const resultado=preco-f.custo.valueAsNumber-f.despesas.valueAsNumber;
  f.querySelector('output').textContent='Resultado estimado por unidade '+resultado.toLocaleString('pt-BR',{style:'currency',currency:'BRL'})+' · Margem '+(resultado/preco).toLocaleString('pt-BR',{style:'percent',maximumFractionDigits:2});
 };
}
export function navegacao(nav,telas){
 nav.replaceChildren();
 const busca=document.createElement('input');busca.type='search';busca.placeholder='Buscar no menu';busca.setAttribute('aria-label','Buscar no menu administrativo');nav.append(busca);
 const grupos=[['Visão geral',['resumo']],['Vendas',['pedidos','historico','financeiro']],['Produtos e estoque',['produtos','catalogo','estoque','movimentos','importacao','arquivos']],['Clientes e pós-venda',['clientes','entregas','chamados']],['Loja e vitrine',['home','avaliacoes','vitrine']],['Marketing',['promocoes','cupons','campanhas','ferramentas']],['Administração',['usuarios','integracoes','saude','auditoria']]];
 const lista=new Map(telas);
 for(const [nome,itens] of grupos){
  const permitidos=itens.filter(k=>lista.has(k));if(!permitidos.length)continue;
  const grupo=document.createElement('details');grupo.open=true;
  const titulo=document.createElement('summary');titulo.textContent=nome;grupo.append(titulo);
  for(const k of permitidos){const b=document.createElement('button');b.dataset.view=k;b.textContent=lista.get(k);grupo.append(b)}
  nav.append(grupo);
 }
 busca.oninput=()=>{const termo=busca.value.trim().toLocaleLowerCase('pt-BR');
  for(const g of nav.querySelectorAll('details')){
   let total=0;for(const b of g.querySelectorAll('button')){b.hidden=!b.textContent.toLocaleLowerCase('pt-BR').includes(termo);if(!b.hidden)total++}
   g.hidden=!total;if(termo&&total)g.open=true;
  }
 };
}
