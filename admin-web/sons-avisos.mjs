// Som de venda com o painel aberto: caixa registradora (som-venda.mp3, arquivo escolhido pelo dono).
// Só a venda paga tem som próprio; os outros avisos usam o som padrão do iPhone, que já vem em toda notificação.
// O service worker (sw.js) pergunta a uma aba por vez se ela consegue tocar. Se conseguir, a notificação sai sem som,
// para não tocar em dobro; se não, vale o som padrão. Com o painel fechado o navegador não deixa escolher o som.
const CHAVE = 'sc.admin.som-venda', CHAVE_TOCADOS = 'sc.admin.som-venda.tocados';
const guardado = (chave) => { try { return localStorage.getItem(chave); } catch { return null; } };
const guardar = (chave, valor) => { try { localStorage.setItem(chave, valor); } catch { /* modo privado: vale só agora */ } };
export const somLigado = () => guardado(CHAVE) !== '0';
export const ligarSom = (sim) => guardar(CHAVE, sim ? '1' : '0');

let audio = null, livreEm = 0, descanso = null, som = null, baixando = null;
export const suportaSom = () => typeof AudioContext === 'function';

/** Acorda o áudio. Antes do primeiro toque na página o navegador recusa (ou nunca responde): daí o limite de tempo. */
async function acordar(ms = 400) {
  if (!audio) return false;
  if (audio.state !== 'running') await Promise.race([audio.resume().catch(() => {}), new Promise((ok) => setTimeout(ok, ms))]);
  return audio.state === 'running';
}
/** Baixa o som uma vez, já no primeiro toque, para a venda tocar sem espera. Se falhar, tenta de novo no próximo toque. */
function carregarSom() {
  baixando ||= fetch('/admin/som-venda.mp3')
    .then((r) => { if (!r.ok) throw Error('som ' + r.status); return r.arrayBuffer(); })
    .then((b) => audio.decodeAudioData(b)).then((b) => { som = b; })
    .catch(() => { baixando = null; });
  return baixando;
}
/** Parado, o áudio dorme, para não gastar bateria. */
function dormirDepois(segundos) {
  clearTimeout(descanso);
  descanso = setTimeout(() => { audio?.suspend().catch(() => {}); }, segundos * 1000 + 500);
}
/** Chamado em cada toque ou tecla: cria o áudio e o libera (regra de reprodução automática dos navegadores). */
export async function liberarSom() {
  if (!suportaSom()) return false;
  audio ||= new AudioContext();
  carregarSom();
  if (audio.state === 'running') return true;
  const ok = await acordar();
  if (ok) dormirDepois(Math.max(0, livreEm - audio.currentTime));
  return ok;
}
/** Toca a caixa registradora. Vendas juntas tocam em fila, sem embolar. */
function caixaRegistradora() {
  const t0 = Math.max(audio.currentTime + .03, livreEm), s = audio.createBufferSource();
  s.buffer = som;
  s.connect(audio.destination);
  s.start(t0);
  livreEm = t0 + som.duration;
  dormirDepois(livreEm - audio.currentTime);
}
/** Botão "Ouvir": toca mesmo com o som desligado. */
export async function ouvirVenda() {
  if (!(await liberarSom())) return false;
  await carregarSom();
  if (!som) return false;
  livreEm = 0;
  caixaRegistradora();
  return true;
}

/**
 * Pedido do service worker { id, ate }: devolve true se o som saiu (ou já tinha saído) neste navegador.
 * `ate` é o limite: aba congelada que acorda depois não toca aviso velho, porque o sistema já avisou.
 */
export async function atender({ id, ate }, { agora = Date.now, pronto = async () => Boolean(som) && acordar(), tocar = caixaRegistradora, ligado = somLigado(), ler = guardado, gravar = guardar } = {}) {
  if (!ligado || agora() > ate) return false;
  if (!(await pronto()) || agora() > ate) return false;
  let tocados = [];
  try { tocados = JSON.parse(ler(CHAVE_TOCADOS)) ?? []; } catch { /* recomeça a lista */ }
  if (!Array.isArray(tocados)) tocados = [];
  if (id && tocados.includes(id)) return true;
  tocar();
  if (id) gravar(CHAVE_TOCADOS, JSON.stringify([...tocados, id].slice(-40)));
  return true;
}

/** Liga o som no painel: libera o áudio no toque do usuário e responde ao service worker. */
export function iniciarSons() {
  if (!('serviceWorker' in navigator) || !suportaSom()) return;
  for (const ev of ['pointerup', 'keydown']) addEventListener(ev, () => { liberarSom(); }, { capture: true, passive: true });
  navigator.serviceWorker.addEventListener('message', async (e) => {
    const porta = e.ports[0];
    if (!e.data?.venda || !porta) return;
    porta.postMessage({ tocou: await atender(e.data.venda).catch(() => false) });
  });
  navigator.serviceWorker.startMessages();
}
