export const situacoes={awaiting_payment:'Aguardando pagamento',confirmed:'Confirmado',preparing:'Em preparação',shipped:'Enviado',in_transit:'Em trânsito',delivered:'Entregue',cancelled:'Cancelado',refunded:'Reembolsado'};
export function filtroPedidos(box,valores,esc,aplicar){
 box.querySelector('h2').insertAdjacentHTML('afterend','<form class="periodo"><label>Número, cliente ou rastreio<input name="busca" maxlength="100" value="'+esc(valores.busca)+'"></label><label>Situação<select name="estado"><option value="">Todas</option>'+Object.entries(situacoes).map(([k,v])=>'<option value="'+k+'">'+v+'</option>').join('')+'</select></label><button>Filtrar pedidos</button></form>');
 const f=box.querySelector('.periodo');f.estado.value=valores.estado||'';
 f.onsubmit=e=>{e.preventDefault();aplicar(Object.fromEntries(new FormData(f)))};
}
export function usuarios(box,perfis,salvar){
 box.querySelector('h2').insertAdjacentHTML('afterend','<details><summary>Gerenciar acesso de uma conta confirmada</summary><form><label>E-mail da conta<input name="email" type="email" required></label><label>Perfil<select name="perfil">'+Object.entries(perfis).filter(([k])=>k!=='superadmin').map(([k,v])=>'<option value="'+k+'">'+v+'</option>').join('')+'</select></label><label>Situação<select name="ativo"><option value="true">Ativo</option><option value="false">Desativado</option></select></label><label><span><input type="checkbox" required> Confirmo o perfil e a situação desta conta</span></label><button>Salvar acesso</button></form></details>');
 salvar(box.querySelector('form'),'acesso_usuario',{},true);
}
export function produtos(box,rows,esc,salvar,perfil,paging,busca,aplicar){
 box.innerHTML='<h2>Produtos cadastrados</h2><form id="filtraProduto"><label>Nome ou identificador<input name="busca" maxlength="100" value="'+esc(busca)+'"></label><button>Buscar</button></form>';
 box.querySelector('form').onsubmit=e=>{e.preventDefault();aplicar(e.target.busca.value.trim())};
 if(!rows.length)box.insertAdjacentHTML('beforeend','<p>Nenhum produto encontrado.</p>');
 for(const p of rows){
  const item=document.createElement('details');box.append(item);
  item.innerHTML='<summary>'+esc(p.nome)+' · '+(p.publicacao?'Publicado ou agendado':'Rascunho')+'</summary><p>'+esc(p.slug)+' · '+esc(p.categoria)+' · '+esc(p.variantes)+' variante(s)</p><form><label>Nome<input name="nome" required maxlength="150" value="'+esc(p.nome)+'"></label><label>Descrição<textarea name="descricao" maxlength="4000">'+esc(p.descricao)+'</textarea></label><button>Salvar produto</button></form>';
  salvar(item.querySelector('form'),'editar_produto',{slug:p.slug,nome_anterior:p.nome,descricao_anterior:p.descricao},true);
  if(perfil!=='estoque'){
   const f=document.createElement('form');f.innerHTML='<button class="secondary">'+(p.publicacao?'Retirar do catálogo do banco':'Publicar no catálogo do banco')+'</button>';item.append(f);
   salvar(f,'publicacao',{slug:p.slug,publicar:!p.publicacao,anterior:p.publicacao},true);
  }
 }
 box.insertAdjacentHTML('beforeend',paging(rows));
}
