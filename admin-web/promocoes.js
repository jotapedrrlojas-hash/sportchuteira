// Campanhas e promoções: desconto percentual por período, em uma categoria ou em produtos escolhidos.
// O banco aplica o preço promocional no início e devolve o preço anterior no fim (sports.sync_promotions).
import {loja} from './conexao.js';
const brl=c=>(c/100).toLocaleString('pt-BR',{style:'currency',currency:'BRL'});
const data=v=>v?new Date(v).toLocaleString('pt-BR',{dateStyle:'short',timeStyle:'short'}):'';
const categorias=[['','Escolher produtos'],['campo','Chuteiras Campo'],['society','Chuteiras Society'],['futsal','Chuteiras Futsal'],['trava-mista','Chuteiras Trava Mista']];
export async function promocoes(box,request,esc,message,recarregar){
 const call=(acao,dados={})=>request('/rest/v1/rpc/sc_promocao',{acao,dados});
 let lista;
 try{lista=await call('listar')}catch(e){box.innerHTML='<h2>Campanhas e promoções</h2><p class="panel">Não foi possível abrir as campanhas. Se a migração 017 ainda não foi aplicada no banco, aplique-a primeiro. ('+esc(e.message)+')</p>';return}
 box.innerHTML='<h2>Campanhas e promoções</h2><p>O desconto vale do início ao fim do período: a loja mostra o preço promocional, o percentual real e, se você quiser, o tempo restante (só com data de término real). '+
  'Produtos que já têm preço promocional menor não são alterados. Ao terminar ou desativar, o preço anterior volta sozinho.</p>'+
  '<details class="panel"'+(lista.length?'':' open')+'><summary>Criar campanha</summary><form id="novaPromo">'+
  '<label>Nome da campanha (aparece na página do produto)<input name="nome" required minlength="3" maxlength="80"></label>'+
  '<label>Desconto (%)<input name="percentual" type="number" min="1" max="90" required></label>'+
  '<label>Começa em<input name="inicio" type="datetime-local" required></label><label>Termina em<input name="fim" type="datetime-local" required></label>'+
  '<label>Categoria<select name="categoria">'+categorias.map(([v,n])=>'<option value="'+v+'">'+n+'</option>').join('')+'</select></label>'+
  '<label>Produtos (identificadores, um por linha; use quando não escolher categoria)<textarea name="produtos" rows="4" placeholder="ex.: chuteira-campo-modelo-x"></textarea></label>'+
  '<label class="check"><input type="checkbox" name="contagem" checked> Mostrar contagem regressiva até o fim</label><button>Criar campanha</button></form></details>'+
  (lista.length?'<div class="tabela"><table><thead><tr><th>Campanha</th><th>Período</th><th>Alvo</th><th>Situação</th><th>Resultados</th><th></th></tr></thead><tbody>'+lista.map((p,i)=>
   '<tr><td><strong>'+esc(p.nome)+'</strong><br>'+esc(p.percentual)+'% de desconto</td><td>'+esc(data(p.inicio))+'<br>até '+esc(data(p.fim))+'</td>'+
   '<td>'+(p.categoria?esc(categorias.find(c=>c[0]===p.categoria)?.[1]||p.categoria):esc((p.produtos||[]).length)+' produto(s)')+'<br><small>'+esc(p.variantes_com_preco)+' variação(ões) com preço aplicado</small></td>'+
   '<td><span class="pill pill--'+(p.situacao==='Em andamento'?'approved':p.situacao==='Agendada'?'pending':'hidden')+'">'+esc(p.situacao)+'</span></td>'+
   '<td>'+esc(p.resultados?.pedidos??0)+' pedido(s) pago(s)<br>'+esc(p.resultados?.unidades??0)+' unidade(s) · '+esc(brl(p.resultados?.receita_centavos??0))+'</td>'+
   '<td><button data-i="'+i+'" class="'+(p.ativa?'secondary':'')+'">'+(p.ativa?'Desativar':'Ativar')+'</button></td></tr>').join('')+'</tbody></table></div>'
   :'<p>Nenhuma campanha criada.</p>')+
  '<p><small>Resultados: pedidos pagos dentro do período que incluem produtos da campanha. Ver a loja: <a href="'+esc(loja)+'/catalogo?promocao=1" target="_blank" rel="noopener">produtos em oferta</a>.</small></p>';
 const f=box.querySelector('#novaPromo');
 f.onsubmit=async e=>{e.preventDefault();const b=f.querySelector('button');b.disabled=true;
  try{const d=Object.fromEntries(new FormData(f));
   await call('criar',{nome:d.nome,percentual:d.percentual,inicio:new Date(d.inicio).toISOString(),fim:new Date(d.fim).toISOString(),categoria:d.categoria,
    produtos:d.categoria?[]:String(d.produtos||'').split(/[\s,;]+/).map(s=>s.trim()).filter(Boolean),contagem:f.contagem.checked});
   await recarregar();message('Campanha '+d.nome+' criada.')}catch(err){message(err.message)}finally{b.disabled=false}};
 for(const b of box.querySelectorAll('button[data-i]'))b.onclick=async()=>{const p=lista[Number(b.dataset.i)];b.disabled=true;
  try{await call(p.ativa?'desativar':'ativar',{id:p.id});await recarregar();message('Campanha '+p.nome+(p.ativa?' desativada.':' ativada.'))}catch(err){message(err.message);b.disabled=false}};
}
