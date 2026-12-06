// Avaliações de produtos: painel, filtros, moderação, cadastro manual (com autorização registrada) e fotos.
// Só avaliações aprovadas aparecem na loja. Nada aqui inventa avaliações: o cadastro manual exige registrar
// de onde veio o depoimento e a autorização do cliente para publicar.
const situacoes={pending:'Pendente',approved:'Aprovada',rejected:'Rejeitada',hidden:'Oculta'};
const origens={admin:'Cadastro no painel',site:'Enviada pelo site',importacao:'Importação'};
const estrelas=n=>'★★★★★'.slice(0,n)+'☆☆☆☆☆'.slice(0,5-n);
const dia=v=>v?new Date(v+(String(v).length===10?'T12:00:00':'')).toLocaleDateString('pt-BR'):'';
let filtro={},pagina=0;
export async function avaliacoes(box,request,esc,message,recarregar,enviarFoto){
 const call=(acao,dados={})=>request('/rest/v1/rpc/sc_avaliacao',{acao,dados});
 let resumo,lista;
 try{[resumo,lista]=await Promise.all([call('painel'),call('listar',{...filtro,pagina})])}
 catch(e){box.innerHTML='<h2>Avaliações de produtos</h2><p class="panel">Não foi possível abrir as avaliações. Se a migração 017 ainda não foi aplicada no banco, aplique-a primeiro. ('+esc(e.message)+')</p>';return}
 const media=resumo.media==null?'—':Number(resumo.media).toLocaleString('pt-BR',{minimumFractionDigits:1,maximumFractionDigits:1});
 const campos=(r={})=>'<label>Produto (identificador)<input name="produto" list="sc-produtos" required maxlength="100" value="'+esc(r.produto||'')+'" autocomplete="off"></label>'+
  '<label>Nome público (ex.: "Carlos M.")<input name="nome" required minlength="2" maxlength="60" value="'+esc(r.nome||'')+'"></label>'+
  '<label>Nota<select name="nota" required>'+[5,4,3,2,1].map(n=>'<option value="'+n+'"'+(Number(r.nota)===n?' selected':'')+'>'+estrelas(n)+' ('+n+')</option>').join('')+'</select></label>'+
  '<label>Título (opcional)<input name="titulo" maxlength="80" value="'+esc(r.titulo||'')+'"></label>'+
  '<label>Comentário<textarea name="comentario" required minlength="10" maxlength="2000">'+esc(r.comentario||'')+'</textarea></label>'+
  '<label>Data da avaliação<input name="data" type="date" value="'+esc(r.data||new Date().toISOString().slice(0,10))+'"></label>'+
  '<label class="check"><input type="checkbox" name="verificada"'+(r.verificada?' checked':'')+'> Compra verificada (o cliente comprou este produto na loja)</label>'+
  '<label>Fotos (até 4; JPG, PNG ou WebP até 5 MB)<input type="file" accept="image/jpeg,image/png,image/webp" multiple data-fotos></label>'+
  '<input type="hidden" name="fotos" value="'+esc(JSON.stringify(r.fotos||[]))+'"><p class="fotos-lista">'+(r.fotos||[]).map(f=>esc(f)).join('<br>')+'</p>';
 box.innerHTML='<h2>Avaliações de produtos</h2><p>Somente avaliações <strong>aprovadas</strong> aparecem na loja. As enviadas pelo site chegam como pendentes.</p>'+
  '<div class="metricas"><article><small>Total</small><strong>'+esc(resumo.total)+'</strong></article><article class="'+(resumo.pendentes>0?'alerta':'')+'"><small>Pendentes</small><strong>'+esc(resumo.pendentes)+'</strong></article>'+
  '<article><small>Aprovadas</small><strong>'+esc(resumo.aprovadas)+'</strong></article><article><small>Nota média</small><strong>'+esc(media)+'</strong></article>'+
  '<article><small>Produtos sem avaliação</small><strong>'+esc(resumo.produtos_sem_avaliacao)+'</strong></article></div>'+
  (resumo.mais_avaliados?.length?'<div class="panel"><h3>Mais avaliados</h3><ol>'+resumo.mais_avaliados.map(p=>'<li>'+esc(p.nome)+' · '+esc(p.avaliacoes)+' avaliação(ões) · média '+esc(p.media)+'</li>').join('')+'</ol></div>':'')+
  '<form class="periodo panel" id="filtroAval"><label>Produto<input name="produto" maxlength="100" value="'+esc(filtro.produto||'')+'"></label>'+
  '<label>Situação<select name="status"><option value="">Todas</option>'+Object.entries(situacoes).map(([k,v])=>'<option value="'+k+'"'+(filtro.status===k?' selected':'')+'>'+v+'</option>').join('')+'</select></label>'+
  '<label>Nota<select name="nota"><option value="">Todas</option>'+[5,4,3,2,1].map(n=>'<option'+(String(filtro.nota)===String(n)?' selected':'')+'>'+n+'</option>').join('')+'</select></label><button>Filtrar</button></form>'+
  '<details class="panel"><summary>Cadastrar avaliação manualmente</summary><form id="novaAval">'+campos()+
  '<label>Origem e autorização (obrigatório: ex.: "WhatsApp em 02/12, cliente autorizou publicar")<input name="autorizacao" required minlength="5" maxlength="300"></label>'+
  '<label>Situação inicial<select name="status"><option value="pending">Pendente</option><option value="approved">Aprovada</option></select></label><button>Salvar avaliação</button></form></details>'+
  '<datalist id="sc-produtos"></datalist>'+
  (lista.length?lista.map((r,i)=>'<section class="panel review-admin" data-i="'+i+'"><div class="review-top"><strong>'+esc(r.produto_nome)+'</strong><span class="pill pill--'+esc(r.status)+'">'+esc(situacoes[r.status]||r.status)+'</span></div>'+
   '<p><span class="stars-txt" aria-label="'+esc(r.nota)+' de 5">'+estrelas(r.nota)+'</span> '+(r.titulo?'<b>'+esc(r.titulo)+'</b>':'')+'</p><p>'+esc(r.comentario)+'</p>'+
   '<p class="meta">'+esc(r.nome)+' · '+esc(dia(r.data))+(r.verificada?' · <b>Compra verificada</b>':'')+' · '+esc(origens[r.origem]||r.origem)+(r.autorizacao?' · Autorização: '+esc(r.autorizacao):'')+(r.fotos?.length?' · '+r.fotos.length+' foto(s)':'')+(r.moderado_em?' · Moderada em '+esc(new Date(r.moderado_em).toLocaleString('pt-BR')):'')+'</p>'+
   '<div class="actions">'+(r.status!=='approved'?'<button data-mod="approved">Aprovar</button>':'')+(r.status!=='rejected'?'<button class="secondary" data-mod="rejected">Rejeitar</button>':'')+(r.status==='approved'?'<button class="secondary" data-mod="hidden">Ocultar da loja</button>':'')+'<button class="secondary danger" data-remover>Remover</button></div>'+
   '<details><summary>Editar</summary><form data-editar>'+campos(r)+'<button>Salvar alterações</button></form></details></section>').join(''):'<p>Nenhuma avaliação com estes filtros.</p>')+
  '<div class="actions"><button data-pag="-1"'+(pagina===0?' disabled':'')+'>Anterior</button><button data-pag="1"'+(lista.length<25?' disabled':'')+'>Próxima</button></div>';

 const dl=box.querySelector('#sc-produtos');let ultimo='';
 box.addEventListener('input',async e=>{const t=e.target;if(t.name!=='produto'||!t.list)return;const q=t.value.trim();if(q.length<2||q===ultimo)return;ultimo=q;
  try{const ps=await call('produtos',{busca:q});dl.innerHTML=ps.map(p=>'<option value="'+esc(p.slug)+'">'+esc(p.nome)+'</option>').join('')}catch{}});
 const ler=f=>{const d=Object.fromEntries(new FormData(f));d.verificada=!!f.verificada?.checked;d.fotos=JSON.parse(d.fotos||'[]');return d};
 for(const input of box.querySelectorAll('input[data-fotos]'))input.onchange=async()=>{const f=input.form,hid=f.querySelector('input[name="fotos"]');
  const atuais=JSON.parse(hid.value||'[]');const arquivos=[...input.files].slice(0,4-atuais.length);
  if(!arquivos.length){message('Limite de 4 fotos por avaliação.');return}
  try{for(const a of arquivos)atuais.push(await enviarFoto('avaliacoes',a));hid.value=JSON.stringify(atuais);f.querySelector('.fotos-lista').innerHTML=atuais.map(esc).join('<br>');message(arquivos.length+' foto(s) enviada(s).')}
  catch(err){message(err.message)}finally{input.value=''}};
 const enviar=(form,acao,extra={})=>form.onsubmit=async e=>{e.preventDefault();const b=form.querySelector('button:last-of-type');b.disabled=true;
  try{await call(acao,{...ler(form),...extra});await recarregar();message('Avaliação salva.')}catch(err){message(err.message)}finally{b.disabled=false}};
 enviar(box.querySelector('#novaAval'),'criar');
 const fa=box.querySelector('#filtroAval');fa.onsubmit=e=>{e.preventDefault();filtro=Object.fromEntries(new FormData(fa));pagina=0;recarregar()};
 for(const b of box.querySelectorAll('[data-pag]'))b.onclick=()=>{pagina=Math.max(0,pagina+Number(b.dataset.pag));recarregar()};
 for(const s of box.querySelectorAll('section[data-i]')){const r=lista[Number(s.dataset.i)];
  enviar(s.querySelector('form[data-editar]'),'editar',{id:r.id});
  for(const b of s.querySelectorAll('[data-mod]'))b.onclick=async()=>{b.disabled=true;try{await call('moderar',{id:r.id,status:b.dataset.mod});await recarregar();message('Avaliação '+situacoes[b.dataset.mod].toLowerCase()+'.')}catch(err){message(err.message);b.disabled=false}};
  s.querySelector('[data-remover]').onclick=async e=>{if(!confirm('Remover definitivamente esta avaliação? Para só tirar da loja, use "Ocultar".'))return;e.target.disabled=true;
   try{await call('remover',{id:r.id});await recarregar();message('Avaliação removida.')}catch(err){message(err.message);e.target.disabled=false}};
 }
}
