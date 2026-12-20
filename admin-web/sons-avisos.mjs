// Som de venda com o painel aberto: caixa registradora gerada na hora pelo Web Audio (sem arquivo de áudio).
// Só a venda paga tem som próprio; os outros avisos usam o som padrão do iPhone, que já vem em toda notificação.
// O service worker (sw.js) pergunta a uma aba por vez se ela consegue tocar. Se conseguir, a notificação sai sem som,
// para não tocar em dobro; se não, vale o som padrão. Com o painel fechado o navegador não deixa escolher o som.
const CHAVE = 'sc.admin.som-venda', CHAVE_TOCADOS = 'sc.admin.som-venda.tocados';
const guardado = (chave) => { try { return localStorage.getItem(chave); } catch { return null; } };
const guardar = (chave, valor) => { try { localStorage.setItem(chave, valor); } catch { /* modo privado: vale só agora */ } };
export const somLigado = () => guardado(CHAVE) !== '0';
export const ligarSom = (sim) => guardar(CHAVE, sim ? '1' : '0');

let audio = null, livreEm = 0, descanso = null;
export const suportaSom = () => typeof AudioContext === 'function';

/** Acorda o áudio. Antes do primeiro toque na página o navegador recusa (ou nunca responde): daí o limite de tempo. */
async function acordar(ms = 400) {
  if (!audio) return false;
  if (audio.state !== 'running') await Promise.race([audio.resume().catch(() => {}), new Promise((ok) => setTimeout(ok, ms))]);
  return audio.state === 'running';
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
  if (audio.state === 'running') return true;
  const ok = await acordar();
  if (ok) dormirDepois(Math.max(0, livreEm - audio.currentTime));
  return ok;
}
/** "Tchi-tching": dois estalos da gaveta e o sino. Vendas juntas tocam em fila, sem embolar. */
function caixaRegistradora() {
  const t0 = Math.max(audio.currentTime + .03, livreEm);
  const envelope = (t, dur, pico) => {
    const g = audio.createGain();
    g.gain.setValueAtTime(.0001, t);
    g.gain.exponentialRampToValueAtTime(pico, t + .006);
    g.gain.exponentialRampToValueAtTime(.0001, t + dur);
    g.connect(audio.destination);
    return g;
  };
  const ruido = audio.createBuffer(1, Math.ceil(audio.sampleRate * .08), audio.sampleRate);
  const onda = ruido.getChannelData(0);
  for (let i = 0; i < onda.length; i++) onda[i] = Math.random() * 2 - 1;
  for (const quando of [0, .09]) {
    const s = audio.createBufferSource(), f = audio.createBiquadFilter();
    s.buffer = ruido; f.type = 'bandpass'; f.frequency.value = 3200; f.Q.value = .8;
    s.connect(f).connect(envelope(t0 + quando, .07, .5));
    s.start(t0 + quando);
  }
  for (const [hz, quando, dur, pico] of [[2093, .17, .9, .28], [2637, .17, .7, .2], [4186, .17, .4, .1], [2637, .29, 1, .22], [3136, .29, .9, .18]]) {
    const o = audio.createOscillator(), t = t0 + quando;
    o.type = 'sine'; o.frequency.value = hz;
    o.connect(envelope(t, dur, pico));
    o.start(t); o.stop(t + dur + .02);
  }
  livreEm = t0 + 1.35;
  dormirDepois(livreEm - audio.currentTime);
}
/** Botão "Ouvir": toca mesmo com o som desligado. */
export async function ouvirVenda() {
  if (!(await liberarSom())) return false;
  livreEm = 0;
  caixaRegistradora();
  return true;
}

/**
 * Pedido do service worker { id, ate }: devolve true se o som saiu (ou já tinha saído) neste navegador.
 * `ate` é o limite: aba congelada que acorda depois não toca aviso velho, porque o sistema já avisou.
 */
export async function atender({ id, ate }, { agora = Date.now, pronto = acordar, tocar = caixaRegistradora, ligado = somLigado(), ler = guardado, gravar = guardar } = {}) {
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
