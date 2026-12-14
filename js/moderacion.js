// ============================================================
//  Panel de moderación (moderacion.html). Solo cuentas con es_admin = 1.
//  Lista rutas comunitarias y reportes por revisar, primero los
//  ocultados por denuncias, y permite aprobar, ocultar o borrar.
// ============================================================
import { API } from './api.js';

const $ = (s) => document.querySelector(s);
const escapar = (t) => String(t ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fecha = (ms) => new Date(ms).toLocaleString('es-PE', { dateStyle: 'short', timeStyle: 'short' });
const MOTIVOS = { falsa: 'falsa', duplicada: 'duplicada', ofensiva: 'ofensiva', spam: 'spam', otro: 'otro' };

let mapa = null;
let capa = null;
let datos = { rutas: [], reportes: [] };

function iniciarMapa() {
  if (mapa) return;
  mapa = L.map('mapa').setView([-15.84, -70.02], 14);
  L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 19, attribution: '© colaboradores de OpenStreetMap',
  }).addTo(mapa);
  capa = L.layerGroup().addTo(mapa);
}

function mostrar(tipo, item) {
  capa.clearLayers();
  if (tipo === 'ruta') {
    const linea = L.polyline(item.trazo, { color: '#ff6a13', weight: 5 }).addTo(capa);
    (item.paradas || []).forEach((p) => L.circleMarker(p, { radius: 5, color: '#0b7a4b' }).addTo(capa));
    mapa.fitBounds(linea.getBounds(), { padding: [30, 30] });
  } else {
    L.marker(item.pos).addTo(capa).bindPopup(escapar(item.texto || item.tipo)).openPopup();
    mapa.setView(item.pos, 17);
  }
  document.querySelectorAll('.item').forEach((el) => el.classList.toggle('sel', el.dataset.id === item.id));
}

function tarjeta(tipo, x) {
  const motivos = x.motivos ? ` (${x.motivos.split(',').map((m) => MOTIVOS[m] || m).join(', ')})` : '';
  const titulo = tipo === 'ruta' ? `${escapar(x.nombre)} · ${escapar(x.tipo)}` : `${escapar(x.tipo)}${x.texto ? ': ' + escapar(x.texto) : ''}`;
  const detalle = tipo === 'ruta'
    ? `${x.confirmaciones} confirmaciones · ${x.paradas.length} paraderos · S/ ${x.tarifa.toFixed(2)}${x.autor ? ' · por ' + escapar(x.autor) : ''}`
    : `👍 ${x.sigue} · ✅ ${x.yaNo}`;
  return `<div class="item" data-tipo="${tipo}" data-id="${escapar(x.id)}">
    <div class="t">${titulo}</div>
    <div class="s"><span class="estado ${x.estado}">${x.estado}</span>
      ${x.denuncias ? `<span class="den">🚩 ${x.denuncias}${escapar(motivos)}</span> · ` : ''}${detalle} · ${fecha(x.creado)}</div>
    <div class="acc">
      <button class="aprobar" data-accion="aprobar">Aprobar</button>
      ${x.estado === 'oculta' ? '' : '<button data-accion="ocultar">Ocultar</button>'}
      <button class="borrar" data-accion="borrar">Borrar</button>
    </div></div>`;
}

function render() {
  const { rutas, reportes } = datos;
  $('#lista').innerHTML = `
    <h2>Rutas comunitarias por revisar (${rutas.length})</h2>
    ${rutas.map((r) => tarjeta('ruta', r)).join('') || '<p class="vacio">Nada pendiente.</p>'}
    <h2>Reportes de los últimos 2 días (${reportes.length})</h2>
    ${reportes.map((r) => tarjeta('reporte', r)).join('') || '<p class="vacio">Nada pendiente.</p>'}
    <p class="vacio">Aprobar: queda como verificada y las denuncias ya no la ocultan. Ocultar: deja de verse en la app. Borrar: se elimina de la base.</p>`;
}

async function cargar() {
  const r = await API.pedir('moderacion');
  datos = { rutas: r.rutas, reportes: r.reportes };
  render();
}

$('#lista').addEventListener('click', async (e) => {
  const card = e.target.closest('.item');
  if (!card) return;
  const { tipo, id } = card.dataset;
  const item = (tipo === 'ruta' ? datos.rutas : datos.reportes).find((x) => x.id === id);
  const accion = e.target.closest('[data-accion]')?.dataset.accion;
  if (!accion) { if (item) mostrar(tipo, item); return; }
  if (accion === 'borrar' && !confirm('¿Borrar definitivamente? No se puede deshacer.')) return;
  try {
    await API.pedir('moderar', { metodo: 'POST', datos: { tipo, id, accion } });
    await cargar();
  } catch (err) { alert(err.message); }
});

async function entrar() {
  try {
    await cargar();
    $('#login').hidden = true;
    $('#panel').hidden = false;
    $('#salir').hidden = false;
    iniciarMapa();
    setTimeout(() => mapa.invalidateSize(), 50);
  } catch (err) {
    $('#login').hidden = false;
    $('#panel').hidden = true;
    if (API.token) { $('#error').textContent = err.message; $('#error').hidden = false; }
  }
}

$('#login').addEventListener('submit', async (e) => {
  e.preventDefault();
  $('#error').hidden = true;
  try {
    const r = await API.pedir('login', { metodo: 'POST', datos: { nombre: $('#nombre').value, pin: $('#pin').value } });
    API.token = r.token;
    await entrar();
  } catch (err) { $('#error').textContent = err.message; $('#error').hidden = false; }
});

$('#salir').onclick = async () => {
  await API.pedir('salir', { metodo: 'POST', datos: {} }).catch(() => {});
  API.token = null;
  location.reload();
};

if (API.token) entrar();
