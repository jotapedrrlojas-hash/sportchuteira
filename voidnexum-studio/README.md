# VOIDNEXUM Studio

Estúdio local de criativos em vídeo. Roda só neste computador, em http://localhost:3200.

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
5. **Fila e vídeos**: progresso, erros, nova tentativa, aprovação e download em MP4.

**Composições prontas** traz os vídeos da fábrica anterior, sem alteração.

## Pastas

- `compartilhado/`: regras de montagem, templates e validação
- `src/legado/`: composições originais; `src/estudio/`: composição editável
- `servidor/`: API, importação e fila; `painel/`: interface
- `fabrica/`: mídias da fábrica anterior. `fabrica/video/` não vai para o Git: em outro computador, copie essa pasta antes de abrir o estúdio. **Faça backup dela.**
- `dados/`: banco, mídias importadas e vídeos prontos. **Faça backup desta pasta.** Não vai para o Git. O que você exclui no painel fica em `dados/lixeira`.

A fila fica gravada em disco. Se o estúdio fechar no meio de um render, aquele vídeo recomeça do início na próxima abertura.

## Conferir o código

```powershell
npm run lint
npm test
```
