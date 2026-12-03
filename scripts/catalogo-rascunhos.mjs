import { readFile } from 'node:fs/promises';
import pg from 'pg';
import { importCatalogDrafts, planCatalogDrafts } from '../server/catalog-import.mjs';

async function run() {
  const [file, ...flags] = process.argv.slice(2);
  if (!file || flags.length > 1 || (flags.length && flags[0] !== '--importar-rascunhos')) {
    throw new Error('Uso: node scripts/catalogo-rascunhos.mjs arquivo.json [--importar-rascunhos]');
  }
  const data = await readFile(file, 'utf8');
  if (Buffer.byteLength(data) > 3_000_000) throw new Error('Arquivo de revisão muito grande.');
  const input = JSON.parse(data.replace(/^\uFEFF/, ''));
  const plan = planCatalogDrafts(input);
  console.log(JSON.stringify({rascunhos:plan.length,variacoes:plan.reduce((n,p)=>n+p.variants.length,0)}));
  if (!flags.length) { console.log('Conferência concluída. Nenhum dado gravado.'); return; }
  const { CATALOG_OPERATOR_DATABASE_URL, DATABASE_CA_PEM } = process.env;
  if (!CATALOG_OPERATOR_DATABASE_URL) throw new Error('Configure a credencial de operação no ambiente privado. Ela não é a credencial do aplicativo.');
  const url = new URL(CATALOG_OPERATOR_DATABASE_URL);
  for (const key of ['sslmode','sslcert','sslkey','sslrootcert','ssl','uselibpqcompat']) url.searchParams.delete(key);
  const client = new pg.Client({
    connectionString:url.toString(), connectionTimeoutMillis:8000, statement_timeout:15000,
    ssl:{ rejectUnauthorized:true, ...(DATABASE_CA_PEM ? {ca:DATABASE_CA_PEM.replaceAll('\\n','\n')} : {}) },
  });
  try {
    await client.connect();
    await importCatalogDrafts(client,input);
    console.log('Rascunhos gravados. Nenhum produto foi publicado.');
  } catch (e) {
    throw new Error('Não foi possível confirmar a importação (' + (/^[A-Z0-9_]+$/.test(e.code??'')?e.code:'sem código') + '). Confira o estado antes de repetir.');
  } finally { await client.end().catch(()=>{}); }
}
run().catch(e=>{
  console.error(e instanceof SyntaxError ? 'Arquivo JSON inválido.' : e instanceof TypeError ? 'Configuração inválida.' : e.message);
  process.exitCode=1;
});
