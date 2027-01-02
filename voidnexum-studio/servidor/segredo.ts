import { spawn } from "node:child_process";

/** Cifra com a conta do Windows (DPAPI): copiado para outro computador ou usuário, o banco do estúdio não revela a chave. */
const dpapi = (metodo: "Protect" | "Unprotect", entrada: string) =>
  new Promise<string>((ok, falha) => {
    const ler =
      metodo === "Protect"
        ? "[Text.Encoding]::UTF8.GetBytes($t)"
        : "[Convert]::FromBase64String($t)";
    const escrever =
      metodo === "Protect"
        ? "[Convert]::ToBase64String($r)"
        : "[Text.Encoding]::UTF8.GetString($r)";
    // O segredo passa pela entrada do processo, nunca pela linha de comando.
    const p = spawn(
      "powershell.exe",
      [
        ...["-NoProfile", "-NonInteractive", "-Command"],
        `$ErrorActionPreference='Stop';Add-Type -AssemblyName System.Security;$t=[Console]::In.ReadToEnd().Trim();$r=[Security.Cryptography.ProtectedData]::${metodo}(${ler},$null,'CurrentUser');[Console]::Out.Write(${escrever})`,
      ],
      { windowsHide: true, stdio: ["pipe", "pipe", "ignore"] },
    );
    let saida = "";
    p.stdout.on("data", (d: Buffer) => (saida += d.toString("utf8")));
    p.on("error", () => falha(new Error("O Windows não protegeu a chave.")));
    p.on("close", (c) =>
      c === 0 && saida
        ? ok(saida)
        : falha(new Error("O Windows não protegeu a chave.")),
    );
    p.stdin.end(entrada);
  });

const WINDOWS = process.platform === "win32";
export const guardar = async (texto: string) =>
  WINDOWS
    ? `dpapi:${await dpapi("Protect", texto)}`
    : `base64:${Buffer.from(texto).toString("base64")}`;
export const abrir = async (guardado: string) => {
  const [tipo, valor] = guardado.split(":");
  return tipo === "dpapi"
    ? dpapi("Unprotect", valor)
    : Buffer.from(valor, "base64").toString("utf8");
};
