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
const quando=v=>v?new Date(v).toLocaleString('pt-BR',{timeZone:'America/Sao_Paulo',dateStyle:'short',timeStyle:'short'}):'—';
const espera=v=>{if(!v)return '';const h=Math.floor((Date.now()-new Date(v))/3600000);return h<1?'pago há menos de 1 h':h<48?'mais antigo pago há '+h+' h':'mais antigo pago há '+Math.floor(h/24)+' dias'};
/** Bloco "Precisa de atenção": números do banco agora (não do período), com atalho para a tela certa. */
export function pendencias(box,p,esc,access){
 const pode=v=>access.includes(v);
 const itens=[
  ['Pagos para preparar',p.a_preparar,espera(p.a_preparar_desde),pode('pedidos')&&{ir:'pedidos',estado:'confirmed'},p.a_preparar>0],
  ['Em preparação (registrar envio)',p.em_preparacao,'',pode('pedidos')&&{ir:'pedidos',estado:'preparing'},p.em_preparacao>0],
  ['Em transporte',p.em_transporte,'',pode('pedidos')&&{ir:'pedidos',estado:'shipped'},false],
  ['Pix aguardando pagamento',p.aguardando_pix,'cobranças ainda válidas',pode('pedidos')&&{ir:'pedidos',estado:'awaiting_payment'},false],
  ['Pagamentos para conferir',p.pagamentos_revisar,'últimos 30 dias',pode('financeiro')&&{ir:'financeiro'},p.pagamentos_revisar>0],
  ['Chamados em aberto',p.chamados_abertos,'',pode('chamados')&&{ir:'chamados'},p.chamados_abertos>0],
  ['SKUs esgotados',p.skus_esgotados,'publicados, sem estoque',pode('estoque')&&{ir:'estoque'},p.skus_esgotados>0],
 ];
 const sec=document.createElement('section');sec.className='pendencias';
 sec.innerHTML='<h3>Precisa de atenção agora</h3><div class="cards-pendencias">'+itens.map(([t,n,nota,link,alerta])=>
  '<article'+(alerta?' class="alerta"':'')+'><span>'+esc(t)+'</span><strong>'+esc(n)+'</strong>'+(nota?'<small>'+esc(nota)+'</small>':'')+
  (link?'<button class="secondary" data-ir="'+esc(link.ir)+'"'+(link.estado?' data-estado="'+esc(link.estado)+'"':'')+'>Abrir</button>':'')+'</article>').join('')+'</div>'+
  '<p>Pix nos últimos 7 dias: '+esc(p.pix_7d.gerados)+' gerado(s), '+esc(p.pix_7d.pagos)+' pago(s)'+(p.pix_7d.gerados?' ('+Math.round(100*p.pix_7d.pagos/p.pix_7d.gerados)+'%)':'')+'.</p>'+
  '<div class="panel"><h3>Últimos pagamentos confirmados</h3>'+(p.ultimos_pagos.length?'<div class="tabela" tabindex="0"><table><thead><tr><th>Pedido</th><th>Valor</th><th>Cupom</th><th>Situação</th><th>Gateway</th><th>Pago em</th></tr></thead><tbody>'+
  p.ultimos_pagos.map(r=>'<tr><td>'+esc(r.numero)+'</td><td>'+moeda(r.centavos)+'</td><td>'+(r.desconto?'− '+moeda(r.desconto):'—')+'</td><td>'+esc(estados[r.status]||r.status)+'</td><td>'+esc(r.gateway==='omegapay'?'OmegaPay':r.gateway==='paradise'?'Paradise':r.gateway)+'</td><td>'+esc(quando(r.pago))+'</td></tr>').join('')+'</tbody></table></div>':'<p>Nenhum pagamento confirmado ainda.</p>')+'</div>';
 box.querySelector('h2').after(sec);
}
