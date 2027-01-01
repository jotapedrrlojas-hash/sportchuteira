import "@fontsource-variable/geist";
import "./estilo.css";
import { Component } from "react";
import type { ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App.tsx";

// As composições da fábrica usam staticFile(): aqui ele aponta para a pasta servida.
(window as unknown as { remotion_staticBase: string }).remotion_staticBase =
  "/fabrica";

/** Uma falha de tela mostra o erro e um caminho de volta, nunca uma página vazia. */
class Protecao extends Component<{ children: ReactNode }, { erro: string }> {
  state = { erro: "" };
  static getDerivedStateFromError(e: unknown) {
    return { erro: e instanceof Error ? e.message : String(e) };
  }
  render() {
    if (!this.state.erro) return this.props.children;
    return (
      <div className="abrindo" role="alert">
        <p>O painel encontrou um erro. Seus vídeos e a fila estão salvos.</p>
        <small>{this.state.erro}</small>
        <button className="principal" onClick={() => location.reload()}>
          Recarregar
        </button>
      </div>
    );
  }
}

createRoot(document.getElementById("raiz")!).render(
  <Protecao>
    <App />
  </Protecao>,
);
