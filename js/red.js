// Construye la red de transporte: rutas con su trazo, paradas y distancias.
import { LUGARES, RUTAS } from '../data/puno.js';
import { distancia, acumuladas, subtramo } from './geo.js';

// Lugares conocidos + paraderos de las rutas oficiales (las rutas traen sus
// paraderos como objetos { id, nombre, pos }; los ids se comparten entre
// líneas que pasan por la misma intersección, lo que permite transbordos).
export const lugarPorId = Object.fromEntries(LUGARES.map((l) => [l.id, l]));
for (const r of RUTAS) {
  for (const p of r.paradas) {
    if (typeof p === 'object' && !lugarPorId[p.id]) lugarPorId[p.id] = { tipo: 'paradero', id: p.id, nombre: p.nombre, pos: p.pos };
  }
}
const paradaDe = (p) => (typeof p === 'object' ? lugarPorId[p.id] : lugarPorId[p]);

const CACHE_KEY = 'vibes:trazos:v2';
const OSRM = 'https://router.project-osrm.org/route/v1/driving/';

function leerCache() {
  try { return JSON.parse(localStorage.getItem(CACHE_KEY) || '{}'); } catch { return {}; }
}
function guardarCache(c) {
  try { localStorage.setItem(CACHE_KEY, JSON.stringify(c)); } catch { /* sin almacenamiento */ }
}

/** Pide a OSRM el trazo por calles que pasa por todas las paradas. */
async function trazoPorCalles(puntos) {
  const coords = puntos.map((p) => `${p[1].toFixed(5)},${p[0].toFixed(5)}`).join(';');
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), 8000);
  try {
    const r = await fetch(`${OSRM}${coords}?overview=full&geometries=geojson`, { signal: ctrl.signal });
    if (!r.ok) throw new Error('OSRM ' + r.status);
    const j = await r.json();
    if (!j.routes?.length) throw new Error('sin ruta');
    return j.routes[0].geometry.coordinates.map(([lng, lat]) => [lat, lng]);
  } finally {
    clearTimeout(t);
  }
}

/** Distancia a lo largo del trazo para cada parada (búsqueda monótona). */
function ubicarParadas(trazo, acc, paradas) {
  const res = [];
  let desde = 0;
  for (const p of paradas) {
    let best = desde, bestD = Infinity;
    for (let i = desde; i < trazo.length; i++) {
      const d = distancia(trazo[i], p.pos);
      if (d < bestD) { bestD = d; best = i; }
    }
    res.push(acc[best]);
    desde = best;
  }
  return res;
}

function armarRuta(def, trazo, porCalles) {
  const paradas = def.paradas.map(paradaDe);
  const acc = acumuladas(trazo);
  const largo = acc[acc.length - 1];
  // Las rutas oficiales traen la distancia de cada paradero sobre su trazo (d);
  // buscar "el punto más cercano" falla donde la ida y la vuelta van por la misma calle.
  const conD = porCalles && def.paradas.every((p) => typeof p === 'object' && Number.isFinite(p.d));
  return {
    ...def,
    paradas,
    trazo,
    acc,
    largo,
    distParadas: conD ? def.paradas.map((p) => Math.min(p.d, largo)) : ubicarParadas(trazo, acc, paradas),
    // Las rutas oficiales son ida + vuelta en un solo trazo: un circuito cerrado
    // que la combi recorre siempre en el mismo sentido.
    circuito: def.circuito ?? (trazo.length > 2 && distancia(trazo[0], trazo[trazo.length - 1]) < 400),
    porCalles,
  };
}

/**
 * Devuelve las rutas de inmediato con trazo recto entre paradas,
 * y llama a `alMejorar(rutas)` cuando consigue los trazos por calles.
 */
export function cargarRed(alMejorar) {
  const cache = leerCache();
  const rutas = RUTAS.map((def) => {
    // Rutas oficiales: el trazo por calles ya viene generado en data/rutas-oficiales.js
    if (def.trazo?.length) return armarRuta(def, def.trazo, true);
    const enCache = cache[def.id];
    const puntos = def.paradas.map((p) => paradaDe(p).pos);
    return enCache ? armarRuta(def, enCache, true) : armarRuta(def, puntos, false);
  });

  const pendientes = rutas.filter((r) => !r.porCalles);
  if (pendientes.length && navigator.onLine !== false) {
    (async () => {
      let cambio = false;
      for (const r of pendientes) {
        try {
          const trazo = await trazoPorCalles(r.paradas.map((p) => p.pos));
          cache[r.id] = trazo.map(([a, b]) => [+a.toFixed(5), +b.toFixed(5)]);
          Object.assign(r, armarRuta(RUTAS.find((d) => d.id === r.id), cache[r.id], true));
          cambio = true;
        } catch (e) {
          console.warn('No se pudo trazar por calles', r.id, e.message);
        }
      }
      if (cambio) { guardarCache(cache); alMejorar?.(rutas); }
    })();
  }
  return rutas;
}

/** Paraderos únicos con las líneas que pasan por cada uno. */
export function paraderos(rutas) {
  const mapa = new Map();
  for (const r of rutas) {
    r.paradas.forEach((p) => {
      if (!mapa.has(p.id)) mapa.set(p.id, { ...p, lineas: [] });
      const lineas = mapa.get(p.id).lineas;
      if (!lineas.includes(r)) lineas.push(r); // la ida y la vuelta pueden pasar por la misma esquina
    });
  }
  return [...mapa.values()];
}

/**
 * Viaje sobre la ruta del paradero i al j respetando el sentido de la combi.
 * En un circuito, si j queda "atrás", se da la vuelta por el terminal.
 * Devuelve { m, linea, paradas } o null si no se puede (ruta lineal hacia atrás).
 */
export function recorrido(ruta, i, j) {
  if (i === j) return null;
  const d = ruta.distParadas, L = ruta.largo;
  if (d[j] > d[i] || (d[j] === d[i] && j > i)) {
    return { m: d[j] - d[i], linea: subtramo(ruta.trazo, ruta.acc, d[i], d[j]), paradas: j - i };
  }
  if (!ruta.circuito) return null;
  return {
    m: L - d[i] + d[j],
    linea: [...subtramo(ruta.trazo, ruta.acc, d[i], L), ...subtramo(ruta.trazo, ruta.acc, 0, d[j]).slice(1)],
    paradas: ruta.paradas.length - i + j,
  };
}
