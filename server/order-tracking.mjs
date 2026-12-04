import express from 'express';

const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const orderPattern = /^[1-9][0-9]{0,18}$/;
const maxBigint = 9223372036854775807n;
const statuses = Object.freeze({
  posted: 'Postado',
  in_transit: 'Em trânsito',
  out_for_delivery: 'Saiu para entrega',
  delivery_attempted: 'Tentativa de entrega',
  delivered: 'Entregue',
  returning: 'Em devolução',
  returned: 'Devolvido',
  exception: 'Ocorrência na entrega',
});
const date = value => {
  if (!(value instanceof Date) && (typeof value !== 'string' || value.length < 10 || value.length > 48)) throw Error('Invalid tracking timestamp');
  const x = new Date(value);
  if (!Number.isFinite(x.getTime())) throw Error('Invalid tracking timestamp');
  return x.toISOString();
};
const unavailable = { error: 'Consulta de rastreio indisponível.' };
const unauthenticated = { error: 'Autenticação necessária.' };
const notFound = { error: 'Envio não encontrado.' };

/** This private database adapter expects migration 005 and an EXECUTE-only role. */
export function customerTrackingRepository(db) {
  if (typeof db?.query !== 'function') throw TypeError('Private tracking database adapter required.');
  return {
    async findOwnedShipment(subject, number) {
      const result = await db.query(
        'SELECT carrier, tracking_code, shipped_at, events FROM sports.lookup_customer_shipment($1::uuid, $2::bigint)',
        [subject, number],
      );
      return result.rows[0] ?? null;
    },
  };
}

function publicShipment(row, orderNumber) {
  if (typeof row.carrier !== 'string' || !/^[\p{L}\p{N} .&'()_-]{1,80}$/u.test(row.carrier) ||
      typeof row.tracking_code !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9-]{2,63}$/.test(row.tracking_code) ||
      !Array.isArray(row.events) || row.events.length > 50) throw Error('Invalid tracking response');
  const shippedAt = date(row.shipped_at);
  const events = row.events.map(item => {
    if (!item || typeof item.status !== 'string' || !Object.hasOwn(statuses,item.status)) throw Error('Invalid carrier status');
    return { status:item.status, label:statuses[item.status], occurredAt:date(item.occurred_at) };
  });
  return { orderNumber, carrier:row.carrier, trackingCode:row.tracking_code, shippedAt, events };
}

/**
 * Mount only with an actual JWT verifier, e.g. Supabase auth.getUser(token).
 * verifyAccessToken must return a subject UUID only for a verified, unexpired
 * access token accepted by the storefront's identity provider; never decode
 * unsigned JWT payloads or take subject identifiers from headers/body.
 * A provider outage may throw; invalid/expired tokens must return null.
 */
export function createCustomerTrackingRouter({ repository, verifyAccessToken } = {}) {
  if (typeof repository?.findOwnedShipment !== 'function' || typeof verifyAccessToken !== 'function') {
    throw TypeError('Tracking is disabled without a private repository and authentication verifier.');
  }
  const router = express.Router();
  const path = '/rastreio/consultar';
  const respond = (res, status, body) => res.status(status).json(body);
  const parse = express.json({ limit: '512b', strict:true });
  router.post(path,
    (req,res,next) => {
      res.set({
        'Cache-Control':'private, no-store',
        'Referrer-Policy':'no-referrer',
        'X-Content-Type-Options':'nosniff',
        'X-Robots-Tag':'noindex, nofollow',
        'Vary':'Authorization',
      });
      const authorization = req.get('authorization');
      // Only Bearer credentials explicitly supplied by the client. Cookies
      // and buyer email/CPF are not authentication mechanisms for this route.
      const token = typeof authorization === 'string' && authorization.length <= 4103
        ? /^Bearer ([A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)$/.exec(authorization)?.[1] : undefined;
      if (!token) return respond(res,401,unauthenticated);
      if (!req.is('application/json')) return respond(res,415,{error:'Envie uma solicitação JSON.'});
      res.locals.trackingAccessToken=token;
      return parse(req,res,err => err
        ? respond(res, err.status===413?413:400, {error:'Solicitação inválida.'}) : next());
    },
    async (req,res) => {
      const body=req.body, number=body?.orderNumber;
      if (!body || Object.keys(body).length!==1 || typeof number!=='string' || !orderPattern.test(number) || BigInt(number)>maxBigint) {
        return respond(res,400,{error:'Número do pedido inválido.'});
      }
      try {
        const subject=await verifyAccessToken(res.locals.trackingAccessToken);
        if (typeof subject!=='string' || !uuid.test(subject)) return respond(res,401,unauthenticated);
        const row=await repository.findOwnedShipment(subject,number);
        if (!row) return respond(res,404,notFound);
        return respond(res,200,publicShipment(row,number));
      } catch {
        // Do not log tokens, raw database rows, events, or personal data.
        return respond(res,503,unavailable);
      } finally {
        delete res.locals.trackingAccessToken;
      }
    });
  return router;
}
