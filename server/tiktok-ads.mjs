/**
 * TikTok Ads (Marketing API v1.3) — métricas reais por campanha no painel (migração 031).
 *
 * Endpoints conferidos no SDK oficial (github.com/tiktok/tiktok-business-api-sdk):
 *   GET https://business-api.tiktok.com/open_api/v1.3/campaign/get/          (nomes e situação das campanhas)
 *   GET https://business-api.tiktok.com/open_api/v1.3/report/integrated/get/ (relatório síncrono)
 * Autenticação: cabeçalho "Access-Token". Parâmetros de lista (dimensions, metrics, fields) vão como JSON na query.
 * Resposta: { code, message, request_id, data: { list, page_info } } — code 0 = sucesso.
 *
 * Variáveis (SOMENTE na Vercel): TIKTOK_ADS_ACCESS_TOKEN, TIKTOK_ADS_ADVERTISER_ID.
 * Sem elas a integração fica desligada e o painel mostra como ligar. Nada é simulado.
 */
export const TIKTOK_ADS_API = 'https://business-api.tiktok.com/open_api/v1.3';
const METRICS = ['spend', 'impressions', 'clicks', 'conversion', 'complete_payment'];

export class TikTokAdsError extends Error {
  constructor(message, code = null) { super(message); this.name = 'TikTokAdsError'; this.code = code; }
}

export function tiktokAdsConfig(env = process.env) {
  const token = String(env.TIKTOK_ADS_ACCESS_TOKEN ?? '').trim();
  const advertiserId = String(env.TIKTOK_ADS_ADVERTISER_ID ?? '').trim();
  if (!token && !advertiserId) return null;
  if (!token || !/^[0-9]{5,30}$/.test(advertiserId)) return { error: 'TikTok Ads: preencha TIKTOK_ADS_ACCESS_TOKEN e TIKTOK_ADS_ADVERTISER_ID (só números).' };
  return { token, advertiserId };
}

export function createTikTokAdsClient({ token, advertiserId, fetchImpl = fetch, timeoutMs = 15000, base = TIKTOK_ADS_API }) {
  async function get(path, params) {
    const url = new URL(base + path);
    for (const [k, v] of Object.entries(params)) if (v !== undefined) url.searchParams.set(k, typeof v === 'string' ? v : JSON.stringify(v));
    let res;
    try { res = await fetchImpl(url, { headers: { 'Access-Token': token, Accept: 'application/json' }, signal: AbortSignal.timeout(timeoutMs) }); } catch {
      throw new TikTokAdsError('Sem resposta da API do TikTok. Tente de novo em alguns minutos.');
    }
    const body = await res.json().catch(() => null);
    if (!res.ok || !body) throw new TikTokAdsError(`API do TikTok respondeu HTTP ${res.status}.`);
    if (body.code !== 0) throw new TikTokAdsError(`TikTok: ${String(body.message || 'erro').slice(0, 200)} (código ${body.code}).`, body.code);
    return body.data ?? {};
  }
  async function paginar(path, params) {
    const out = [];
    for (let page = 1; page <= 20; page++) {
      const data = await get(path, { ...params, page: String(page), page_size: '1000' });
      out.push(...(Array.isArray(data.list) ? data.list : []));
      if (!data.page_info || page >= Number(data.page_info.total_page || 1)) break;
    }
    return out;
  }
  return {
    advertiserId,
    /** Campanhas da conta: { id, nome, status }. */
    async campaigns() {
      const list = await paginar('/campaign/get/', { advertiser_id: advertiserId, fields: ['campaign_id', 'campaign_name', 'operation_status'] });
      return list.map((c) => ({ id: String(c.campaign_id ?? ''), nome: c.campaign_name ?? null, status: c.operation_status ?? null })).filter((c) => /^[0-9]{1,30}$/.test(c.id));
    },
    /** Relatório diário por campanha entre duas datas (AAAA-MM-DD, fuso da conta de anúncios). */
    async dailyReport(start, end) {
      const list = await paginar('/report/integrated/get/', {
        advertiser_id: advertiserId, report_type: 'BASIC', data_level: 'AUCTION_CAMPAIGN',
        dimensions: ['campaign_id', 'stat_time_day'], metrics: METRICS, start_date: start, end_date: end,
      });
      return list.map((r) => {
        const m = r.metrics ?? {}, d = r.dimensions ?? {};
        const n = (v) => { const x = Number(v); return Number.isFinite(x) && x > 0 ? x : 0; };
        return {
          campanhaId: String(d.campaign_id ?? ''), dia: String(d.stat_time_day ?? '').slice(0, 10),
          gastoCentavos: Math.round(n(m.spend) * 100), impressoes: Math.round(n(m.impressions)), cliques: Math.round(n(m.clicks)),
          conversoes: Math.round(n(m.conversion)), compras: Math.round(n(m.complete_payment)),
        };
      }).filter((r) => /^[0-9]{1,30}$/.test(r.campanhaId) && /^\d{4}-\d{2}-\d{2}$/.test(r.dia));
    },
  };
}

const ymd = (d) => d.toLocaleDateString('sv-SE', { timeZone: 'America/Sao_Paulo' });

/** Busca os últimos `dias` (padrão 30; a API limita o período por consulta) e grava o resumo no banco. */
export async function syncTikTokAds({ db, client, dias = 30, now = () => new Date() }) {
  const fim = now();
  const inicio = new Date(fim.getTime() - (Math.min(Math.max(dias, 1), 30) - 1) * 86_400_000);
  try {
    const [campanhas, linhas] = await Promise.all([client.campaigns(), client.dailyReport(ymd(inicio), ymd(fim))]);
    const info = new Map(campanhas.map((c) => [c.id, c]));
    await inTransaction(db, async (tx) => {
      await tx.query("DELETE FROM sports.ads_campanhas_dia WHERE plataforma = 'tiktok' AND dia BETWEEN $1 AND $2", [ymd(inicio), ymd(fim)]);
      for (const r of linhas) {
        if (!r.gastoCentavos && !r.impressoes && !r.cliques && !r.conversoes && !r.compras) continue;
        const c = info.get(r.campanhaId);
        await tx.query(`INSERT INTO sports.ads_campanhas_dia (plataforma, campanha_id, dia, campanha_nome, status, gasto_centavos, impressoes, cliques, conversoes, compras, atualizado_em)
          VALUES ('tiktok', $1, $2, $3, $4, $5, $6, $7, $8, $9, now())
          ON CONFLICT (plataforma, campanha_id, dia) DO UPDATE SET campanha_nome = excluded.campanha_nome, status = excluded.status,
            gasto_centavos = excluded.gasto_centavos, impressoes = excluded.impressoes, cliques = excluded.cliques,
            conversoes = excluded.conversoes, compras = excluded.compras, atualizado_em = now()`,
        [r.campanhaId, r.dia, c?.nome?.slice(0, 512) ?? null, c?.status?.slice(0, 60) ?? null, r.gastoCentavos, r.impressoes, r.cliques, r.conversoes, r.compras]);
      }
      // Nome e situação atualizados também nos dias anteriores (a campanha pode ter sido renomeada ou pausada).
      for (const c of campanhas) {
        await tx.query("UPDATE sports.ads_campanhas_dia SET campanha_nome = $2, status = $3 WHERE plataforma = 'tiktok' AND campanha_id = $1",
          [c.id, c.nome?.slice(0, 512) ?? null, c.status?.slice(0, 60) ?? null]);
      }
      await salvarSituacao(tx, true, `${linhas.length} linha(s) de ${ymd(inicio)} a ${ymd(fim)}.`, campanhas.length);
    });
    return { ok: true, campanhas: campanhas.length, linhas: linhas.length };
  } catch (error) {
    const mensagem = error instanceof TikTokAdsError ? error.message : 'Falha ao gravar as métricas do TikTok.';
    await salvarSituacao(db, false, mensagem, null).catch(() => {});
    return { ok: false, mensagem };
  }
}

async function salvarSituacao(db, ok, mensagem, campanhas) {
  await db.query(`INSERT INTO sports.ads_sincronizacao (plataforma, ok, mensagem, campanhas, sincronizado_em) VALUES ('tiktok', $1, $2, $3, now())
    ON CONFLICT (plataforma) DO UPDATE SET ok = excluded.ok, mensagem = excluded.mensagem, campanhas = coalesce(excluded.campanhas, sports.ads_sincronizacao.campanhas), sincronizado_em = now()`,
  [ok, String(mensagem).slice(0, 300), campanhas]);
}

/** Transação no pg.Pool (produção) ou no PGlite (testes). */
async function inTransaction(db, fn) {
  if (typeof db.connect === 'function') {
    const client = await db.connect();
    try {
      await client.query('BEGIN');
      const out = await fn(client);
      await client.query('COMMIT');
      return out;
    } catch (error) {
      await client.query('ROLLBACK').catch(() => {});
      throw error;
    } finally { client.release(); }
  }
  return db.transaction(fn);
}

const PERFIS = ['superadmin', 'store_admin', 'gerente', 'marketing'];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Rotas de sincronização:
 *  - POST /api/tiktok-ads/sincronizar — botão "Atualizar agora" do painel (token de sessão do Supabase + perfil de marketing).
 *  - GET  /api/cron/tiktok-ads        — agendamento diário da Vercel (cabeçalho Authorization: Bearer CRON_SECRET).
 */
export function createTikTokAdsRoutes({ db, client, auth, panelOrigins = [], cronSecret = '', express, log = console.error }) {
  const router = express.Router();
  let rodando = null; let ultima = 0;
  const sincronizar = () => {
    if (!rodando) rodando = syncTikTokAds({ db, client }).finally(() => { rodando = null; ultima = Date.now(); });
    return rodando;
  };
  const cors = (req, res) => {
    const origin = req.get('origin');
    if (origin && panelOrigins.includes(origin)) {
      res.set({ 'Access-Control-Allow-Origin': origin, 'Access-Control-Allow-Methods': 'POST', 'Access-Control-Allow-Headers': 'Authorization', 'Access-Control-Max-Age': '600', Vary: 'Origin' });
    }
    res.set('Cache-Control', 'no-store');
  };
  router.options('/api/tiktok-ads/sincronizar', (req, res) => { cors(req, res); res.status(204).end(); });
  router.post('/api/tiktok-ads/sincronizar', async (req, res) => {
    cors(req, res);
    const m = /^Bearer ([\w.-]{20,4000})$/.exec(req.get('authorization') ?? '');
    if (!m) return res.status(401).json({ ok: false, mensagem: 'Entre no painel novamente.' });
    try {
      const { data, error } = await auth.getUser(m[1]);
      if (error || !UUID.test(data?.user?.id ?? '')) return res.status(401).json({ ok: false, mensagem: 'Sessão expirada. Entre no painel novamente.' });
      const { rows: [adm] } = await db.query('SELECT role::text AS role FROM sports.admins WHERE subject_id = $1 AND active', [data.user.id]);
      if (!PERFIS.includes(adm?.role)) return res.status(403).json({ ok: false, mensagem: 'Seu perfil não pode atualizar as campanhas.' });
    } catch {
      return res.status(503).json({ ok: false, mensagem: 'Não foi possível conferir o acesso agora.' });
    }
    if (!rodando && Date.now() - ultima < 60_000) return res.json({ ok: true, mensagem: 'Atualizado há menos de 1 minuto.' });
    const r = await sincronizar();
    return res.status(r.ok ? 200 : 502).json(r.ok ? { ok: true, mensagem: `${r.campanhas} campanha(s) atualizada(s).` } : r);
  });
  router.get('/api/cron/tiktok-ads', async (req, res) => {
    res.set('Cache-Control', 'no-store');
    if (!cronSecret || req.get('authorization') !== 'Bearer ' + cronSecret) return res.status(401).end();
    const r = await sincronizar();
    if (!r.ok) log('tiktok-ads.cron', r.mensagem);
    return res.status(r.ok ? 200 : 502).json({ ok: r.ok });
  });
  return router;
}
