import {importacao} from './importacao.js';
import {situacoes,filtroPedidos,usuarios,produtos} from './operacoes.js';
import {ferramentas,navegacao} from './ferramentas.js';
import {secoes,perfis,desenharGestao} from './gestao.js';
import {endpoint,key} from './conexao.js';
import {cupons} from './cupons.js';
import {avaliacoes} from './avaliacoes.js';
import {promocoes} from './promocoes.js';
import {homepage} from './homepage.js';
const el=id=>document.getElementById(id);
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[c]);
let token=sessionStorage.getItem('sc.admin.session')||'',role='',page=0,search='',view='catalogo',sequence=0;
let access=[],periodo={},pedidosFiltro={},produtoBusca='';
const operacao=(acao,dados={})=>request('/rest/v1/rpc/sc_operacao',{acao,dados});
function message(text){el('aviso').textContent=text}
function clearSession(){sequence++;search='';produtoBusca='';pedidosFiltro={};periodo={};access=[];page=0;token='';role='';sessionStorage.removeItem('sc.admin.session');el('conteudo').replaceChildren();el('abas').replaceChildren();el('painel').hidden=true;el('login').hidden=false;el('entrar').reset()}
async function request(path,body,method='POST'){
  const headers={apikey:key,'Content-Type':'application/json'};
  if(token)headers.Authorization='Bearer '+token;
  const res=await fetch(endpoint+path,{method,headers,body:JSON.stringify(body),cache:'no-store',signal:AbortSignal.timeout(12000)});
  const result=await res.json().catch(()=>null);
  if(!res.ok){if(res.status===401&&token)clearSession();throw Error(path.includes('/auth/v1/token')?'Confira o e-mail e a senha.':res.status===401||res.status===403?'Acesso administrativo necessário.':result?.code==='P0001'?result.message:'Não foi possível realizar a operação. Tente novamente.')}
  return result;
}
const rpc=(acao,dados={})=>request('/rest/v1/rpc/sc_painel',{acao,dados});
// Envio de imagem ao Storage (bucket produtos, pastas banners/ e avaliacoes/; política da migração 017).
async function enviarFoto(pasta,arquivo){
  const tipos={'image/jpeg':'jpg','image/png':'png','image/webp':'webp'};
  if(!['banners','avaliacoes'].includes(pasta)||!tipos[arquivo.type])throw Error('Use imagens JPG, PNG ou WebP.');
  if(arquivo.size>5*1024*1024)throw Error('Imagem acima de 5 MB. Reduza o arquivo e tente de novo.');
  const nome=pasta+'/'+new Date().toISOString().slice(0,10)+'-'+crypto.randomUUID().slice(0,8)+'.'+tipos[arquivo.type];
  const res=await fetch(endpoint+'/storage/v1/object/produtos/'+nome,{method:'POST',headers:{apikey:key,Authorization:'Bearer '+token,'Content-Type':arquivo.type,'x-upsert':'false'},body:arquivo,signal:AbortSignal.timeout(60000)});
  if(!res.ok)throw Error(res.status===403||res.status===401?'Sem permissão para enviar imagens (confira a migração 017 no banco).':'Não foi possível enviar a imagem.');
  return nome;
}
async function openPanel(){
  role=await rpc('perfil');
  access=await rpc('acesso');
  if(!Object.hasOwn(perfis,role)||!Array.isArray(access))throw Error('Acesso administrativo necessário.');
  el('login').hidden=true;el('painel').hidden=false;el('perfil').textContent=perfis[role];
  const telas=Object.entries(secoes).filter(([k])=>access.includes(k));
  if(access.includes('catalogo'))telas.push(['produtos','Produtos cadastrados'],['importacao','Importar e exportar CSV']);
  if(['superadmin','store_admin','gerente','marketing'].includes(role))telas.push(['cupons','Cupons'],['promocoes','Promoções e preços'],['home','Editor da página inicial']);
  if(['superadmin','store_admin','gerente','marketing','atendimento'].includes(role))telas.push(['avaliacoes','Avaliações de produtos']);
  if(role==='superadmin')telas.push(['saude','Banco de dados']);
  telas.push(['ferramentas','Ferramentas']);
  navegacao(el('abas'),telas);
  await show(telas[0][0]);
}
function paging(rows){return '<div class="actions"><button data-page="-1" '+(page===0?'disabled':'')+'>Anterior</button><button data-page="1" '+(rows.length!==25?'disabled':'')+'>Próxima</button></div>'}
async function show(next){
  const serial=++sequence;view=next;message('');const box=el('conteudo');box.textContent='Carregando…';
  for(const b of el('abas').querySelectorAll('button[data-view]'))b.setAttribute('aria-current',String(b.dataset.view===next));
  if(next==='importacao'){importacao(box,operacao,esc);return}
  if(next==='ferramentas'){ferramentas(box);return}
  if(next==='cupons'){await cupons(box,request,esc,message,()=>show('cupons'));return}
  if(next==='avaliacoes'){await avaliacoes(box,request,esc,message,()=>show('avaliacoes'),enviarFoto);return}
  if(next==='promocoes'){await promocoes(box,request,esc,message,()=>show('promocoes'));return}
  if(next==='home'){await homepage(box,request,esc,message,()=>show('home'),enviarFoto);return}
  const data=next==='pedidos'?await operacao('pedidos',{...pedidosFiltro,pagina:page}):
    next==='produtos'?await operacao('produtos',{busca:produtoBusca,pagina:page}):
    next==='saude'?await operacao('saude'):next==='vitrine'?await request('/rest/v1/rpc/sc_vitrine',{}):await rpc(next,{pagina:page,busca:search,...(next==="resumo"?periodo:{})});
  if(next==='resumo'){
    data.agrupamento=periodo.agrupamento||'day';
    data.relatorio=await request('/rest/v1/rpc/sc_relatorio',{inicio:data.inicio,fim:data.fim,agrupamento:data.agrupamento});
    // Pendências (migração 016). Sem ela, o resumo segue funcionando sem este bloco.
    data.pendencias=await request('/rest/v1/rpc/sc_pendencias',{}).catch(()=>null);
  }
  if(serial!==sequence||!token)return;
  if(next==='produtos'){produtos(box,data,esc,bindSave,role,paging,produtoBusca,val=>{produtoBusca=val;page=0;show(next).catch(fail)});return}
  if(next==='saude'){box.innerHTML='<h2>Banco de dados</h2><div class="panel">'+Object.entries(data).map(([k,v])=>'<p>'+esc(k)+' · '+esc(v)+'</p>').join('')+'</div>';return}
  if(!['integracoes','pedidos','catalogo','vitrine'].includes(next)){
    desenharGestao({box,view:next,data,esc,bindSave,paging,access,filtrar:val=>{periodo=val;show(next).catch(fail)}});if(next==='usuarios')usuarios(box,perfis,bindSave);return;
  }
  if(next==='integracoes'){box.innerHTML='<div class="panel"><h2>Integrações</h2>'+Object.entries(data).map(([k,v])=>'<p>'+esc(k)+' · '+esc(v)+'</p>').join('')+'</div>';return}
  if(next==='vitrine'){
    box.innerHTML='<form class="panel"><h2>Banner principal</h2><label>Título<input name="headline" maxlength="72" required value="'+esc(data.headline)+'"></label><label>Subtítulo<textarea name="subtitle" maxlength="160" required>'+esc(data.subtitle)+'</textarea></label><button>Salvar vitrine</button></form>';
    bindSave(box.querySelector('form'),'salvar_vitrine',{revision:data.revision});return;
  }
  if(next==='pedidos'){
    box.innerHTML='<h2>Pedidos no banco da loja</h2><p>As simulações feitas no navegador ficam na sessão do visitante.</p>'+(!data.length?'<p>Nenhum pedido nesta página.</p>':'')+data.map(p=>'<section class="panel"><strong>Pedido '+esc(p.numero)+'</strong><p>'+esc(situacoes[p.status]||p.status)+' · '+esc(p.cliente||'Cliente sem cadastro')+' · '+(p.centavos/100).toLocaleString('pt-BR',{style:'currency',currency:'BRL'})+'</p>'+(p.status==='confirmed'&&access.includes('preparar')?'<form data-num="'+esc(p.numero)+'"><button>Iniciar preparação</button></form>':'')+'</section>').join('')+paging(data);
    for(const [i,section] of [...box.querySelectorAll('section.panel')].entries()){
      const button=document.createElement('button');button.textContent='Consultar itens e totais';section.append(button);
      button.onclick=async()=>{button.disabled=true;try{
        const p=await rpc('detalhe_pedido',{numero:data[i].numero});
        const brl=n=>(n/100).toLocaleString('pt-BR',{style:'currency',currency:'BRL'});
        const itens=p.itens.map(v=>'<li>'+esc(v.quantidade)+' × '+esc(v.nome)+' · '+esc(v.sku)+' · BR '+esc(v.tamanho)+' · '+esc(v.cor)+' · '+brl(v.unitario)+'</li>').join('');
        section.insertAdjacentHTML('beforeend','<ul>'+itens+'</ul><p>Subtotal '+brl(p.subtotal)+' · Desconto '+brl(p.desconto)+' · Frete '+brl(p.frete)+' · Total '+brl(p.total)+'</p>');button.remove();
      }catch(e){fail(e);button.disabled=false}};
    }
    for(const f of box.querySelectorAll('form[data-num]'))bindSave(f,'preparar',{numero:f.dataset.num});
    // Envio: transportadora e código reais; cada passo vira histórico do pedido (visto pelo cliente no rastreio).
    for(const [i,section] of [...box.querySelectorAll('section.panel')].entries()){
      const p=data[i];if(!access.includes('pedidos'))continue;
      if(['confirmed','preparing','shipped'].includes(p.status))section.insertAdjacentHTML('beforeend','<form data-envio="enviar" class="envio"><label>Transportadora<input name="transportadora" list="transportadoras" maxlength="80" required></label><label>Código de rastreio<input name="codigo" maxlength="64" required pattern="[A-Za-z0-9][A-Za-z0-9-]{2,63}" value="'+esc(p.rastreio||'')+'"></label><button>'+(p.status==='shipped'?'Corrigir envio':'Registrar envio')+'</button></form>');
      if(['shipped','in_transit'].includes(p.status))section.insertAdjacentHTML('beforeend','<div class="actions">'+(p.status==='shipped'?'<form data-envio="em_transito"><button>Marcar em trânsito</button></form>':'')+'<form data-envio="entregue"><button>Marcar entregue</button></form></div>');
      for(const f of section.querySelectorAll('form[data-envio]'))f.onsubmit=async e=>{e.preventDefault();const b=f.querySelector('button');b.disabled=true;
        try{await request('/rest/v1/rpc/sc_envio',{acao:f.dataset.envio,dados:{numero:p.numero,...Object.fromEntries(new FormData(f))}});await show(view);message('Pedido '+p.numero+' atualizado.')}catch(err){fail(err)}finally{b.disabled=false}};
    }
    if(!el('transportadoras'))box.insertAdjacentHTML('beforeend','<datalist id="transportadoras"><option value="Correios"><option value="Jadlog"><option value="Loggi"><option value="J&amp;T Express"><option value="Total Express"></datalist>');
    filtroPedidos(box,pedidosFiltro,esc,val=>{pedidosFiltro=val;page=0;show(next).catch(fail)});return;
  }
  box.innerHTML='<h2>Catálogo no Supabase</h2><form id="buscar"><label>Buscar nome ou SKU<input name="busca" maxlength="100" value="'+esc(search)+'"></label><button>Buscar</button></form>'+(!data.length?'<p>Nenhum SKU encontrado.</p>':'')+data.map((p,i)=>'<details><summary>'+esc(p.nome)+' · BR '+esc(p.tamanho)+' · '+esc(p.sku)+'</summary><form data-index="'+i+'"><label>Nome do produto<input name="nome" maxlength="150" required value="'+esc(p.nome)+'"></label><label>Cor da variante<input name="cor" maxlength="150" required value="'+esc(p.cor)+'"></label>'+(p.ilimitado?'<p>Estoque ilimitado</p>':'<label>Estoque total ('+esc(p.reservado??0)+' reservado)<input name="estoque" type="number" required min="'+esc(p.reservado??0)+'" max="1000000" value="'+esc(p.estoque)+'"></label>')+'<button>Salvar alteração</button></form></details>').join('')+paging(data);
  const categorias=await rpc('categorias');
  if(serial!==sequence||!token)return;
  const campo=(label,name,attrs='')=>'<label>'+label+'<input required name="'+name+'" '+attrs+'></label>';
  box.insertAdjacentHTML('beforeend','<details><summary>Criar produto em rascunho</summary><form id="novoProduto">'+campo('Nome','nome','maxlength="150"')+campo('Identificador do produto','slug','pattern="[a-z0-9]+(-[a-z0-9]+)*" maxlength="150"')+'<label>Categoria<select required name="categoria">'+categorias.map(c=>'<option value="'+esc(c.id)+'">'+esc(c.nome)+'</option>').join('')+'</select></label><label>Descrição<textarea name="descricao" maxlength="4000"></textarea></label><button>Salvar rascunho</button></form></details><details><summary>Cadastrar variante de produto</summary><form id="novaVariante">'+campo('Identificador do produto','slug')+campo('SKU','sku','maxlength="128"')+campo('Tamanho BR','tamanho','maxlength="32"')+campo('Cor','cor','maxlength="150"')+campo('Preço em centavos','centavos','type="number" min="1"')+campo('Estoque inicial','saldo','type="number" min="0"')+'<button>Salvar variante</button></form></details>');
  bindSave(el('novoProduto'),'criar_produto',{});bindSave(el('novaVariante'),'criar_variante',{});
  el('buscar').onsubmit=e=>{e.preventDefault();search=e.target.busca.value.trim();page=0;show(view).catch(fail)};
  for(const f of box.querySelectorAll('form[data-index]')){const p=data[Number(f.dataset.index)];bindSave(f,'salvar_sku',{sku:p.sku,nome_anterior:p.nome,cor_anterior:p.cor,estoque_anterior:p.estoque})}
}
function fail(e){message(e.message||'Falha de conexão.')}
function bindSave(form,acao,initial,extra=false){form.onsubmit=async e=>{e.preventDefault();const b=form.querySelector('button');b.disabled=true;try{const dados={...initial,...Object.fromEntries(new FormData(form))};if(acao==='acesso_usuario')dados.ativo=dados.ativo==='true';await (extra?operacao:rpc)(acao,dados);await show(view);message('Alteração salva.')}catch(e){fail(e)}finally{b.disabled=false}}}
el('abas').onclick=e=>{if(e.target.dataset.view){page=0;show(e.target.dataset.view).catch(fail)}};
el('conteudo').onclick=e=>{if(e.target.dataset.page){page+=Number(e.target.dataset.page);show(view).catch(fail)}
  const ir=e.target.closest('[data-ir]');if(ir){page=0;if(ir.dataset.ir==='pedidos')pedidosFiltro=ir.dataset.estado?{estado:ir.dataset.estado}:{};show(ir.dataset.ir).catch(fail)}};
el('entrar').onsubmit=async e=>{e.preventDefault();const f=e.target,b=f.querySelector('button');b.disabled=true;message('');try{const data=await request('/auth/v1/token?grant_type=password',{email:f.email.value.trim(),password:f.senha.value});token=data.access_token;f.reset();await openPanel();sessionStorage.setItem('sc.admin.session',token)}catch(e){clearSession();fail(e)}finally{b.disabled=false}};
el('sair').onclick=async()=>{try{await request('/auth/v1/logout?scope=local',{})}catch{}finally{clearSession();message('Sessão encerrada.')}};
if(token)openPanel().catch(e=>{clearSession();fail(e)});
