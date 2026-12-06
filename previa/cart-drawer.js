const drawer = document.querySelector('#cart-drawer');
const badge = document.querySelector('[data-cart-count]');
const trigger = document.querySelector('.bag');
async function refreshCount() {
  const response = await fetch('/carrinho/quantidade');
  if (response.ok && badge) badge.textContent = (await response.json()).count;
}
if (drawer && window.HTMLDialogElement) {
  const content = drawer.querySelector('[data-drawer-content]');
  const status = drawer.querySelector('[role="status"]');
  let busy = false;
  async function update(form, submitter) {
    if (busy) return;
    busy = true;
    if (!drawer.open) drawer.showModal();
    status.textContent = 'Carregando carrinho…';
    try {
      const response = await fetch(form?.action ?? '/carrinho', form ? {
        method: 'POST', body: new URLSearchParams(new FormData(form, submitter))
      } : undefined);
      const html = new DOMParser().parseFromString(await response.text(), 'text/html');
      const cart = html.querySelector('[data-cart-content]');
      if (!cart) throw Error('Carrinho indisponível');
      content.replaceChildren(...[...cart.childNodes].map(node => document.importNode(node, true)));
      await refreshCount();
      if(response.ok && form?.matches('.buy-form'))countAction('add_to_cart');
      if(response.ok && submitter?.value==='remover')countAction('remove_from_cart');
      status.textContent = '';
    } catch {
      status.textContent = 'Não foi possível carregar o carrinho. Abra a página do carrinho para conferir os itens.';
    } finally {
      busy = false;
    }
  }
  trigger?.addEventListener('click', event => {
    if (event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
    event.preventDefault();
    void update();
  });
  document.addEventListener('submit', event => {
    if (!event.target.matches('.buy-form, #cart-drawer .preview-cart-controls')) return;
    event.preventDefault();
    void update(event.target, event.submitter);
  });
  refreshCount().catch(() => {});
}

// Barra fixa de compra: aparece só quando o botão real sai da tela.
const buy = document.querySelector('.buy');
const buybar = document.querySelector('.buybar');
if (buy && buybar) {
  let ticking = false;
  const sync = () => {
    ticking = false;
    document.body.classList.toggle('buybar-on', buy.getBoundingClientRect().top > innerHeight);
  };
  addEventListener('scroll', () => { if (!ticking) { ticking = true; requestAnimationFrame(sync); } }, { passive: true });
  addEventListener('resize', sync, { passive: true });
  sync();
}

// No desktop o painel de filtros fica sempre visível; no celular começa recolhido.
const filters = document.querySelector('.filter-panel');
if (filters && matchMedia('(max-width: 899px)').matches) filters.open = false;

const searchBox=document.querySelector('.header-search input');
const choices=document.querySelector('#sugestoes-busca');
const fold=value=>value.normalize('NFD').replace(/\p{Diacritic}/gu,'').toLowerCase();
let searchTerms;
async function suggest(){
  const text=fold(searchBox.value.trim());
  if(text.length<2){choices.replaceChildren();return;}
  try{
    searchTerms??=fetch('/catalogo/sugestoes').then(r=>r.json());
    const terms=await searchTerms;
    if(text!==fold(searchBox.value.trim()))return;
    choices.replaceChildren(...terms.filter(value=>fold(value).includes(text)).slice(0,8).map(value=>new Option(value,value)));
  }catch{searchTerms=null;}
}
if(searchBox && choices)searchBox.addEventListener('input',suggest);

const preference=document.querySelector('[data-local-stats]');
const localCounts='sports_preview_navigation';
function countAction(action){
  try {
    const raw=localStorage.getItem(localCounts);
    if(!raw)return;
    const counts=JSON.parse(raw);
    counts[action]=(Number(counts[action])||0)+1;
    localStorage.setItem(localCounts,JSON.stringify(counts));
  } catch {}
}
if(preference){
  try { preference.checked=localStorage.getItem(localCounts)!==null; } catch {}
  preference.addEventListener('change',()=>{
    try {
      if(preference.checked)localStorage.setItem(localCounts,'{}');
      else localStorage.removeItem(localCounts);
    } catch {preference.checked=false;}
  });
}
if(location.pathname==='/catalogo')countAction('view_item_list');
if(location.pathname.startsWith('/produto/'))countAction('view_item');
document.querySelectorAll('.card a').forEach(link=>link.addEventListener('click',()=>countAction('select_item')));
