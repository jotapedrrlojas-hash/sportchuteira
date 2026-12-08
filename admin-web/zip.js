// Leitura de arquivos ZIP no próprio navegador (sem bibliotecas): lê o diretório central e descompacta cada
// arquivo sob demanda com DecompressionStream. Suporta ZIP comum (armazenado ou "deflate"), até 4 GB, sem senha.

const u16 = (v, o) => v.getUint16(o, true);
const u32 = (v, o) => v.getUint32(o, true);

/** Lista os arquivos de um ZIP. Cada item: { caminho, tamanho, abrir() → Promise<Blob> }. */
export async function lerZip(arquivo) {
  const total = arquivo.size;
  // Fim do diretório central: últimos 22 bytes + comentário (até 64 KB).
  const cauda = new DataView(await arquivo.slice(Math.max(0, total - 65557)).arrayBuffer());
  let fim = -1;
  for (let i = cauda.byteLength - 22; i >= 0; i--) if (u32(cauda, i) === 0x06054b50) { fim = i; break; }
  if (fim < 0) throw Error(`"${arquivo.name}" não é um ZIP válido.`);
  const quantos = u16(cauda, fim + 10), tamanhoDir = u32(cauda, fim + 12), inicioDir = u32(cauda, fim + 16);
  if (inicioDir === 0xffffffff || quantos === 0xffff) throw Error(`"${arquivo.name}" é grande demais (ZIP64). Divida em ZIPs menores.`);
  const dir = new DataView(await arquivo.slice(inicioDir, inicioDir + tamanhoDir).arrayBuffer());
  const utf8 = new TextDecoder('utf-8'), latin = new TextDecoder('latin1');
  const itens = [];
  for (let o = 0, n = 0; n < quantos; n++) {
    if (u32(dir, o) !== 0x02014b50) throw Error(`"${arquivo.name}" está corrompido.`);
    const flags = u16(dir, o + 8), metodo = u16(dir, o + 10), comprimido = u32(dir, o + 20), tamanho = u32(dir, o + 24);
    const nl = u16(dir, o + 28), xl = u16(dir, o + 30), cl = u16(dir, o + 32), local = u32(dir, o + 42);
    const bytes = new Uint8Array(dir.buffer, dir.byteOffset + o + 46, nl);
    const caminho = ((flags & 0x800) ? utf8 : latin).decode(bytes).replace(/\\/g, '/');
    o += 46 + nl + xl + cl;
    if (caminho.endsWith('/')) continue;
    itens.push({
      caminho, tamanho,
      async abrir() {
        if (flags & 1) throw Error(`"${caminho}" está protegido por senha.`);
        if (metodo !== 0 && metodo !== 8) throw Error(`"${caminho}" usa uma compressão não suportada.`);
        const cab = new DataView(await arquivo.slice(local, local + 30).arrayBuffer());
        if (u32(cab, 0) !== 0x04034b50) throw Error(`"${arquivo.name}" está corrompido.`);
        const inicio = local + 30 + u16(cab, 26) + u16(cab, 28);
        const dados = arquivo.slice(inicio, inicio + comprimido);
        if (metodo === 0) return dados;
        return new Response(dados.stream().pipeThrough(new DecompressionStream('deflate-raw'))).blob();
      },
    });
  }
  return itens;
}
