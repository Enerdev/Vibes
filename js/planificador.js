// "¿Cómo llego?" — combina caminata, combis (directo o con transbordo), taxi y mototaxi.
import { TARIFAS, VELOCIDADES } from '../data/puno.js';
import { distancia } from './geo.js';
import { recorrido } from './red.js';

const MAX_CAMINATA = 900;     // m hasta / desde un paradero
const MAX_TRANSBORDO = 300;   // m entre paraderos para cambiar de línea
const FACTOR_CALLE = 1.3;     // distancia por calles ≈ línea recta × 1.3
const mPorMin = (kmh) => (kmh * 1000) / 60;

const caminar = (m) => (m * FACTOR_CALLE) / mPorMin(VELOCIDADES.caminar);
const redondear = (s) => Math.round(s * 2) / 2;

/** Paraderos de la ruta a distancia caminable de un punto: [{ idx, d }]. */
function paradasCerca(ruta, p, max = MAX_CAMINATA) {
  const res = [];
  ruta.paradas.forEach((s, idx) => {
    const d = distancia(s.pos, p);
    if (d <= max) res.push({ idx, d });
  });
  return res;
}

/** Viaje en combi del paradero i al j, siempre en el sentido de la ruta. */
function viaje(ruta, i, j) {
  const r = recorrido(ruta, i, j);
  return r && { m: r.m, min: r.m / mPorMin(VELOCIDADES.combi), linea: r.linea, paradas: r.paradas };
}

/**
 * @param {object} o  { origen:[lat,lng], destino:[lat,lng], rutas, flota, estudiante }
 * @returns lista de opciones ordenadas por tiempo total
 */
export function planificar({ origen, destino, rutas, flota, estudiante }) {
  const opciones = [];
  const recta = distancia(origen, destino);
  const pasaje = estudiante ? TARIFAS.combiEstudiante : TARIFAS.combiUrbana;
  const espera = (ruta, idx) => {
    const eta = flota?.eta(ruta, idx);
    return Number.isFinite(eta) ? eta : ruta.frecuencia / 2;
  };

  // 1) A pie
  if (recta <= 2000) {
    opciones.push({
      tipo: 'pie', titulo: 'Caminando', minutos: caminar(recta), costo: 0,
      pasos: [{ modo: 'pie', min: caminar(recta) }],
      dibujo: [{ modo: 'pie', linea: [origen, destino] }],
      detalle: [`Camina ${Math.round(recta * FACTOR_CALLE)} m aprox.`],
    });
  }

  // 2) Combi directa: el mejor par subida/bajada que respete el sentido de la combi
  for (const r of rutas) {
    const A = paradasCerca(r, origen), B = paradasCerca(r, destino);
    let mejor = null;
    for (const a of A) {
      for (const b of B) {
        const v = viaje(r, a.idx, b.idx);
        if (!v) continue;
        const w = espera(r, a.idx);
        const total = caminar(a.d) + w + v.min + caminar(b.d);
        if (!mejor || total < mejor.total) mejor = { a, b, v, w, total };
      }
    }
    if (!mejor) continue;
    const { a, b, v, w, total } = mejor;
    opciones.push({
      tipo: 'combi', titulo: `Combi ${r.id}`, minutos: total, costo: pasaje, lineas: [r],
      pasos: [
        { modo: 'pie', min: caminar(a.d) },
        { modo: 'combi', ruta: r, min: v.min },
        { modo: 'pie', min: caminar(b.d) },
      ],
      dibujo: [
        { modo: 'pie', linea: [origen, r.paradas[a.idx].pos] },
        { modo: 'combi', color: r.color, linea: v.linea },
        { modo: 'pie', linea: [r.paradas[b.idx].pos, destino] },
      ],
      detalle: [
        `Camina a <b>${r.paradas[a.idx].nombre}</b> (${Math.round(caminar(a.d))} min)`,
        `Toma la <b>${r.nombre}</b> · próxima en ~${Math.max(1, Math.round(w))} min`,
        `Baja en <b>${r.paradas[b.idx].nombre}</b> (${v.paradas} paradas)`,
        `Camina ${Math.round(caminar(b.d))} min hasta tu destino`,
      ],
    });
  }

  // 3) Combi con un transbordo
  // Para cada línea: mejor forma de llegar a cada paradero desde el origen (subida)
  // y mejor forma de ir de cada paradero al destino (bajada), respetando el sentido.
  const llegar = new Map(), salir = new Map();
  for (const r of rutas) {
    const A = paradasCerca(r, origen), B = paradasCerca(r, destino);
    if (A.length) {
      llegar.set(r, r.paradas.map((_, i) => {
        let m = null;
        for (const a of A) {
          const v = viaje(r, a.idx, i);
          if (!v) continue;
          const t = caminar(a.d) + espera(r, a.idx) + v.min;
          if (!m || t < m.t) m = { t, a, v };
        }
        return m;
      }));
    }
    if (B.length) {
      salir.set(r, r.paradas.map((_, j) => {
        let m = null;
        for (const b of B) {
          const v = viaje(r, j, b.idx);
          if (!v) continue;
          const t = v.min + caminar(b.d);
          if (!m || t < m.t) m = { t, b, v };
        }
        return m;
      }));
    }
  }
  for (const [r1, L1] of llegar) {
    for (const [r2, S2] of salir) {
      if (r1 === r2) continue;
      let mejor = null;
      r1.paradas.forEach((s1, i) => {
        const x = L1[i];
        if (!x) return;
        r2.paradas.forEach((s2, j) => {
          const y = S2[j];
          if (!y) return;
          const dt = distancia(s1.pos, s2.pos);
          if (dt > MAX_TRANSBORDO) return;
          const total = x.t + caminar(dt) + espera(r2, j) + y.t;
          if (!mejor || total < mejor.total) mejor = { i, j, dt, x, y, total };
        });
      });
      if (!mejor) continue;
      const { i, j, dt, x, y, total } = mejor;
      opciones.push({
        tipo: 'transbordo', titulo: `${r1.id} + ${r2.id}`, minutos: total, costo: pasaje * 2, lineas: [r1, r2],
        pasos: [
          { modo: 'pie', min: caminar(x.a.d) },
          { modo: 'combi', ruta: r1, min: x.v.min },
          { modo: 'combi', ruta: r2, min: y.v.min },
          { modo: 'pie', min: caminar(y.b.d) },
        ],
        dibujo: [
          { modo: 'pie', linea: [origen, r1.paradas[x.a.idx].pos] },
          { modo: 'combi', color: r1.color, linea: x.v.linea },
          { modo: 'pie', linea: [r1.paradas[i].pos, r2.paradas[j].pos] },
          { modo: 'combi', color: r2.color, linea: y.v.linea },
          { modo: 'pie', linea: [r2.paradas[y.b.idx].pos, destino] },
        ],
        detalle: [
          `Camina a <b>${r1.paradas[x.a.idx].nombre}</b> y toma la <b>${r1.id}</b>`,
          `Baja en <b>${r1.paradas[i].nombre}</b>${dt > 20 ? `, camina ${Math.round(caminar(dt))} min` : ''} y toma la <b>${r2.id}</b> en <b>${r2.paradas[j].nombre}</b>`,
          `Baja en <b>${r2.paradas[y.b.idx].nombre}</b> y camina ${Math.round(caminar(y.b.d))} min`,
        ],
      });
    }
  }

  // 4) Taxi
  const km = (recta * FACTOR_CALLE) / 1000;
  if (recta > 300) {
    opciones.push({
      tipo: 'taxi', titulo: 'Taxi', minutos: 4 + (km / VELOCIDADES.taxi) * 60,
      costo: redondear(Math.max(TARIFAS.taxiBase, 3 + km * TARIFAS.taxiPorKm)),
      pasos: [{ modo: 'taxi', min: (km / VELOCIDADES.taxi) * 60 }],
      dibujo: [{ modo: 'taxi', linea: [origen, destino] }],
      detalle: [`~${km.toFixed(1)} km · incluye ~4 min de espera`, 'Acuerda el precio antes de subir'],
    });
  }

  // 5) Mototaxi (trayectos cortos)
  if (recta > 300 && recta < 3500) {
    opciones.push({
      tipo: 'mototaxi', titulo: 'Mototaxi', minutos: 3 + (km / VELOCIDADES.mototaxi) * 60,
      costo: redondear(Math.max(TARIFAS.mototaxiBase, 1 + km * TARIFAS.mototaxiPorKm)),
      pasos: [{ modo: 'mototaxi', min: (km / VELOCIDADES.mototaxi) * 60 }],
      dibujo: [{ modo: 'mototaxi', linea: [origen, destino] }],
      detalle: ['Ideal para tramos cortos y calles sin combi'],
    });
  }

  // Ordenar, quitar transbordos peores que una combi directa y limitar
  opciones.sort((x, y) => x.minutos - y.minutos);
  const mejorDirecta = opciones.find((o) => o.tipo === 'combi');
  const filtradas = opciones.filter((o) =>
    o.tipo !== 'transbordo' || !mejorDirecta || o.minutos < mejorDirecta.minutos - 3);
  let combis = 0;
  const final = filtradas.filter((o) => {
    if (o.tipo === 'combi' || o.tipo === 'transbordo') return ++combis <= 3;
    return true;
  });

  // Etiquetas
  const rapida = final[0];
  if (rapida) rapida.etiqueta = 'Más rápida';
  const conCosto = final.filter((o) => o.costo > 0 && o.tipo !== 'pie');
  const barata = conCosto.sort((x, y) => x.costo - y.costo || x.minutos - y.minutos)[0];
  if (barata && barata !== rapida) barata.etiqueta = 'Más económica';
  return final;
}
