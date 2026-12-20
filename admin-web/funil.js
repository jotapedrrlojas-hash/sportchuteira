// Funil de conversão (migração 019). Visitantes e etapas vêm do contador anônimo da loja (únicos por dia);
// pedidos pagos e receita vêm dos pedidos e pagamentos registrados no banco.
import {diagnosticoPagamento} from './funil-pagamento.js';
const brl=c=>(Number(c||0)/100).toLocaleString('pt-BR',{style:'currency',currency:'BRL'});
const pct=(a,b)=>b?(Math.round(a*1000/b)/10).toLocaleString('pt-BR')+'%':'—';
const num=n=>Number(n||0).toLocaleString('pt-BR');
const escape=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[c]);
// Aceita as duas formas de chamada do painel: render(box, ctx) (painel v2) ou (box, request, esc, message).
export async function funil(box,request,esc=escape,message=()=>{},dias=30){
 let ctx=null;
 if(request&&typeof request==='object'&&typeof request.request==='function'){ctx=request;request=ctx.request;esc=escape;message=ctx.aviso||message}
 let d,leads=null;
 try{[d,leads]=await Promise.all([request('/rest/v1/rpc/sc_funil',{dias}),request('/rest/v1/rpc/sc_leads',{acao:'resumo',dados:{dias}}).catch(()=>null)])}
 catch(e){box.innerHTML='<h2>Funil e conversão</h2><p class="panel">Não foi possível abrir o funil. Se a migração 019 ainda não foi aplicada no banco, aplique-a primeiro. ('+esc(e.message)+')</p>';return}
 const v=d.visitantes,ticket=d.pedidos_pagos?Math.round(d.receita_centavos/d.pedidos_pagos):0;
 const cards=[
  ['Taxa de conversão',pct(d.pedidos_pagos,v),'pedidos pagos ÷ visitantes'],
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
 box.innerHTML='<h2>Funil e conversão</h2>'+
  '<p>Contagem própria e anônima (sem cookies). Visitantes são únicos por dia: a mesma pessoa em dois dias conta duas vezes. Pedidos e receita vêm dos pagamentos confirmados.'+
  (d.medindo_desde?' Medindo desde '+esc(new Date(d.medindo_desde+'T12:00:00').toLocaleDateString('pt-BR'))+'.':' Ainda não há visitas registradas.')+'</p>'+
  '<p class="actions">'+[7,30,90].map(n=>'<button data-dias="'+n+'" class="'+(n===dias?'':'secondary')+'" aria-pressed="'+(n===dias)+'">Últimos '+n+' dias</button>').join('')+'</p>'+
  '<div class="metricas">'+cards.map(([t,val,dica])=>'<div class="panel metrica"><small>'+esc(t)+'</small><strong>'+esc(val)+'</strong><span>'+esc(dica)+'</span></div>').join('')+'</div>'+
  (leads?'<p><small>Leads: <a href="#/leads">ver contatos e de onde vieram</a>'+(leads.compraram?' · '+num(leads.compraram)+' já compraram':'')+'.</small></p>':'<p><small>Rode a migração 031 para ver também os leads captados no site.</small></p>')+
  '<div data-diagnostico></div>'+
  '<section class="panel"><h3>Visitas na loja</h3><ol class="funil">'+etapas.map(([t,n],i)=>'<li><span>'+esc(t)+'</span><span class="barra"><i data-w="'+Math.round(n*100/topo)+'"></i></span><b>'+esc(num(n))+'</b><small>'+(i?esc(pct(n,etapas[i-1][1]))+' da etapa anterior':'')+'</small></li>').join('')+'</ol></section>'+
  '<section class="panel"><h3>Por dia</h3><div class="tabela"><table><thead><tr><th>Dia</th><th>Visitantes</th>'+(leads?'<th>Leads</th>':'')+'<th>Carrinho</th><th>Finalização</th><th>Pedidos pagos</th><th>Receita</th></tr></thead><tbody>'+
  d.por_dia.slice().reverse().map(r=>'<tr><td>'+esc(new Date(r.dia+'T12:00:00').toLocaleDateString('pt-BR'))+'</td><td>'+num(r.visitantes)+'</td>'+(leads?'<td>'+num(leadsDia.get(r.dia)||0)+'</td>':'')+'<td>'+num(r.carrinho)+'</td><td>'+num(r.checkout)+'</td><td>'+num(r.pedidos)+'</td><td>'+esc(brl(r.receita_centavos))+'</td></tr>').join('')+'</tbody></table></div></section>'+
  '<section class="panel"><h3>O que mais buscam</h3>'+(d.buscas.length?'<div class="tabela"><table><thead><tr><th>Termo</th><th>Buscas</th><th>Resultados</th></tr></thead><tbody>'+
  d.buscas.map(b=>'<tr><td>'+esc(b.termo)+'</td><td>'+num(b.vezes)+'</td><td>'+(b.sem_resultado?'<span class="pill pill--rejected">Sem resultado</span>':num(b.resultados))+'</td></tr>').join('')+'</tbody></table></div><p><small>Buscas sem resultado mostram produtos que os clientes procuram e a loja não tem (ou nomes que precisam de ajuste no cadastro).</small></p>':'<p>Nenhuma busca registrada no período.</p>')+'</section>'+
  '<section class="panel"><h3>Produtos mais vistos</h3>'+(d.produtos.length?'<div class="tabela"><table><thead><tr><th>Produto</th><th>Visitantes</th><th>Adicionaram</th><th>Taxa</th></tr></thead><tbody>'+
  d.produtos.map(p=>'<tr><td>'+esc(p.slug)+'</td><td>'+num(p.visitantes)+'</td><td>'+num(p.adicionaram)+'</td><td>'+pct(p.adicionaram,p.visitantes)+'</td></tr>').join('')+'</tbody></table></div><p><small>Muitas visitas e poucas adições costumam indicar preço, fotos, numerações esgotadas ou falta de informação no produto.</small></p>':'<p>Nenhum produto visto no período.</p>')+'</section>';
 // Largura via CSSOM (a CSP do painel bloqueia style="" no HTML).
 for(const i of box.querySelectorAll('.barra i'))i.style.width=Number(i.dataset.w)+'%';
 for(const b of box.querySelectorAll('button[data-dias]'))b.onclick=()=>funil(box,ctx||request,esc,message,Number(b.dataset.dias));
 diagnosticoPagamento(box.querySelector('[data-diagnostico]'),{request,role:ctx?.role,inicio:d.inicio});
}
