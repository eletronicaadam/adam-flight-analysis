/**
 * Espectrograma da vibração (aba Vibração): frequência × tempo com a
 * amplitude em cores, por eixo ou com os três somados, o trecho em voo
 * marcado e a frequência dominante de cada instante (opcional).
 */
import { useMemo, useState } from "react";
import type { EixoEspectro, EspectrogramaVisual } from "../lib/analise/espectro";
import { fmt, mmss } from "../formato";
import { Grafico } from "./Grafico";

const EIXOS: [EixoEspectro, string][] = [["total", "Os 3 eixos"], ["X", "X"], ["Y", "Y"], ["Z", "Z"]];

/** Marcas de tempo "bonitas" (mm:ss) para o eixo x. */
function marcasDeTempo(ini: number, fim: number) {
  const alvo = (fim - ini) / 7;
  const passo = [1, 2, 5, 10, 15, 20, 30, 60, 120, 300, 600].find((p) => p >= alvo) ?? 600;
  const vals: number[] = [];
  for (let v = Math.ceil(ini / passo) * passo; v <= fim; v += passo) vals.push(v);
  return { tickvals: vals, ticktext: vals.map((v) => mmss(v).replace(/\.0$/, "")) };
}

/** Escala "Inferno" (preto → roxo → laranja → amarelo): boa no tema claro e no escuro. */
const INFERNO = [
  [0, "#000004"], [0.1, "#160b39"], [0.2, "#420a68"], [0.3, "#6a176e"], [0.4, "#932667"],
  [0.5, "#bc3754"], [0.6, "#dd513a"], [0.7, "#f37819"], [0.8, "#fca50a"], [0.9, "#f6d746"], [1, "#fcffa4"],
];

/** A cor é em dB (0 dB = 1 m/s²), mas os rótulos mostram a amplitude em m/s². */
function marcasDeCor([zmin, zmax]: [number, number]) {
  const vals: number[] = [];
  for (let v = Math.ceil(zmin / 10) * 10; v <= zmax; v += 10) vals.push(v);
  return { tickvals: vals, ticktext: vals.map((v) => (10 ** (v / 20)).toLocaleString("pt-BR", { maximumSignificantDigits: 2 })) };
}

export function Espectrograma({ g, voos }: { g: EspectrogramaVisual; voos: [number, number][] }) {
  const [eixo, setEixo] = useState<EixoEspectro>("total");
  const [dominante, setDominante] = useState(false);

  const dados = useMemo(() => {
    const t = Array.from(g.t);
    const traces: Record<string, unknown>[] = [{
      type: "heatmap", x: t, y: Array.from(g.freq), z: g.db[eixo].map((l) => Array.from(l)),
      zmin: g.escala[eixo][0], zmax: g.escala[eixo][1], zsmooth: "best", colorscale: INFERNO,
      colorbar: { title: { text: "m/s²", side: "top" }, thickness: 12, ...marcasDeCor(g.escala[eixo]) },
      hovertemplate: "%{x:.1f} s · %{y:.1f} Hz<br>%{z:.0f} dB (0 dB = 1 m/s²)<extra></extra>",
    }];
    if (dominante) {
      traces.push({
        type: "scatter", mode: "markers", name: "frequência dominante", x: t,
        y: Array.from(g.dominante, (f) => (Number.isNaN(f) ? null : f)),
        marker: { size: 4, color: "#4fd1ff", line: { width: 0 } }, hovertemplate: "dominante %{y:.1f} Hz<extra></extra>",
      });
    }
    return traces;
  }, [g, eixo, dominante]);

  const layout = useMemo(() => {
    const ini = g.t[0], fim = g.t[g.t.length - 1];
    // faixa no topo marcando o trecho em movimento/voo
    const shapes = voos.flatMap(([a, b]) => [
      { type: "rect", xref: "x", yref: "paper", x0: a, x1: b, y0: 1.01, y1: 1.05, fillcolor: "#2ca02c", line: { width: 0 } },
      ...[a, b].map((x) => ({ type: "line", xref: "x", yref: "paper", x0: x, x1: x, y0: 0, y1: 1,
        line: { color: "rgba(255,255,255,0.55)", width: 1, dash: "dot" } })),
    ]);
    const annotations = voos.map(([a, b]) => ({ x: (a + b) / 2, y: 1.055, yanchor: "bottom", xref: "x", yref: "paper",
      text: "em voo", showarrow: false, font: { size: 11 } }));
    return {
      // espaço no topo para a faixa "em voo" e o rótulo dela (senão invadem os controles acima)
      margin: { l: 55, r: 10, t: voos.length ? 44 : 14, b: 45 },
      showlegend: false,
      xaxis: { title: { text: "tempo (mm:ss)" }, range: [ini, fim], ...marcasDeTempo(ini, fim), showgrid: false },
      yaxis: { title: { text: "frequência (Hz)" }, range: [g.freq[0], g.freq[g.freq.length - 1]], showgrid: false },
      shapes, annotations,
    };
  }, [g, voos]);

  return (
    <section>
      <div className="controles">
        <div className="controles" role="radiogroup" aria-label="Eixo do acelerômetro">
          <span className="nota">Eixo:</span>
          {EIXOS.map(([v, nome]) => (
            <label key={v} className="opcao">
              <input type="radio" name="espectrograma-eixo" checked={eixo === v} onChange={() => setEixo(v)} />{nome}
            </label>
          ))}
        </div>
        <label className="opcao" title="Maior pico acima de 2 Hz em cada instante, quando ele se destaca do resto">
          <input type="checkbox" checked={dominante} onChange={(e) => setDominante(e.target.checked)} />
          Marcar a frequência dominante
        </label>
      </div>
      <Grafico titulo="Espectrograma da vibração" altura={380} dados={dados} layout={layout} />
      <p className="nota">
        Cada coluna é o espectro de {fmt(g.janelaS, 1)} s de dados (um a cada {fmt(g.passoS, 2)} s); cores mais claras =
        vibração mais forte naquela frequência (escala logarítmica: cada marca da legenda é ~3× a anterior).
        <b> Faixa horizontal</b> que aparece com o motor ligado = vibração do
        motor/hélice (se ela sobe junto com a aceleração, acompanha a rotação). <b>Risco vertical</b> = choque
        (toque, pouso, impacto). Só aparecem frequências até {fmt(g.freq[g.freq.length - 1], 0)} Hz (metade da taxa da IMU).
      </p>
    </section>
  );
}
