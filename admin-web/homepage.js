// Editor da página inicial: barra do topo, até 4 banners (imagem desktop e mobile), categorias, produtos em
// destaque, ordem das seções e banners promocionais. Salvar gera um rascunho com link de prévia (2 horas);
// a loja só muda ao publicar. A loja revalida tudo no servidor (links só internos, chaves de imagem seguras).
import {loja} from './conexao.js';
const SECOES=[['beneficios','Barra de benefícios'],['categorias','Escolha seu campo (categorias)'],['destaques','Seleção da loja (produtos em destaque)'],['mais-vendidos','Mais vendidos'],['promo','Banners promocionais'],['novidades','Novidades'],['ofertas','Ofertas'],['editorial','Para cada jogo, uma escolha'],['avaliacoes','Avaliações de clientes'],['confianca','Compra segura e políticas']];
const CATS=[['campo','Campo'],['society','Society'],['futsal','Futsal'],['trava-mista','Trava mista']];
const padrao=()=>({topbar:{active:true,text:'Frete grátis para todo o Brasil · Pagamento via Pix',href:'/entrega'},
 banners:[{active:true,eyebrow:'Coleção de campo, society e futsal',title:'SEU PRÓXIMO JOGO COMEÇA AQUI.',subtitle:'Encontre a chuteira ideal para seu estilo de jogo.',cta1:{label:'Explorar chuteiras',href:'/catalogo'},cta2:{label:'Encontre seu modelo',href:'/guia'},image_desktop:'',image_mobile:'',product_slug:''}],
 categories:CATS.map(([slug])=>({slug,active:true,image_key:'',product_slug:''})),sections:SECOES.map(([id])=>({id,active:true})),featured:[],promo_banners:[]});
const completar=c=>{const d=padrao();c=c&&typeof c==='object'&&Object.keys(c).length?structuredClone(c):d;
 c.topbar={...d.topbar,...(c.topbar||{})};c.banners=Array.isArray(c.banners)&&c.banners.length?c.banners:d.banners;
 c.categories=CATS.map(([slug])=>({slug,active:true,image_key:'',product_slug:'',...((c.categories||[]).find(x=>x.slug===slug)||{})}));
 const sec=(c.sections||[]).filter(s=>SECOES.some(([id])=>id===s.id));for(const [id] of SECOES)if(!sec.some(s=>s.id===id))sec.push({id,active:true});c.sections=sec;
 c.featured=Array.isArray(c.featured)?c.featured:[];c.promo_banners=Array.isArray(c.promo_banners)?c.promo_banners:[];return c};
const novoBanner=()=>({active:true,eyebrow:'',title:'',subtitle:'',cta1:{label:'Ver chuteiras',href:'/catalogo'},cta2:{label:'',href:''},image_desktop:'',image_mobile:'',product_slug:''});
const novoPromo=()=>({active:true,title:'',text:'',label:'Ver produtos',href:'/catalogo?promocao=1',image_key:''});

export async function homepage(box,request,esc,message,recarregar,enviarFoto){
 const call=(acao,dados={})=>request('/rest/v1/rpc/sc_home',{acao,dados});
 let estado;
 try{estado=await call('obter')}catch(e){box.innerHTML='<h2>Editor da página inicial</h2><p class="panel">Não foi possível abrir o editor. Se a migração 017 ainda não foi aplicada no banco, aplique-a primeiro. ('+esc(e.message)+')</p>';return}
 const temRascunho=Boolean(estado.rascunho&&Object.keys(estado.rascunho).length&&JSON.stringify(estado.rascunho)!==JSON.stringify(estado.publicado));
 let cfg=completar(temRascunho?estado.rascunho:(estado.publicado&&Object.keys(estado.publicado).length?estado.publicado:estado.rascunho));
 const txt=(path,label,v,attrs='')=>'<label>'+label+'<input data-path="'+path+'" value="'+esc(v??'')+'" '+attrs+'></label>';
 const chk=(path,label,v)=>'<label class="check"><input type="checkbox" data-path="'+path+'"'+(v?' checked':'')+'> '+label+'</label>';
 const img=(path,label,v,pasta='banners')=>'<div class="img-field">'+txt(path,label+' (arquivo no armazenamento)',v,'maxlength="200" placeholder="banners/arquivo.webp"')+
  '<label class="up">Enviar imagem<input type="file" accept="image/jpeg,image/png,image/webp" data-up="'+pasta+'" data-alvo="'+path+'"></label></div>';
 const desenhar=()=>{
  box.innerHTML='<h2>Editor da página inicial</h2><p>Edite, salve o rascunho e confira na <strong>prévia</strong> antes de publicar. A loja só muda ao clicar em <strong>Publicar</strong>. '+
   (estado.publicado_em?'Última publicação: '+esc(new Date(estado.publicado_em).toLocaleString('pt-BR'))+'.':'A loja ainda usa a configuração padrão.')+'</p>'+
   (temRascunho?'<p class="panel aviso-rascunho">Há um rascunho salvo ainda não publicado.'+(estado.previa?' <a target="_blank" rel="noopener" href="'+esc(loja)+'/previa-home/'+esc(estado.previa)+'">Abrir prévia</a>':' Salve de novo para gerar um link de prévia.')+'</p>':'')+
   '<form id="home" class="home-editor">'+
   '<fieldset class="panel"><legend>Barra do topo</legend>'+chk('topbar.active','Mostrar barra',cfg.topbar.active)+txt('topbar.text','Texto',cfg.topbar.text,'maxlength="120"')+txt('topbar.href','Link (página da loja, ex.: /entrega)',cfg.topbar.href,'maxlength="300" pattern="/.*"')+'</fieldset>'+
   '<fieldset class="panel"><legend>Banners principais (até 4)</legend><p><small>Use imagens de 1920×900 (desktop) e 900×1200 (mobile), com espaço livre à esquerda para o texto. Sem imagem, a loja usa o fundo escuro com a foto de um produto.</small></p>'+
   cfg.banners.map((b,i)=>'<details class="sub"'+(i===0?' open':'')+'><summary>Banner '+(i+1)+(b.title?' · '+esc(b.title):'')+'</summary>'+chk('banners.'+i+'.active','Ativo',b.active)+
    txt('banners.'+i+'.eyebrow','Chamada pequena',b.eyebrow,'maxlength="60"')+txt('banners.'+i+'.title','Título',b.title,'maxlength="72"')+txt('banners.'+i+'.subtitle','Subtítulo',b.subtitle,'maxlength="160"')+
    '<div class="duo">'+txt('banners.'+i+'.cta1.label','Botão 1 · texto',b.cta1?.label,'maxlength="32"')+txt('banners.'+i+'.cta1.href','Botão 1 · link',b.cta1?.href,'maxlength="300" pattern="/.*"')+'</div>'+
    '<div class="duo">'+txt('banners.'+i+'.cta2.label','Botão 2 · texto (opcional)',b.cta2?.label,'maxlength="32"')+txt('banners.'+i+'.cta2.href','Botão 2 · link',b.cta2?.href,'maxlength="300" pattern="(/.*)?"')+'</div>'+
    img('banners.'+i+'.image_desktop','Imagem desktop',b.image_desktop)+img('banners.'+i+'.image_mobile','Imagem mobile',b.image_mobile)+
    txt('banners.'+i+'.product_slug','Produto em destaque sem imagem (identificador, opcional)',b.product_slug,'maxlength="100"')+
    '<div class="actions"><button type="button" class="secondary" data-mover="banners.'+i+'.-1"'+(i===0?' disabled':'')+'>Subir</button><button type="button" class="secondary" data-mover="banners.'+i+'.1"'+(i===cfg.banners.length-1?' disabled':'')+'>Descer</button>'+
    (cfg.banners.length>1?'<button type="button" class="secondary danger" data-tirar="banners.'+i+'">Tirar banner</button>':'')+'</div></details>').join('')+
   (cfg.banners.length<4?'<button type="button" class="secondary" data-novo="banners">Adicionar banner</button>':'')+'</fieldset>'+
   '<fieldset class="panel"><legend>Categorias em destaque</legend>'+cfg.categories.map((c,i)=>'<details class="sub"><summary>'+esc(CATS.find(x=>x[0]===c.slug)?.[1]||c.slug)+(c.active?'':' (oculta)')+'</summary>'+
    chk('categories.'+i+'.active','Mostrar',c.active)+'<input type="hidden" data-path="categories.'+i+'.slug" value="'+esc(c.slug)+'">'+img('categories.'+i+'.image_key','Foto do card (opcional)',c.image_key)+
    txt('categories.'+i+'.product_slug','Ou produto para a foto (identificador, opcional)',c.product_slug,'maxlength="100"')+'</details>').join('')+'</fieldset>'+
   '<fieldset class="panel"><legend>Produtos em destaque (seção "Seleção da loja")</legend><label>Identificadores dos produtos, um por linha (até 12, na ordem desejada)<textarea data-path="featured" data-lista rows="5">'+esc(cfg.featured.join('\n'))+'</textarea></label>'+
   '<p><small>Sem produtos escolhidos, a seção mostra os mais recentes do catálogo.</small></p></fieldset>'+
   '<fieldset class="panel"><legend>Seções e ordem</legend><ol class="ordem">'+cfg.sections.map((s,i)=>'<li>'+chk('sections.'+i+'.active',esc(SECOES.find(x=>x[0]===s.id)?.[1]||s.id),s.active)+'<input type="hidden" data-path="sections.'+i+'.id" value="'+esc(s.id)+'">'+
    '<span><button type="button" class="secondary mini" data-mover="sections.'+i+'.-1"'+(i===0?' disabled':'')+' aria-label="Subir">↑</button><button type="button" class="secondary mini" data-mover="sections.'+i+'.1"'+(i===cfg.sections.length-1?' disabled':'')+' aria-label="Descer">↓</button></span></li>').join('')+'</ol></fieldset>'+
   '<fieldset class="panel"><legend>Banners promocionais (até 2)</legend>'+cfg.promo_banners.map((p,i)=>'<details class="sub" open><summary>Promocional '+(i+1)+'</summary>'+chk('promo_banners.'+i+'.active','Ativo',p.active)+
    txt('promo_banners.'+i+'.title','Título',p.title,'maxlength="60"')+txt('promo_banners.'+i+'.text','Texto',p.text,'maxlength="140"')+
    '<div class="duo">'+txt('promo_banners.'+i+'.label','Texto do link',p.label,'maxlength="32"')+txt('promo_banners.'+i+'.href','Link',p.href,'maxlength="300" pattern="/.*"')+'</div>'+img('promo_banners.'+i+'.image_key','Imagem (opcional)',p.image_key)+
    '<button type="button" class="secondary danger" data-tirar="promo_banners.'+i+'">Tirar</button></details>').join('')+
   (cfg.promo_banners.length<2?'<button type="button" class="secondary" data-novo="promo_banners">Adicionar banner promocional</button>':'')+'</fieldset>'+
   '<div class="actions sticky-actions"><button name="acao" value="salvar">Salvar rascunho e gerar prévia</button><button type="button" data-publicar'+(temRascunho?'':' disabled')+'>Publicar na loja</button>'+
   (temRascunho?'<button type="button" class="secondary" data-descartar>Descartar rascunho</button>':'')+'</div></form>';
  ligar();
 };
 const coletar=()=>{const c={};
  for(const el of box.querySelectorAll('#home [data-path]')){const partes=el.dataset.path.split('.');let o=c;
   for(let i=0;i<partes.length-1;i++){const k=partes[i],prox=partes[i+1];o[k]??=(/^\d+$/.test(prox)?[]:{});o=o[k]}
   const k=partes.at(-1);o[k]=el.type==='checkbox'?el.checked:el.dataset.lista!==undefined?el.value.split(/[\s,;]+/).map(s=>s.trim()).filter(Boolean).slice(0,12):el.value.trim()}
  return completar(c)};
 const ligar=()=>{const form=box.querySelector('#home');
  for(const b of form.querySelectorAll('[data-mover]'))b.onclick=()=>{cfg=coletar();const [lista,i,d]=b.dataset.mover.split('.');const a=cfg[lista],x=Number(i),y=x+Number(d);[a[x],a[y]]=[a[y],a[x]];desenhar()};
  for(const b of form.querySelectorAll('[data-tirar]'))b.onclick=()=>{cfg=coletar();const [lista,i]=b.dataset.tirar.split('.');cfg[lista].splice(Number(i),1);desenhar()};
  for(const b of form.querySelectorAll('[data-novo]'))b.onclick=()=>{cfg=coletar();cfg[b.dataset.novo].push(b.dataset.novo==='banners'?novoBanner():novoPromo());desenhar()};
  for(const up of form.querySelectorAll('input[data-up]'))up.onchange=async()=>{const arq=up.files[0];if(!arq)return;up.disabled=true;
   try{const chave=await enviarFoto(up.dataset.up,arq);form.querySelector('[data-path="'+up.dataset.alvo+'"]').value=chave;message('Imagem enviada. Salve o rascunho para ver na prévia.')}catch(err){message(err.message)}finally{up.disabled=false;up.value=''}};
  form.onsubmit=async e=>{e.preventDefault();const b=e.submitter||form.querySelector('button');b.disabled=true;
   try{cfg=coletar();const r=await call('salvar_rascunho',{config:cfg,revisao:estado.revisao});await recarregar();
    message('Rascunho salvo. Prévia: '+loja+'/previa-home/'+r.previa+' (válida por 2 horas).')}catch(err){message(err.message);b.disabled=false}};
  const pub=form.querySelector('[data-publicar]');if(pub)pub.onclick=async()=>{if(!confirm('Publicar o rascunho salvo na página inicial da loja? Alterações não salvas no formulário não entram.'))return;pub.disabled=true;
   try{await call('publicar',{revisao:estado.revisao});await recarregar();message('Página inicial publicada. A loja atualiza em até 1 minuto.')}catch(err){message(err.message);pub.disabled=false}};
  const desc=form.querySelector('[data-descartar]');if(desc)desc.onclick=async()=>{if(!confirm('Descartar o rascunho? A página publicada continua igual.'))return;
   try{await call('descartar',{revisao:estado.revisao});await recarregar();message('Rascunho descartado.')}catch(err){message(err.message)}};
 };
 desenhar();
}
