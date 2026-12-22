// Funil de conversão (migração 019). Visitantes e etapas vêm do contador anônimo da loja (únicos por dia);
// pedidos pagos e receita vêm dos pedidos e pagamentos registrados no banco.
import {diagnosticoPagamento} from './funil-pagamento.js';
const brl=c=>(Number(c||0)/100).toLocaleString('pt-BR',{style:'currency',currency:'BRL'});
const pct=(a,b)=>b?(Math.round(a*1000/b)/10).toLocaleString('pt-BR')+'%':'—';
const num=n=>Number(n||0).toLocaleString('pt-BR');
const escape=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[c]);
function detalheBusca({vezes,com_resultado_count:com,sem_resultado_count:sem,sem_informacao_count:ausentes}){
 if(![com,sem,ausentes].every(Number.isInteger)||com+sem+ausentes!==vezes)
  return '<small>Detalhamento indisponível</small>';
 return '<small class="'+(sem?'sc-rank-gap':'')+'">'+num(sem)+' de '+num(vezes)+' buscas sem resultado</small>'+
  '<small>'+num(com)+' com resultado'+(ausentes?' · '+num(ausentes)+' sem informação':'')+'</small>';
}
// Aceita as duas formas de chamada do painel: render(box, ctx) (painel v2) ou (box, request, esc, message).
export async function funil(box,request,esc=escape,message=()=>{},dias=30){
 let ctx=null;
 if(request&&typeof request==='object'&&typeof request.request==='function'){ctx=request;request=ctx.request;esc=escape;message=ctx.aviso||message}
 let d,leads=null;
 try{[d,leads]=await Promise.all([request('/rest/v1/rpc/sc_funil',{dias}),request('/rest/v1/rpc/sc_leads',{acao:'resumo',dados:{dias}}).catch(()=>null)])}
 catch(e){box.innerHTML='<h2>Funil e conversão</h2><p class="panel">Não foi possível abrir o funil. Se a migração 019 ainda não foi aplicada no banco, aplique-a primeiro. ('+esc(e.message)+')</p>';return}
 const v=d.visitantes,ticket=d.pedidos_pagos?Math.round(d.receita_centavos/d.pedidos_pagos):0;
 const cards=[
  ['Taxa de conversão (estimada)',pct(d.pedidos_pagos,v),'pedidos pagos ÷ visitantes'],
  ['Adição ao carrinho',pct(d.adicionaram,d.viram_produto),'quem adicionou ÷ quem viu produto'],
  ['Iniciaram checkout (estimado)',num(d.checkout),'visitas anônimas, sem ligação com os pedidos'],
  ['Ticket médio',d.pedidos_pagos?brl(ticket):'—','receita ÷ pedidos pagos'],
  ['Receita por visitante',v?brl(Math.round(d.receita_centavos/v)):'—','receita ÷ visitantes'],
  ['Recebido no período',brl(d.receita_centavos),num(d.pedidos_pagos)+' pedido(s), pela data do pagamento · sem Pix avulso'],
 ];
 // Leads (migração 031): quem deixou e-mail/WhatsApp no "Receba ofertas", sem criar conta.
 if(leads)cards.splice(1,0,['Leads captados',num(leads.periodo),pct(leads.periodo,v)+' dos visitantes · '+num(leads.hoje)+' hoje']);
 const leadsDia=new Map((leads?.por_dia||[]).map(r=>[r.dia,r.leads]));
 const etapas=[['Visitantes',v],['Viram um produto',d.viram_produto],['Adicionaram ao carrinho',d.adicionaram],['Iniciaram checkout (estimado)',d.checkout]];
 const topo=Math.max(1,...etapas.map(e=>e[1]));
 const nomes=['Visitas','Visualizações de produto','Carrinho','Checkout'];
 const quedas=etapas.flatMap(([, atual],i)=>{
  const anterior=Number(etapas[i-1]?.[1]);
  return i&&anterior>0&&Number(atual)>=0&&Number(atual)<anterior
    ? [{i, taxa:(anterior-Number(atual))/anterior, queda:pct(anterior-Number(atual),anterior)}] : [];
 }).sort((a,b)=>b.taxa-a.taxa);
 const maiorQueda=quedas[0];
 const visitas='<section class="panel sc-funnel__visits"><div class="sc-funnel__journey-head"><div><span class="sc-funnel__eyebrow">01 / Jornada no site</span><h3>Da visita ao checkout</h3></div><span class="sc-funnel__measure">Contagem por etapa</span></div><ol class="funil">'+etapas.map(([t,n],i)=>'<li'+(i===maiorQueda?.i?' class="sc-step-drop"':'')+'><span class="sc-step-icon" aria-hidden="true">0'+(i+1)+'</span><span class="sc-step-name">'+esc(i===0?'Visitas registradas':t)+'</span><b>'+esc(num(n))+'</b><span class="barra" aria-hidden="true"><i data-w="'+Math.round(n*100/topo)+'"></i></span><small>'+(i?esc(pct(n,etapas[i-1][1]))+' da etapa anterior':'Base do período')+'</small></li>').join('')+'</ol><p class="sc-funnel__muted">As etapas são contadas separadamente. Os percentuais comparam volumes, não acompanham a mesma pessoa.</p></section>';
 const leitura='<aside class="sc-funnel__reading"><section class="sc-funnel__conversion"><span class="sc-funnel__eyebrow">Conversão estimada</span><strong>'+esc(pct(d.pedidos_pagos,v))+'</strong><p>'+esc(num(d.pedidos_pagos))+' pedidos pagos ÷ '+esc(num(v))+' visitas registradas</p></section><section class="sc-funnel__drop"><span class="sc-funnel__eyebrow">Maior queda entre etapas</span>'+
  (maiorQueda?'<strong>'+esc(maiorQueda.queda)+'</strong><p>'+esc(nomes[maiorQueda.i-1])+' → '+esc(nomes[maiorQueda.i])+'</p>':'<p>Sem queda identificável pelas contagens do período.</p>')+'</section></aside>';
 box.innerHTML='<div class="sc-funnel">'+
  '<header class="sc-funnel__head"><div><span class="sc-funnel__eyebrow"><i></i> Análise da loja</span><h2>Funil e conversão</h2>'+
  '<p>Onde o interesse vira compra e em quais etapas o volume cai.</p></div>'+
  '<div class="sc-funnel__period" role="group" aria-label="Período">'+[7,30,90].map(n=>'<button type="button" data-dias="'+n+'" aria-label="Últimos '+n+' dias" aria-pressed="'+(n===dias)+'">'+n+' dias</button>').join('')+'</div></header>'+
  '<div class="sc-funnel__overview">'+visitas+leitura+'</div>'+
  (leads?'<p><small>Leads: <a href="#/leads">ver contatos e de onde vieram</a>'+(leads.compraram?' · '+num(leads.compraram)+' já compraram':'')+'.</small></p>':'<p><small>Rode a migração 031 para ver também os leads captados no site.</small></p>')+
  '<details class="sc-funnel__notes"><summary>Como os números são contados</summary><p>Contagem própria e anônima (sem cookies). Visitantes são únicos por dia: a mesma pessoa em dois dias conta duas vezes. Pedidos e receita vêm dos pagamentos confirmados.'+
  (d.medindo_desde?' Medindo desde '+esc(new Date(d.medindo_desde+'T12:00:00').toLocaleDateString('pt-BR'))+'.':' Ainda não há visitas registradas.')+'</p></details>'+
  '<div data-diagnostico></div>'+
  '<section class="sc-funnel__metrics" aria-label="Indicadores complementares">'+cards.slice(1).filter(([t])=>t!=='Iniciaram checkout (estimado)').map(([t,val,dica])=>'<article class="sc-funnel__metric"><small>'+esc(t)+'</small><strong>'+esc(val)+'</strong><span>'+esc(dica)+'</span></article>').join('')+'</section>'+
  '<section class="panel sc-funnel__daily"><div class="sc-history-head"><div><span class="sc-funnel__eyebrow">03 / Histórico</span><h3>Evolução da jornada</h3><p class="sc-funnel__muted">Compare os dias, uma métrica por vez.</p></div><div class="sc-funnel__period sc-series-toggle" role="group" aria-label="Métrica do gráfico">'+[['visitantes','Visitas'],['carrinho','Carrinho'],['checkout','Checkout'],['pedidos','Pagos']].map(([k,t],i)=>'<button type="button" data-serie="'+k+'" aria-pressed="'+(!i)+'">'+t+'</button>').join('')+'</div></div><div data-grafico class="sc-history-chart" aria-live="polite"></div><details class="sc-history-table"><summary>Ver tabela por dia</summary><div class="tabela" tabindex="0" role="region" aria-label="Detalhamento diário"><table><thead><tr><th>Dia</th><th>Visitantes</th>'+(leads?'<th>Leads</th>':'')+'<th>Carrinho</th><th>Finalização</th><th>Pedidos pagos</th><th>Receita</th></tr></thead><tbody>'+
  d.por_dia.slice().reverse().map(r=>'<tr><td>'+esc(new Date(r.dia+'T12:00:00').toLocaleDateString('pt-BR'))+'</td><td>'+num(r.visitantes)+'</td>'+(leads?'<td>'+num(leadsDia.get(r.dia)||0)+'</td>':'')+'<td>'+num(r.carrinho)+'</td><td>'+num(r.checkout)+'</td><td>'+num(r.pedidos)+'</td><td>'+esc(brl(r.receita_centavos))+'</td></tr>').join('')+ '</tbody></table></div></details></section>'+
  '<div class="sc-funnel__detail"><section class="panel"><span class="sc-funnel__eyebrow">04 / Busca interna</span><h3>O que mais buscam</h3>'+(d.buscas.length?'<ol class="sc-rank">'+
  d.buscas.map((b,i)=>'<li><span class="sc-rank-index">'+String(i+1).padStart(2,'0')+'</span><div><b>'+esc(b.termo)+'</b>'+detalheBusca(b)+'</div><strong>'+num(b.vezes)+'<small>buscas</small></strong></li>').join('')+'</ol>':'<p>Nenhuma busca registrada no período.</p>')+'</section>'+
  '<section class="panel"><span class="sc-funnel__eyebrow">05 / Produtos</span><h3>Produtos mais vistos</h3>'+(d.produtos.length?'<ol class="sc-rank">'+
  d.produtos.map((p,i)=>'<li><span class="sc-rank-index">'+String(i+1).padStart(2,'0')+'</span><div><b>'+esc(String(p.slug??'').replace(/-/g,' '))+'</b><small>'+num(p.visitantes)+' visitas · '+num(p.adicionaram)+' adições</small></div><strong>'+pct(p.adicionaram,p.visitantes)+'<small>ao carrinho</small></strong></li>').join('')+'</ol>':'<p>Nenhum produto visto no período.</p>')+'</section></div></div>';
 const series=box.querySelector('[data-grafico]');
 const metricas={visitantes:'Visitas registradas',carrinho:'Adições ao carrinho',checkout:'Checkouts iniciados (estimado)',pedidos:'Pedidos pagos'};
 const diasOrdenados=d.por_dia.slice().sort((a,b)=>String(a.dia).localeCompare(String(b.dia)));
 const renderSerie=chave=>{
  const valores=diasOrdenados.map(x=>Math.max(0,Number(x[chave])||0));
  if(!valores.length){series.textContent='Nenhum dia com dados nesse período.';return;}
  const max=Math.max(1,...valores);
  const maior=Math.ceil(max/4)*4;
  const pts=valores.map((n,i)=>[(valores.length===1?320:i*640/(valores.length-1)).toFixed(2),(132-n*116/maior).toFixed(2)]);
  const linha=pts.map(p=>p.join(',')).join(' ');
  const data=d=>esc(String(d).slice(8,10)+'/'+String(d).slice(5,7));
  series.innerHTML='<p class="sc-chart-legend"><i></i>'+metricas[chave]+'</p><div class="sc-chart-grid"><div class="sc-chart-axis" aria-hidden="true">'+[1,.75,.5,.25,0].map(t=>'<span>'+num(maior*t)+'</span>').join('')+'</div><svg viewBox="0 0 640 148" preserveAspectRatio="none" role="img" aria-label="'+metricas[chave]+' por dia. Os valores exatos estão na tabela."><defs><linearGradient id="sc-historico-gradient" x1="0%" x2="0%" y1="0%" y2="100%"><stop stop-color="#398aff" stop-opacity=".40"/><stop offset="1" stop-color="#398aff" stop-opacity=".02"/></linearGradient></defs><path d="M0 16H640 M0 45H640 M0 74H640 M0 103H640 M0 132H640" class="sc-chart-lines"/>'+(valores.length>1?'<polygon points="0,132 '+linha+' 640,132" fill="url(#sc-historico-gradient)"/><polyline points="'+linha+'" class="sc-chart-series"/>':'')+pts.filter((_,i)=>i===pts.length-1||pts.length<=14).map(([x,y])=>'<circle cx="'+x+'" cy="'+y+'" r="3" class="sc-chart-dot"/>').join('')+'</svg><div class="sc-chart-dates" aria-hidden="true">'+diasOrdenados.filter((_,i)=>[0,Math.floor(diasOrdenados.length/2),diasOrdenados.length-1].includes(i)).map(r=>'<span>'+data(r.dia)+'</span>').join('')+'</div></div>';
 };
 const controles=box.querySelectorAll('[data-serie]');
 for(const b of controles)b.onclick=()=>{for(const x of controles)x.setAttribute('aria-pressed',String(x===b));renderSerie(b.dataset.serie);};
 renderSerie('visitantes');
 // Largura via CSSOM (a CSP do painel bloqueia style="" no HTML).
 for(const i of box.querySelectorAll('.barra i'))i.style.width=Number(i.dataset.w)+'%';
 for(const b of box.querySelectorAll('button[data-dias]'))b.onclick=()=>funil(box,ctx||request,esc,message,Number(b.dataset.dias));
 diagnosticoPagamento(box.querySelector('[data-diagnostico]'),{request,role:ctx?.role,inicio:d.inicio});
}
