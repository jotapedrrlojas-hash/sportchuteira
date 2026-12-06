import test from 'node:test';
import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { PGlite } from '@electric-sql/pglite';

// Simula o Storage do Supabase (storage.objects com RLS) para testar a regra de upload do painel.
test('panel image upload: active vitrine admins can upload to banners/, nobody else and no other folder', async (t) => {
  const db = new PGlite();
  t.after(() => db.close());
  await db.exec(`create role anon; create role authenticated; create schema auth;
    create function auth.uid() returns uuid language sql as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
    create schema storage; create table storage.objects (bucket_id text, name text); alter table storage.objects enable row level security;
    grant usage on schema storage to authenticated; grant insert, select on storage.objects to authenticated;
    create function storage.foldername(name text) returns text[] language sql as $$ select string_to_array(name, '/') $$;`);
  const dir = new URL('../db/migrations/', import.meta.url);
  for (const n of (await readdir(dir)).filter((s) => s.endsWith('.sql')).sort()) await db.exec(await readFile(new URL(n, dir), 'utf8'));
  const admin = randomUUID(), marketing = randomUUID(), estoque = randomUUID(), inativo = randomUUID();
  await db.query("insert into sports.admins (subject_id, role) values ($1, 'superadmin'), ($2, 'marketing'), ($3, 'estoque')", [admin, marketing, estoque]);
  await db.query("insert into sports.admins (subject_id, role, active) values ($1, 'superadmin', false)", [inativo]);
  const envia = async (who, name) => {
    await db.exec('reset role');
    await db.query("select set_config('request.jwt.claim.sub', $1, false)", [who]);
    await db.exec('set role authenticated');
    try { await db.query("insert into storage.objects values ('produtos', $1)", [name]); return true; }
    catch { return false; } finally { await db.exec('reset role'); }
  };
  assert.equal(await envia(admin, 'banners/capa.webp'), true);
  assert.equal(await envia(marketing, 'avaliacoes/foto.jpg'), true);
  assert.equal(await envia(admin, 'outra/capa.webp'), false);
  assert.equal(await envia(estoque, 'banners/capa.webp'), false);
  assert.equal(await envia(inativo, 'banners/capa.webp'), false);
  assert.equal(await envia(randomUUID(), 'banners/capa.webp'), false);
});
