const path = '/api/meta-ads/sincronizar';
const id = /^\d{1,30}$/;
class MetaError extends Error {}

async function insights(env, fetchImpl, now) {
  const account = (env.META_ADS_ACCOUNT_ID || '').replace(/^act_/, '');
  const version = env.META_ADS_GRAPH_VERSION || 'v27.0';
  const token = env.META_ADS_ACCESS_TOKEN;
  if (!token || !id.test(account) || !/^v\d+\.0$/.test(version)) throw new MetaError('Confira a configuração da Meta no servidor.');
  async function get(endpoint, params) {
    const url = new URL(`https://graph.facebook.com/${version}/act_${account}${endpoint}`);
    url.search = new URLSearchParams(params);
    const res = await fetchImpl(url, { headers: { Authorization: 'Bearer ' + token }, redirect: 'error', signal: AbortSignal.timeout(15000) });
    const body = await res.json();
    const code = body.error?.code;
    if ([190, 102].includes(code) || res.status === 401) throw new MetaError('Token da Meta inválido ou expirado.');
    if ([4, 17, 32, 613, 80000, 80004].includes(code) || res.status === 429) throw new MetaError('Limite da Meta atingido. Tente mais tarde.');
    if ([10, 200, 294].includes(code) || res.status === 403) throw new MetaError('Confira ads_read e acesso à conta Meta.');
    if (!res.ok || body.error) throw new MetaError('Falha na consulta à Meta. Confira conta e versão.');
    return body;
  }
  const { currency, timezone_name: zone, account_id } = await get('', { fields: 'account_id,currency,timezone_name' });
  if (account_id !== account || !/^[A-Z]{3}$/.test(currency) || !zone) throw new Error();
  const until = now.toLocaleDateString('sv-SE', { timeZone: zone });
  const since = new Date(Date.parse(until) - 29 * 86400000).toISOString().slice(0, 10);
  const params = { level: 'campaign', time_increment: '1', time_range: JSON.stringify({ since, until }),
    fields: 'campaign_id,campaign_name,date_start,date_stop,spend,impressions,clicks,actions', limit: '500' };
  const rows = new Map();
  const cursors = new Set();
  while (true) {
    const page = await get('/insights', params);
    if (!Array.isArray(page.data)) throw new Error();
    for (const r of page.data) {
      const purchases = r.actions?.find(a => a.action_type === 'purchase')?.value ?? '0';
      if (typeof r.campaign_id !== 'string' || !id.test(r.campaign_id) || !r.campaign_name ||
          !/^\d{4}-\d\d-\d\d$/.test(r.date_start) || r.date_stop !== r.date_start || r.date_start < since || r.date_start > until ||
          !/^\d+(\.\d+)?$/.test(r.spend) || ![r.impressions, r.clicks, purchases].every(n => /^\d+$/.test(n))) throw new Error();
      rows.set(r.campaign_id + ':' + r.date_start, { ...r, purchases });
    }
    if (!page.paging?.next) break;
    const after = page.paging.cursors?.after;
    if (!after || cursors.has(after)) throw new Error();
    cursors.add(after);
    params.after = after;
  }
  return { account, currency, zone, rows: [...rows.values()], since, until };
}

export async function syncMeta({ db, env, fetchImpl = fetch, now = new Date() }) {
  try {
    const { account, currency, zone, rows, since, until } = await insights(env, fetchImpl, now);
    const mensagem = `${rows.length} registro(s) · ${since} a ${until} · ${currency} · ${zone}`;
    await db.query(`with gravados as (
      insert into sports.meta_campanhas_dia
        (plataforma, conta, campanha_id, dia, campanha_nome, moeda, fuso, gasto, impressoes, cliques, compras)
      select 'meta', $1, campaign_id, date_start, campaign_name, $2, $3, spend, impressions, clicks, purchases
      from jsonb_to_recordset($4::jsonb) as r(campaign_id text, date_start date, campaign_name text,
        spend numeric, impressions bigint, clicks bigint, purchases bigint)
      on conflict (plataforma, conta, campanha_id, dia) do update set
        campanha_nome=excluded.campanha_nome, gasto=excluded.gasto, impressoes=excluded.impressoes,
        cliques=excluded.cliques, compras=excluded.compras, moeda=excluded.moeda, fuso=excluded.fuso
    ) insert into sports.meta_sync(singleton, ok, mensagem) values(true,true,$5)
      on conflict(singleton) do update set sincronizado_em=now(), ok=true, mensagem=excluded.mensagem`,
    [account, currency, zone, JSON.stringify(rows), mensagem]);
    return { ok: true, mensagem };
  } catch (e) {
    const mensagem = e instanceof MetaError ? e.message : 'Falha ao importar Meta. Confira a conexão e a migração 069.';
    await db.query(`insert into sports.meta_sync(singleton, ok, mensagem) values(true,false,$1)
      on conflict(singleton) do update set sincronizado_em=now(), ok=false, mensagem=excluded.mensagem`, [mensagem]).catch(() => {});
    return { ok: false, mensagem };
  }
}

export function metaRoutes({ db, env, express, auth, panelOrigins }) {
  const router = express.Router();
  let running;
  function cors(req, res) {
    const origin = req.get('origin');
    if (origin && panelOrigins.includes(origin)) res.set({ 'Access-Control-Allow-Origin': origin,
      'Access-Control-Allow-Methods': 'POST', 'Access-Control-Allow-Headers': 'Authorization', Vary: 'Origin' });
    res.set('Cache-Control', 'no-store');
  }
  router.options(path, (req, res) => { cors(req, res); res.status(204).end(); });
  router.post(path, async (req, res) => {
    cors(req, res);
    const token = /^Bearer ([\w.-]{20,4000})$/.exec(req.get('authorization') || '');
    if (!token) return res.sendStatus(401);
    try {
      const { data, error } = await auth.getUser(token[1]);
      if (error || !data?.user?.id) return res.sendStatus(401);
      const { rows } = await db.query('select role::text from sports.admins where active and subject_id=$1', [data.user.id]);
      if (!['superadmin', 'store_admin', 'gerente', 'marketing'].includes(rows[0]?.role)) return res.sendStatus(403);
      running ??= syncMeta({ db, env }).finally(() => { running = null; });
      const result = await running;
      return res.status(result.ok ? 200 : 502).json(result);
    } catch { return res.sendStatus(503); }
  });
  return router;
}
