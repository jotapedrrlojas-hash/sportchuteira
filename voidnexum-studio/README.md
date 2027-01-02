# VOIDNEXUM Studio

Estúdio local de criativos em vídeo e imagem. Roda só neste computador, em http://localhost:3200.

## Abrir

Precisa do Node 24 ou mais novo.

```powershell
npm install
npm start
```

A primeira abertura leva cerca de um minuto: cataloga os takes e prepara o motor de vídeo.

## Fluxo

1. **Biblioteca**: importe vídeos, fotos e trilhas; organize por marca, modelo e tipo; crie cortes.
2. **Novo criativo**: escolha template e modelo.
3. **Editor**: takes, textos, oferta, CTA e duração, com prévia. Salva sozinho. Os preços começam vazios.
4. **Gerar variações**: combina ganchos, CTAs, take de abertura e ritmo.
5. **Catálogo**: produtos, fotos, numerações, preços e promoções lidos das páginas públicas da loja, só leitura. **Atualizar** confere o que mudou; **Ler tudo de novo** abre todos os produtos.
   - Peça com produto da loja só exporta se preço, disponibilidade e total da dupla baterem com a loja na hora. Sem acesso à loja, a exportação espera.
   - No vídeo, **Puxar preços da loja** preenche e confere 1, 2 e 3 pares. Preço digitado e foto da Biblioteca não são conferidos.
   - Atualizar o catálogo nunca altera imagens, vídeos ou arquivos já criados.
6. **Imagens**: oferta individual, cards dos craques, dupla e produto premium. PNG em 1080×1920 e 1080×1080, um a um ou em lote.
7. **Exportações**: progresso, erros, nova tentativa, aprovação e download em MP4 ou PNG.

Cada imagem guarda uma cópia do nome, do preço e do enquadramento do produto: mudanças posteriores não alteram peças antigas. O estúdio não exporta oferta sem preço nem dupla cujo total não seja menor que a soma dos pares. O lote dos craques nasce com os preços da loja naquele momento.

**Composições prontas** traz os vídeos da fábrica anterior, sem alteração.

## Painel da loja (Fábrica de Criativos)

As exportações aparecem no painel da loja, em Marketing › Fábrica de Criativos, com lote, prévia, formato, status e progresso. Lá dá para aprovar, rejeitar e baixar. A produção continua neste computador.

Para ativar, uma vez:

1. Rode `db/migrations/084_fabrica_criativos.sql` no SQL Editor do Supabase e publique o painel.
2. No painel, abra a Fábrica de Criativos, toque em **Conectar Studio** e copie o código.
3. No estúdio, abra **Exportações**, toque em **Não conectado à loja** e cole.

Como funciona:

- Quem chama é sempre o estúdio, por HTTPS, direto ao Supabase da loja. Nada deste computador fica aberto para a internet.
- A chave só dá acesso às peças deste estúdio. No Windows ela é guardada cifrada com a conta do usuário; na loja fica só o hash. Desconectar no painel corta o acesso na hora.
- Vão sozinhas as exportações feitas depois da conexão. As antigas têm **Enviar ao painel da loja**.
- Sem internet, o estúdio segue normal e envia depois. O painel mostra **Studio offline** após 90 segundos sem contato.
- Decisões valem dos dois lados. A do painel chega aqui em até 30 segundos.
- Limites: 50 MB por arquivo e 500 MB no total. Remover uma peça no painel libera o espaço e mantém o original aqui.

## Pastas

- `compartilhado/`: regras de montagem, templates e validação
- `src/legado/`: composições originais; `src/estudio/`: vídeo editável; `src/imagens/`: imagens
- `servidor/`: API, importação e fila; `painel/`: interface
- `fabrica/`: mídias da fábrica anterior. `fabrica/video/` não vai para o Git: em outro computador, copie essa pasta antes de abrir o estúdio. **Faça backup dela.**
- `dados/`: banco, mídias importadas e vídeos prontos. **Faça backup desta pasta.** Não vai para o Git. O que você exclui no painel fica em `dados/lixeira`.

A fila fica gravada em disco. Se o estúdio fechar no meio de um render, aquele vídeo recomeça do início na próxima abertura.

## Conferir o código

```powershell
npm run lint
npm test
```
