const moeda=c=>(Number(c)/100).toLocaleString('pt-BR',{style:'currency',currency:'BRL'});
const estados={awaiting_payment:'Aguardando pagamento',confirmed:'Confirmado',preparing:'Em preparação',shipped:'Enviado',in_transit:'Em trânsito',delivered:'Entregue',cancelled:'Cancelado',refunded:'Reembolsado'};
export function exportar(nome,colunas,registros){
 const celula=v=>{let s=String(v??'');if(/^[\s]*[=+@-]/.test(s))s="'"+s;return '"'+s.replaceAll('"','""')+'"'};
 const csv=[colunas,...registros].map(r=>r.map(celula).join(';')).join('\r\n');
 const url=URL.createObjectURL(new Blob(['\ufeff',csv],{type:'text/csv;charset=utf-8'}));
 const a=document.createElement('a');a.href=url;a.download=nome+'.csv';a.click();setTimeout(()=>URL.revokeObjectURL(url),5000);
}
export function relatorio(box,r,esc){
 const mostrar=(titulo,colunas,linhas)=>{
  const bloco=document.createElement('section');bloco.className='panel';box.append(bloco);
  bloco.innerHTML='<h3>'+titulo+'</h3>'+(linhas.length?'<div class="tabela" tabindex="0"><table><thead><tr>'+colunas.map(c=>'<th>'+esc(c)+'</th>').join('')+'</tr></thead><tbody>'+linhas.map(row=>'<tr>'+row.map(v=>'<td>'+esc(v)+'</td>').join('')+'</tr>').join('')+'</tbody></table></div><button class="secondary">Exportar CSV</button>':'<p>Nenhum registro para o período selecionado.</p>');
  if(linhas.length)bloco.querySelector('button').onclick=()=>exportar(titulo,colunas,linhas);
 };
 const cards=[['Clientes novos',r.clientes],['Unidades vendidas',r.unidades],['Ticket médio pago',r.ticket==null?'—':moeda(r.ticket)],['Recebido no período anterior',moeda(r.anterior)],['SKUs com estoque baixo hoje',r.estoque_baixo]];
 for(const [label,value] of cards)box.querySelector('.metricas').insertAdjacentHTML('beforeend','<article><span>'+label+'</span><strong>'+esc(value)+'</strong></article>');
 if(r.serie.length){
  const max=Math.max(...r.serie.map(x=>Number(x.recebido)));
  box.insertAdjacentHTML('beforeend','<section class="panel"><h3>Recebimentos por período</h3>'+r.serie.map(v=>'<label>'+esc(v.periodo)+' · '+moeda(v.recebido)+'<meter min="0" max="'+max+'" value="'+Number(v.recebido)+'"></meter></label>').join('')+'</section>');
 }
 mostrar('Recebimentos',['Período','Pagamentos','Valor recebido'],r.serie.map(x=>[x.periodo,x.pagamentos,moeda(x.recebido)]));
 mostrar('Pedidos criados por situação',['Situação atual','Pedidos'],r.situacoes.map(x=>[estados[x.status]||x.status,x.quantidade]));
 mostrar('Produtos mais vendidos',['SKU','Produto','Unidades','Valor dos itens'],r.produtos.map(x=>[x.sku,x.produto,x.unidades,moeda(x.valor_centavos)]));
 mostrar('Vendas por categoria',['Categoria','Unidades','Valor dos itens'],r.categorias.map(x=>[x.categoria,x.unidades,moeda(x.valor_centavos)]));
}
export function atalhos(form,filtrar,referencia,agrupamento){
 const date=new Date(referencia+'T12:00:00Z'),iso=d=>d.toISOString().slice(0,10);
 const deslocar=n=>new Date(date.valueOf()+86400000*n);
 const base=new Date(Date.UTC(date.getUTCFullYear(),date.getUTCMonth(),1,12));
 const anterior=new Date(Date.UTC(date.getUTCFullYear(),date.getUTCMonth()-1,1,12));
 const ranges=[['Hoje',date,date],['Ontem',deslocar(-1),deslocar(-1)],['Últimos 7 dias',deslocar(-6),date],['Últimos 30 dias',deslocar(-29),date],['Este mês',base,date],['Mês anterior',anterior,new Date(base.valueOf()-86400000)]];
 const linha=document.createElement('div');linha.className='actions';form.before(linha);
 for(const [label,a,b] of ranges){
  const btn=document.createElement('button');btn.className='secondary';btn.textContent=label;linha.append(btn);
  btn.onclick=()=>filtrar({inicio:iso(a),fim:iso(b),agrupamento:form.agrupamento.value});
 }
 form.agrupamento.value=agrupamento;
}
