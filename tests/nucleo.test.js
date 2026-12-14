// Pruebas unitarias del núcleo (sin dependencias): node --test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { distancia } from '../js/geo.js';
import { simplificar, similitud, RutasComunidad, CONFIRMACIONES_VALIDADA } from '../js/registro.js';
import { Reportes } from '../js/reportes.js';
import { rutaOptima } from '../js/grafo.js';

test('distancia haversine: 0.001° de latitud ≈ 111 m', () => {
  const d = distancia([-15.84, -70.02], [-15.841, -70.02]);
  assert.ok(d > 105 && d < 117, `d=${d}`);
});

test('Douglas–Peucker elimina puntos alineados y conserva extremos', () => {
  const linea = [[-15.84, -70.02], [-15.841, -70.021], [-15.842, -70.022], [-15.845, -70.025]];
  const s = simplificar(linea);
  assert.equal(s.length, 2);
  assert.deepEqual(s[0], linea[0]);
  assert.deepEqual(s[1], linea[3]);
});

test('Douglas–Peucker conserva una esquina real', () => {
  const linea = [[-15.84, -70.02], [-15.84, -70.025], [-15.845, -70.025]];
  assert.equal(simplificar(linea).length, 3);
});

test('similitud: misma ruta = 1, ruta lejana = 0', () => {
  const a = [[-15.84, -70.02], [-15.85, -70.03]];
  const b = [[-15.70, -70.20], [-15.71, -70.21]];
  assert.equal(similitud(a, a), 1);
  assert.equal(similitud(a, b), 0);
});

// Red de prueba: dos líneas que se cruzan en un paradero común.
const p = (id, lat, lng) => ({ id, nombre: id, pos: [lat, lng] });
const A = { id: 'A', nombre: 'Línea A', color: '#f00', frecuencia: 6, paradas: [p('a1', -15.84, -70.03), p('a2', -15.84, -70.02), p('x', -15.84, -70.01)] };
const B = { id: 'B', nombre: 'Línea B', color: '#00f', frecuencia: 6, paradas: [p('x2', -15.8401, -70.01), p('b2', -15.83, -70.01), p('b3', -15.82, -70.01)] };
A.trazo = A.paradas.map((s) => s.pos);
B.trazo = B.paradas.map((s) => s.pos);

test('grafo + Dijkstra: encuentra el transbordo A → B', () => {
  const r = rutaOptima({ origen: [-15.84, -70.03], destino: [-15.82, -70.01], lineas: [A, B] });
  assert.ok(r, 'debe existir ruta');
  assert.deepEqual(r.lineas.map((l) => l.id), ['A', 'B']);
  assert.ok(r.minutos > 0 && Number.isFinite(r.minutos));
});

test('grafo dinámico: un reporte en el camino aumenta el tiempo', () => {
  const base = rutaOptima({ origen: [-15.84, -70.03], destino: [-15.82, -70.01], lineas: [A, B] });
  const conReporte = rutaOptima({ origen: [-15.84, -70.03], destino: [-15.82, -70.01], lineas: [A, B], reportes: [{ pos: [-15.83, -70.01] }] });
  assert.ok(conReporte.minutos > base.minutos, `${conReporte.minutos} > ${base.minutos}`);
});

test('grafo: sin paraderos cerca devuelve null', () => {
  assert.equal(rutaOptima({ origen: [-15.0, -69.0], destino: [-15.1, -69.1], lineas: [A, B] }), null);
});

// ---------- Rutas oficiales (data/rutas-oficiales.js) ----------
const { cargarRed, recorrido, lugarPorId } = await import('../js/red.js');
const { planificar } = await import('../js/planificador.js');
const red = cargarRed();

test('rutas oficiales: 47 circuitos con paraderos en orden y sin duplicados pegados', () => {
  assert.equal(red.length, 47);
  for (const r of red) {
    assert.ok(r.circuito, `${r.id} debe ser circuito (ida + vuelta)`);
    assert.ok(r.paradas.length >= 5, `${r.id} tiene pocos paraderos`);
    for (let i = 1; i < r.distParadas.length; i++) {
      assert.ok(r.distParadas[i] >= r.distParadas[i - 1], `${r.id}: paradero ${i} fuera de orden`);
      assert.ok(r.distParadas[i] - r.distParadas[i - 1] > 150, `${r.id}: paraderos ${i - 1} y ${i} demasiado juntos`);
    }
  }
});

test('recorrido respeta el sentido: hacia adelante directo, hacia atrás da la vuelta', () => {
  const r = red[0];
  const ida = recorrido(r, 1, 3), vuelta = recorrido(r, 3, 1);
  assert.ok(Math.abs(ida.m - (r.distParadas[3] - r.distParadas[1])) < 1);
  assert.ok(Math.abs(ida.m + vuelta.m - r.largo) < 1, 'ida + vuelta = circuito completo');
  assert.equal(recorrido(r, 2, 2), null);
});

test('planificador: cada combi directa sube antes de bajar en el sentido de la ruta', () => {
  const ops = planificar({ origen: lugarPorId.una.pos, destino: lugarPorId.bellavista.pos, rutas: red, flota: null });
  const combis = ops.filter((o) => o.tipo === 'combi');
  assert.ok(combis.length > 0, 'debe haber al menos una combi directa');
  for (const o of combis) {
    const tramo = o.dibujo.find((d) => d.modo === 'combi').linea;
    assert.ok(tramo.length >= 2);
    assert.ok(o.minutos > 0 && o.minutos < 90, `${o.titulo}: ${o.minutos} min`);
  }
});

test('grafo con la red oficial: encuentra un camino real', () => {
  const r = rutaOptima({ origen: lugarPorId.plaza.pos, destino: lugarPorId.salcedo.pos, lineas: red });
  assert.ok(r && Number.isFinite(r.minutos) && r.minutos < 120);
});

test('Línea 30 Aroma (ex RTU-12B) llega hasta Rosario Qoñiri en Jayllihuaya', () => {
  const l30 = red.find((r) => r.id === '30');
  assert.ok(l30, 'debe existir la Línea 30');
  assert.equal(l30.codigo, 'RTU-12B');
  assert.equal(l30.empresa, 'Aroma');
  assert.ok(!red.some((r) => r.id === '12B'), 'ya no debe listarse como 12B');
  const fin = [-15.8713, -69.9822]; // Av. Muñoz Nájar / Jr. Nuestra Señora del Rosario
  const cerca = Math.min(...l30.trazo.map((p) => distancia(p, fin)));
  assert.ok(cerca < 80, `el trazo pasa a ${Math.round(cerca)} m de Rosario Qoñiri`);
});

test('confianza: un celular confirma una ruta una sola vez y la denuncia la quita', () => {
  const c = new RutasComunidad();
  const enviados = [];
  c.alCambiar = (accion, r) => enviados.push([accion, r.id]);
  const { ruta } = c.agregar({ nombre: 'Prueba', tipo: 'combi', tarifa: 1, velocidad: 15, trazo: [[-15.84, -70.02], [-15.85, -70.03]], paradas: [] });
  assert.equal(c.confirmar(ruta.id), false, 'quien la grabó ya cuenta como confirmación');
  c.fusionar([{ ...ruta, id: 'otra', confirmaciones: 2, yoConfirme: undefined }]);
  assert.equal(c.confirmar('otra'), true);
  assert.equal(c.confirmar('otra'), false);
  assert.equal(CONFIRMACIONES_VALIDADA, 3);
  c.denunciar('otra');
  c.fusionar([{ ...ruta, id: 'otra', confirmaciones: 3 }], ['x']);
  assert.ok(!c.lista.some((r) => r.id === 'otra'), 'lo denunciado no vuelve con la sincronización');
  c.fusionar([], [ruta.id]);
  assert.equal(c.lista.length, 0, 'lo ocultado por moderación se borra del celular');
  assert.deepEqual(enviados.map((e) => e[0]), ['nueva', 'confirmar', 'denunciar']);
});

test('confianza: un voto por celular en cada reporte', () => {
  const rep = new Reportes();
  const r = rep.agregar({ tipo: 'bloqueo', pos: [-15.84, -70.02], texto: '' });
  assert.equal(rep.votar(r.id, 'sigue'), true);
  assert.equal(rep.votar(r.id, 'yaNo'), false);
  rep.denunciar(r.id);
  rep.fusionar([{ ...r, miVoto: undefined }]);
  assert.ok(!rep.lista.some((x) => x.id === r.id));
});
