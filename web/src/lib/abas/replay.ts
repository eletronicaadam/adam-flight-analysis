/**
 * replay.ts — pacote da aba Replay 3D (porta de visualization/abas/replay.py)
 * para o painel replay_voo_web: posição local, atitude e eventos.
 */
import type { Log } from "../dataflash";
import { col, filtrarInstancia } from "../tabela";
import {
  DIVERGENCIA_ALTITUDE_M, amostrar, cortarJanela, divergenciaAltitude, gpsValido, lista, referenciasAltitude, segundos,
} from "../dadosVoo";
import { interpLR } from "../numerico";
import type { Ficha } from "../ficha";
import { aceleracaoGps, atitudeConfiavel } from "../analise/atitude";
import type { Mensagem } from "../dataflash";
import type { Evento } from "../analise/eventos";

const MAX_PONTOS_POSICAO = 4000;
const MAX_PONTOS_ATITUDE = 8000;
const MAX_PONTOS_FORCAS = 4000;
/** Massa usada quando a ficha não informa (kg). */
const MASSA_PADRAO_KG = 5.0;

/**
 * Dados para os vetores de força do replay, nos instantes do GPS:
 * aceleração (NED, m/s², derivada da velocidade do GPS e suavizada em ~1 s),
 * velocidade (NED, m/s) e potência elétrica (W, se o log mede corrente).
 * O replay decompõe m·(a − g) em sustentação (perpendicular à trajetória)
 * e tração − arrasto (ao longo dela); a tração vem de η·P/V.
 */
export function dadosForcas(dados: Log, origem: number, gps: Mensagem) {
  if (gps.n < 3) return null;
  const { t, acc, vel, rumo } = aceleracaoGps(gps, origem);
  const vd = gps.num.VZ ?? new Float64Array(gps.n);
  let potencia: Float64Array | null = null;
  const b0 = dados.BAT;
  if (b0 && b0.n && b0.num.Curr) {
    const bat = filtrarInstancia(b0, "Inst");
    const tb: number[] = [], p: number[] = [];
    const tu = col(bat, "TimeUS"), volt = col(bat, "Volt"), curr = col(bat, "Curr");
    for (let i = 0; i < bat.n; i++) {
      const x = volt[i] * curr[i];
      if (Number.isFinite(x)) { tb.push((tu[i] - origem) / 1e6); p.push(x); }
    }
    if (p.length >= 2) potencia = interpLR(t, tb, p);
  }
  const passo = Math.max(1, Math.ceil(gps.n / MAX_PONTOS_FORCAS));
  const idx: number[] = [];
  for (let i = 0; i < gps.n; i += passo) idx.push(i);
  if (idx[idx.length - 1] !== gps.n - 1) idx.push(gps.n - 1);
  const pick = (v: ArrayLike<number>, casas: number) => lista(idx.map((i) => v[i]), casas);
  return {
    t: pick(t, 3),
    an: pick(acc[0], 3), ae: pick(acc[1], 3), ad: pick(acc[2], 3),
    vn: pick(vel.map((v, i) => v * Math.cos(rumo[i])), 2), ve: pick(vel.map((v, i) => v * Math.sin(rumo[i])), 2), vd: pick(vd, 2),
    p: potencia ? pick(potencia, 0) : null,
  };
}

export interface EventoReplay { t: number; fim: number; titulo: string; gravidade: string }

/** Eventos graves do log inteiro para marcar na barra do replay. */
export function eventosParaReplay(eventos: Evento[]): EventoReplay[] {
  return eventos
    .filter((e) => (e.gravidade === "critico" || e.gravidade === "atencao") && e.inicio_s !== null
      // mensagens de pré-voo cobrem o log todo e poluiriam a barra
      && !e.codigo.startsWith("msg_"))
    .map((e) => ({ t: e.inicio_s!, fim: e.fim_s ?? e.inicio_s!, titulo: e.titulo, gravidade: e.gravidade }));
}

/** O barômetro discorda do GPS neste trecho? (então o padrão é a altura pelo GPS) */
export function barometroRuim(dados: Log, origem: number, inicio: number, fim: number): boolean {
  const div = divergenciaAltitude(cortarJanela(dados, inicio, fim, origem), origem, referenciasAltitude(dados, origem));
  return !!div && div.p95_m > DIVERGENCIA_ALTITUDE_M;
}

export function prepararReplay(dados: Log, origem: number, ficha: Ficha, inicio: number, fim: number,
                               fonteAltura: "GPS" | "barômetro", eventos: EventoReplay[]) {
  const janela = cortarJanela(dados, inicio, fim, origem, ["GPS", "BARO"]);
  const gps = gpsValido(janela);
  const payload: Record<string, unknown> = {
    inicio, fim, envergadura_m: ficha.envergadura_m || 2.0, pos: { t: [] }, att: null,
    fonte_atitude: "", fonte_altura: fonteAltura, eventos: [],
  };
  if (!gps) return payload;

  // Posição local (m) em relação ao primeiro ponto do trecho.
  const lat = col(gps, "Lat"), lng = col(gps, "Lng");
  const lat0 = lat[0], lng0 = lng[0];
  const norte = lat.map((x) => (x - lat0) * 111_320.0);
  const leste = lng.map((x) => (x - lng0) * 111_320.0 * Math.cos((lat0 * Math.PI) / 180));
  const tGps = segundos(gps, origem);
  const refs = referenciasAltitude(dados, origem);
  let altura: Float64Array;
  if (fonteAltura === "barômetro" && janela.BARO && refs.BARO !== null) {
    const baro = filtrarInstancia(janela.BARO, "I");
    const ref = refs.BARO;
    altura = interpLR(tGps, segundos(baro, origem), col(baro, "Alt").map((a) => a - ref));
  } else {
    const ref = refs.GPS ?? col(gps, "Alt")[0];
    altura = col(gps, "Alt").map((a) => a - ref);
  }
  const passo = Math.max(1, Math.ceil(gps.n / MAX_PONTOS_POSICAO));
  const s = new Set<number>();
  for (let i = 0; i < gps.n; i += passo) s.add(i);
  s.add(gps.n - 1);
  const colunas: Record<string, ArrayLike<number>> = { e: leste, n: norte, u: altura, v: col(gps, "Spd") };
  if (gps.num.GCrs) colunas.rumo = gps.num.GCrs;
  const { tSel, sel } = amostrar(tGps, Int32Array.from(s).sort(), colunas);
  payload.pos = { t: lista(tSel, 3), ...Object.fromEntries(Object.entries(sel).map(([k, v]) => [k, lista(v, 2)])) };

  const [atitude, fonte] = atitudeConfiavel(dados, ficha, origem, inicio, fim);
  payload.fonte_atitude = fonte;
  if (atitude) {
    const idx: number[] = [];
    for (let i = 0; i < atitude.t.length; i++) if (atitude.t[i] >= inicio && atitude.t[i] <= fim) idx.push(i);
    const p = Math.max(1, Math.ceil(idx.length / MAX_PONTOS_ATITUDE));
    const esc = idx.filter((_, k) => k % p === 0);
    const pick = (v: Float64Array) => esc.map((i) => v[i]);
    payload.att = { t: lista(pick(atitude.t), 3), roll: lista(pick(atitude.Roll), 1), pitch: lista(pick(atitude.Pitch), 1),
      yaw: lista(pick(atitude.Yaw), 1) };
  }
  payload.eventos = eventos.filter((e) => inicio <= e.t && e.t <= fim);
  payload.massa_kg = ficha.massa_decolagem_kg || ficha.massa_vazio_kg || MASSA_PADRAO_KG;
  payload.massa_da_ficha = !!(ficha.massa_decolagem_kg || ficha.massa_vazio_kg);
  payload.forcas = dadosForcas(dados, origem, gps);
  return payload;
}
