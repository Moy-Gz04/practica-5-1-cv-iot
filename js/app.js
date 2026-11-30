/**
 * app.js — Orquestación: cámara → detector → motor de gestos → controlador → adaptador REST; WSS para eventos.
 * Cada módulo se puede sustituir/reutilizar por separado (ver docs/INTEGRACION.md).
 */
import { CONFIG, UMBRALES, TIEMPOS, MAPA_GESTOS, COMANDO_PARADA } from './config.js';
import { Camara } from './camera.js';
import { RastreadorManos } from './hand-tracker.js';
import { clasificarMano, combinarManos, calcularNeutro, NEUTRO_POR_DEFECTO } from './gesture-engine.js';
import { ControladorComandos, ESTADOS } from './command-controller.js';
import { ClienteApi, crearAdaptadorComandos } from './api-client.js';
import { ClienteWs } from './ws-client.js';
import { ui } from './ui.js';

const FILAS_LEYENDA = [
  ['Izq.', 'Palma inclinada al frente', 'INCLINAR_ADELANTE'],
  ['Izq.', 'Palma inclinada atrás', 'INCLINAR_ATRAS'],
  ['Izq.', 'Palma girada a la izquierda', 'INCLINAR_IZQUIERDA'],
  ['Izq.', 'Palma girada a la derecha', 'INCLINAR_DERECHA'],
  ['Der.', 'Solo índice', 'INDICE'],
  ['Der.', 'Índice + medio (V)', 'INDICE_MEDIO'],
  ['Der.', 'Palma abierta', 'PALMA_ABIERTA'],
  ['Der.', 'Pinza pulgar-índice (OK)', 'PINZA'],
  ['Der.', 'Pulgar a la izquierda', 'PULGAR_IZQUIERDA'],
  ['Der.', 'Pulgar a la derecha', 'PULGAR_DERECHA'],
  ['Ambas', 'Dos puños', 'AMBOS_PUNOS'],
].map(([m, g, s]) => [m, g, s, MAPA_GESTOS[s]]);

const s = {
  api: new ClienteApi({ baseUrl: CONFIG.API_BASE_URL, timeoutMs: CONFIG.TIMEOUT_MS }),
  ws: new ClienteWs({ baseUrl: CONFIG.WS_BASE_URL, ping: CONFIG.WS.PING_MS, reintentos: CONFIG.WS.REINTENTOS,
    esperaBase: CONFIG.WS.ESPERA_BASE_MS, esperaMax: CONFIG.WS.ESPERA_MAX_MS }),
  camara: new Camara({ ancho: CONFIG.CAMARA.ANCHO, alto: CONFIG.CAMARA.ALTO }),
  rastreador: new RastreadorManos(CONFIG.MEDIAPIPE),
  controlador: null,
  catalogo: null, idVehiculo: null, invitado: false,
  apiOk: false, rdsOk: null, wsAbierto: false,
  neutro: { ...NEUTRO_POR_DEFECTO }, previos: { Left: null, Right: null },
  invertir: CONFIG.INVERTIR_LATERALIDAD, calibrando: null,
  raf: 0, simboloPrevio: null, ultimoEnvio: null,
};

// ---------------- Controlador ----------------
s.controlador = new ControladorComandos({
  mapa: MAPA_GESTOS, tiempos: TIEMPOS, parada: COMANDO_PARADA,
  alEvento: (e) => {
    switch (e.tipo) {
      case 'estado':
        ui.estadoMaquina(e.estado);
        ui.log(`Estado → ${e.estado}${e.motivo ? ` (${e.motivo})` : ''}`, e.estado === 'ERROR' ? 'error' : '');
        break;
      case 'simulado':
        ui.lectura('r-comando', `${e.comando} (simulado)`);
        ui.lectura('r-http', 'No aplica: modo local');
        ui.log(`Simulado: ${e.comando}${e.motivo ? ` · ${e.motivo}` : ''}`);
        break;
      case 'solicitud':
        ui.lectura('r-comando', e.comando);
        ui.lectura('r-http', 'Pendiente…');
        ui.log(`POST movimiento ${e.comando}${e.motivo ? ` · ${e.motivo}` : ''}`, e.prioritario ? 'aviso' : '');
        break;
      case 'aceptado': {
        const r = e.respuesta;
        const txt = `HTTP ${r?.status ?? '?'} · ${r?.latenciaMs ?? '?'} ms · código ${r?.datos?.codigo ?? '?'}`;
        ui.lectura('r-http', txt);
        ui.log(`Aceptado ${e.comando}: ${txt} · notificados ${r?.datos?.clientes_notificados ?? '?'} (acuse del backend, no ejecución física)`, 'ok');
        break;
      }
      case 'error':
        ui.lectura('r-http', `${e.error?.status ? `HTTP ${e.error.status}` : e.error?.tipo ?? 'error'}: ${e.error?.message ?? ''}`);
        ui.log(`Error al enviar ${e.comando}: ${e.error?.message ?? e.error}${e.motivo ? ` · ${e.motivo}` : ''}`, 'error');
        break;
      case 'ignorado_tardio':
        ui.log(`Respuesta tardía de ${e.comando} ignorada (hubo STOP o desarme)`, 'aviso');
        break;
      default: break;
    }
    ui.leyenda(FILAS_LEYENDA, s.catalogo, s.simboloPrevio);
  },
});

// ---------------- Salud API / RDS ----------------
async function verificarSalud() {
  try {
    const { datos } = await s.api.salud();
    s.apiOk = datos?.api === 'disponible';
    ui.indicador('api', s.apiOk ? 'ok' : 'error', s.apiOk ? 'disponible' : 'respuesta inesperada');
  } catch (err) {
    s.apiOk = false;
    ui.indicador('api', 'error', err.tipo === 'timeout' ? 'sin respuesta' : 'no disponible');
  }
  try {
    const { datos } = await s.api.saludRds();
    s.rdsOk = datos?.rds === 'disponible';
    ui.indicador('rds', s.rdsOk ? 'ok' : 'error', s.rdsOk ? `disponible · ${datos.latencia_ms} ms` : 'no disponible');
  } catch (err) {
    s.rdsOk = err.status === 503 ? false : null;
    ui.indicador('rds', s.rdsOk === false ? 'error' : 'apagado', s.rdsOk === false ? 'no disponible' : 'sin verificar');
  }
  if (!s.apiOk && s.controlador.puedeEnviar) s.controlador.fallo('API AWS no disponible');
  if (s.invitado && s.api.autenticado) {
    try {
      const { datos } = await s.api.solicitar('GET', '/publico/prueba');
      if (!datos?.activa) { ui.log('La prueba de invitado terminó', 'aviso'); await cerrarSesion(true); }
      else ui.lectura('nota-sesion', `Invitado en vehículo #${datos.id_vehiculo} · quedan ${datos.restantes_s} s`);
    } catch { /* el indicador de API ya refleja la falla */ }
  }
}

// ---------------- Sesión ----------------
async function cargarVehiculos(lista, preferido) {
  if (!lista.length) throw new Error('Tu cuenta no tiene vehículos asignados');
  const id = preferido ?? lista[0].id_vehiculo;
  ui.vehiculos(lista, id);
  await seleccionarVehiculo(id);
}

async function seleccionarVehiculo(id) {
  s.controlador.desarmar('cambio de vehículo');
  s.ws.cerrar();
  s.idVehiculo = Number(id);
  s.catalogo = await s.api.comandos(s.idVehiculo);
  const faltan = Object.values(MAPA_GESTOS).filter((n) => !s.catalogo.some((c) => c.nombre === n));
  s.controlador.enviar = crearAdaptadorComandos({
    api: s.api, idVehiculo: s.idVehiculo, catalogo: s.catalogo, origen: CONFIG.ORIGEN, modo: CONFIG.MODO_MOVIMIENTO,
    alEnviar: (info) => { s.ultimoEnvio = { ...info, enviadoEn: Date.now() }; },
  });
  ui.log(`Catálogo del vehículo #${s.idVehiculo}: ${s.catalogo.length} comandos`, 'ok');
  if (faltan.length) ui.log(`Sin mapeo en el catálogo (no se enviarán): ${faltan.join(', ')}`, 'aviso');
  ui.leyenda(FILAS_LEYENDA, s.catalogo, null);
  s.ws.conectar(s.idVehiculo, s.api.token);
}

async function iniciarSesion(ev) {
  ev.preventDefault();
  try {
    const r = await s.api.login(ui.el.correo.value.trim(), ui.el.password.value);
    ui.el.password.value = '';
    s.invitado = false;
    ui.sesion(true, `Sesión de ${r.usuario?.nombre ?? 'usuario'} (${r.usuario?.rol ?? '?'}) · token solo en memoria`);
    await cargarVehiculos(await s.api.vehiculos());
  } catch (err) {
    ui.log(`Inicio de sesión: ${err.message}`, 'error');
  }
}

async function iniciarInvitado() {
  try {
    const { datos } = await s.api.catalogoPublico();
    const modelo = (datos ?? []).find((m) => m.disponibles_para_prueba > 0);
    if (!modelo) throw new Error('No hay unidades de exhibición libres');
    const r = await s.api.iniciarPrueba(modelo.id_modelo);
    s.invitado = true;
    ui.sesion(true, `Invitado: ${r.vehiculo} · ${Math.round(r.expira_en_s / 60)} min · comandos reducidos`);
    await cargarVehiculos([{ id_vehiculo: r.id_vehiculo, nombre: r.vehiculo }], r.id_vehiculo);
  } catch (err) {
    ui.log(`Prueba de invitado: ${err.message}`, 'error');
  }
}

async function cerrarSesion(yaTerminada = false) {
  s.controlador.desarmar('sesión cerrada');
  s.ws.cerrar();
  if (!yaTerminada) { try { await s.api.cerrarSesion({ invitado: s.invitado }); } catch { /* se limpia igual */ } }
  s.api.setToken(null);
  Object.assign(s, { catalogo: null, idVehiculo: null, invitado: false, ultimoEnvio: null });
  s.controlador.enviar = null;
  ui.sesion(false, 'El token vive solo en memoria de esta pestaña.');
  ui.indicador('wss', 'apagado', 'sin sesión');
  ui.leyenda(FILAS_LEYENDA, null, null);
}

// ---------------- WebSocket ----------------
s.ws.on('estado', (e) => {
  s.wsAbierto = e.estado === 'abierto';
  const mapa = { conectando: ['espera', 'conectando…'], abierto: ['ok', 'conectado'], reintentando: ['espera', `reintento ${e.intento} en ${e.espera} ms`],
    cerrado: ['error', `cerrado (${e.codigo})`], agotado: ['error', 'sin conexión (reintentos agotados)'] };
  const [est, txt] = mapa[e.estado] ?? ['apagado', e.estado];
  if (!(e.estado === 'cerrado' && e.manual)) ui.indicador('wss', est, txt);
  if (e.estado === 'abierto') ui.log('WSS abierto (tras reconectar no se reproduce ningún comando; el rearme es manual)', 'ok');
  if (e.estado === 'cerrado' && !e.manual) {
    ui.log(`WSS cerrado código ${e.codigo}${e.razon ? `: ${e.razon}` : ''}`, 'error');
    if (s.controlador.puedeEnviar) s.controlador.fallo('WSS desconectado');
  }
});
s.ws.on('error', (e) => ui.log(e.detalle, 'aviso'));
s.ws.on('evento', (m) => {
  if (m.evento === 'pong') return;
  const hora = m.timestamp ? new Date(m.timestamp).toLocaleTimeString('es-MX', { hour12: false }) : '';
  const resumen = [m.evento, m.comando, m.codigo !== undefined && m.codigo !== null ? `#${m.codigo}` : null, m.origen, hora]
    .filter(Boolean).join(' · ');
  ui.lectura('r-wss', resumen);
  let corr = '';
  const u = s.ultimoEnvio;
  if (m.evento === 'movimiento' && u && m.id_comando === u.id_comando && Date.now() - u.enviadoEn <= CONFIG.CORRELACION_MS) {
    corr = ` ↔ correlacionado con la solicitud (Δ ${m.recibidoEn - u.enviadoEn} ms)`;
  }
  ui.log(`WSS ${m.evento}: ${resumen}${m.detalle ? ` · ${m.detalle}` : ''}${corr} (evento ≠ ejecución física)`, m.evento === 'error' ? 'error' : '');
});

// ---------------- Cámara y bucle ----------------
async function encenderCamara() {
  ui.el.btnCamara.disabled = true;
  try {
    if (!s.rastreador.detector) {
      ui.indicador('camara', 'espera', 'cargando modelo…');
      const delegado = await s.rastreador.cargar();
      ui.log(`Hand Landmarker ${CONFIG.MEDIAPIPE.VERSION} listo (${delegado}, numHands ${CONFIG.MEDIAPIPE.NUM_MANOS})`, 'ok');
    }
    ui.indicador('camara', 'espera', 'pidiendo permiso…');
    const { ancho, alto } = await s.camara.iniciar(ui.el.video);
    ui.ajustarCapa(ancho, alto);
    s.rastreador.reiniciarSecuencia();
    ui.camaraEncendida(true, CONFIG.CAMARA.ESPEJO);
    ui.indicador('camara', 'ok', `${ancho}×${alto}`);
    s.controlador.iniciar();
    s.raf = requestAnimationFrame(bucle);
  } catch (err) {
    const msg = err.name === 'NotAllowedError' ? 'permiso denegado' : err.name === 'NotFoundError' ? 'sin cámara' : 'error';
    ui.indicador('camara', 'error', msg);
    ui.log(`Cámara/modelo: ${err.message}`, 'error');
    s.camara.detener(ui.el.video);
  } finally {
    ui.el.btnCamara.disabled = false;
  }
}

function apagarCamara(motivo = 'cámara cerrada') {
  cancelAnimationFrame(s.raf);
  s.raf = 0;
  s.controlador.apagar(motivo);
  s.camara.detener(ui.el.video);
  ui.limpiarCapa();
  ui.camaraEncendida(false, CONFIG.CAMARA.ESPEJO);
  ui.indicador('camara', 'apagado', 'apagada');
  s.previos = { Left: null, Right: null };
}

function bucle() {
  s.raf = requestAnimationFrame(bucle);
  const r = s.rastreador.detectar(ui.el.video);
  if (!r) return; // sin fotograma nuevo
  const aspecto = ui.el.video.videoWidth / ui.el.video.videoHeight || 1;

  const manos = r.manos.map((m) => {
    const lado = m.etiqueta === 'Left' || m.etiqueta === 'Right'
      ? (s.invertir ? (m.etiqueta === 'Left' ? 'Right' : 'Left') : m.etiqueta) : '?';
    return { ...m, lado };
  });
  const duplicada = manos.length === 2 && manos[0].lado === manos[1].lado;
  const porLado = {};
  for (const m of manos) {
    const lado = duplicada ? '?' : m.lado;
    const res = clasificarMano(m.landmarks, lado, {
      umbrales: UMBRALES, neutro: s.neutro, aspecto, espejo: CONFIG.CAMARA.ESPEJO, previo: s.previos[lado] ?? null,
    });
    m.gesto = res.gesto;
    m.res = res;
    if (lado === 'Left' || lado === 'Right') porLado[lado] = res;
  }
  s.previos = { Left: porLado.Left?.gesto ?? null, Right: porLado.Right?.gesto ?? null };
  ui.dibujarManos(manos, CONFIG.CAMARA.ESPEJO);

  const comb = duplicada ? { simbolo: 'AMBIGUO', tipo: 'perdida' } : combinarManos(porLado.Left, porLado.Right);
  s.controlador.actualizar(comb, r.marca);

  const txt = (x) => (x ? `${x.gesto} · score heurístico ${x.score.toFixed(2)}` : 'no detectada');
  ui.lectura('g-izq', porLado.Left ? `${txt(porLado.Left)} · incl ${porLado.Left.metricas?.inclinacion.toFixed(0)}°` : 'no detectada');
  ui.lectura('g-der', porLado.Right ? `${txt(porLado.Right)} · pinza ${porLado.Right.metricas?.pinza.toFixed(2)}` : 'no detectada');
  ui.lectura('g-simbolo', comb.simbolo);
  ui.progreso(s.controlador.progreso(r.marca));
  if (comb.simbolo !== s.simboloPrevio) { s.simboloPrevio = comb.simbolo; ui.leyenda(FILAS_LEYENDA, s.catalogo, comb.simbolo); }

  if (s.calibrando && porLado.Left?.metricas && porLado.Left.gesto !== 'PUNO' && porLado.Left.gesto !== 'AMBIGUO') {
    s.calibrando.push(porLado.Left.metricas);
    if (s.calibrando.length >= 20) {
      s.neutro = calcularNeutro(s.calibrando);
      s.calibrando = null;
      ui.el.btnCalibrar.textContent = 'Calibrar neutro';
      ui.log(`Neutro calibrado: inclinación ${s.neutro.inclinacion.toFixed(1)}°, cabeceo ${s.neutro.cabeceo.toFixed(2)}`, 'ok');
    }
  }
}

// ---------------- Botones y teclado ----------------
function detenerManual() {
  const armado = s.controlador.puedeEnviar;
  s.controlador.detener('botón DETENER');
  if (armado) s.controlador.desarmar('DETENER manual: rearme requerido');
  ui.log('DETENER manual', 'aviso');
}

ui.el.btnDetener.addEventListener('click', detenerManual);
document.addEventListener('keydown', (e) => {
  const enCampo = ['INPUT', 'SELECT', 'TEXTAREA'].includes(e.target.tagName);
  if (e.key === 'Escape' || (e.code === 'Space' && !enCampo && e.target.tagName !== 'BUTTON')) { e.preventDefault(); detenerManual(); }
});

ui.el.btnCamara.addEventListener('click', () => (s.camara.activa ? apagarCamara() : encenderCamara()));

ui.el.btnCalibrar.addEventListener('click', () => {
  s.calibrando = [];
  ui.el.btnCalibrar.textContent = 'Calibrando…';
  ui.log('Calibración: muestra la mano IZQUIERDA abierta y relajada frente a la cámara');
});

ui.el.btnLateralidad.addEventListener('click', () => {
  s.invertir = !s.invertir;
  ui.el.btnLateralidad.textContent = `Invertir lateralidad: ${s.invertir ? 'sí' : 'no'}`;
  ui.el.btnLateralidad.setAttribute('aria-pressed', String(s.invertir));
  s.controlador.detener('cambio de lateralidad');
});

ui.el.btnArmar.addEventListener('click', () => {
  const c = s.controlador;
  if (c.puedeEnviar) { c.desarmar('envío deshabilitado por el usuario'); return; }
  if (c.estado === ESTADOS.ERROR) { c.reconocerError(); return; }
  const faltas = [];
  if (c.estado !== ESTADOS.LOCAL) faltas.push('inicia la cámara');
  if (!s.api.autenticado || !c.enviar) faltas.push('inicia sesión');
  if (!s.apiOk) faltas.push('API no disponible');
  if (!s.wsAbierto) faltas.push('WSS no conectado');
  if (s.catalogo && !s.catalogo.some((x) => x.nombre === COMANDO_PARADA)) faltas.push('el catálogo no tiene DETENER');
  if (faltas.length) { ui.log(`No se habilita el envío: ${faltas.join(', ')}`, 'error'); return; }
  c.armar();
});

ui.el.formLogin.addEventListener('submit', iniciarSesion);
ui.el.btnInvitado.addEventListener('click', iniciarInvitado);
ui.el.btnSalir.addEventListener('click', () => cerrarSesion());
ui.el.vehiculo.addEventListener('change', (e) => seleccionarVehiculo(e.target.value).catch((err) => ui.log(err.message, 'error')));

// Página oculta: desarma y apaga la cámara (no se confía en el cierre de página para detener hardware).
document.addEventListener('visibilitychange', () => {
  if (document.hidden && s.camara.activa) apagarCamara('página oculta');
});
window.addEventListener('pagehide', () => {
  // Último intento, sin garantía: fetch keepalive con el STOP.
  const stop = s.controlador.enviar?.comando?.(COMANDO_PARADA);
  if (s.controlador.puedeEnviar && stop) {
    s.api.mover(s.idVehiculo, stop.id_comando, CONFIG.ORIGEN, CONFIG.MODO_MOVIMIENTO, { keepalive: true }).catch(() => {});
  }
});

// ---------------- Arranque ----------------
ui.estadoMaquina(ESTADOS.DESARMADO);
ui.leyenda(FILAS_LEYENDA, null, null);
if (!Camara.compatible()) ui.log('Este navegador/origen no permite la cámara: usa HTTPS o localhost', 'error');
ui.log(`Contratos: ${CONFIG.SWAGGER_URL}`);
verificarSalud();
setInterval(verificarSalud, CONFIG.SALUD_CADA_MS);
