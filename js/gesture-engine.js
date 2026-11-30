/**
 * gesture-engine.js — Motor de gestos PURO (sin DOM, red ni tiempo).
 * Entrada: 21 landmarks {x,y,z} normalizados, lateralidad ('Left'|'Right' ya corregida = mano REAL del usuario),
 * opciones {umbrales, neutro, aspecto, espejo, previo}. Salida: gesto candidato + métricas.
 * Índices MediaPipe: 0 muñeca · 1–4 pulgar · 5–8 índice · 9–12 medio · 13–16 anular · 17–20 meñique.
 */
export const DEDOS = Object.freeze({
  pulgar: [1, 2, 3, 4], indice: [5, 6, 7, 8], medio: [9, 10, 11, 12], anular: [13, 14, 15, 16], menique: [17, 18, 19, 20],
});

export const NEUTRO_POR_DEFECTO = Object.freeze({ inclinacion: 0, cabeceo: 0 });

const grados = (r) => (r * 180) / Math.PI;

/** Punto en espacio "del usuario": x corregido por aspecto y espejo; y hacia abajo como la imagen. */
function punto(lm, i, aspecto, espejo) {
  const p = lm[i];
  return { x: (espejo ? 1 - p.x : p.x) * aspecto, y: p.y, z: (p.z ?? 0) * aspecto };
}

export function distancia(a, b) {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

/** Ángulo ABC en grados (3D). */
export function angulo(a, b, c) {
  const u = { x: a.x - b.x, y: a.y - b.y, z: a.z - b.z };
  const v = { x: c.x - b.x, y: c.y - b.y, z: c.z - b.z };
  const nu = Math.hypot(u.x, u.y, u.z), nv = Math.hypot(v.x, v.y, v.z);
  if (!nu || !nv) return 0;
  const cos = (u.x * v.x + u.y * v.y + u.z * v.z) / (nu * nv);
  return grados(Math.acos(Math.min(1, Math.max(-1, cos))));
}

export function validarLandmarks(lm) {
  return Array.isArray(lm) && lm.length === 21 &&
    lm.every((p) => p && Number.isFinite(p.x) && Number.isFinite(p.y));
}

/** Métricas geométricas de una mano. */
export function medirMano(lm, { aspecto = 1, espejo = false, umbrales }) {
  const P = (i) => punto(lm, i, aspecto, espejo);
  const muneca = P(0), mcpMedio = P(9);
  const palma = distancia(muneca, mcpMedio) || 1e-6;
  // Vector 0→9: 0° = dedos hacia arriba; positivo = inclinado a la derecha del usuario
  const dx = mcpMedio.x - muneca.x, dy = mcpMedio.y - muneca.y;
  const inclinacion = grados(Math.atan2(dx, -dy));
  // Cabeceo: profundidad relativa de 9 respecto a 0 (negativo = dedos hacia la cámara)
  const cabeceo = -(mcpMedio.z - muneca.z) / palma;

  const estadoDedo = (ang) => (ang >= umbrales.DEDO_EXTENDIDO_GRADOS ? 'ext'
    : ang <= umbrales.DEDO_DOBLADO_GRADOS ? 'dob' : 'duda');
  const dedos = {};
  const angulos = {};
  for (const nombre of ['indice', 'medio', 'anular', 'menique']) {
    const [mcp, pip, , tip] = DEDOS[nombre];
    angulos[nombre] = angulo(P(mcp), P(pip), P(tip));
    dedos[nombre] = estadoDedo(angulos[nombre]);
  }
  angulos.pulgar = angulo(P(2), P(3), P(4));
  const separacionPulgar = distancia(P(4), P(5)) / palma;
  dedos.pulgar = separacionPulgar >= umbrales.PULGAR_EXTENDIDO && angulos.pulgar >= 140 ? 'ext'
    : separacionPulgar < umbrales.PULGAR_EXTENDIDO * 0.8 ? 'dob' : 'duda';

  const pinza = distancia(P(4), P(8)) / palma;
  const direccionPulgar = (P(4).x - P(2).x) / palma;
  return { palma, inclinacion, cabeceo, dedos, angulos, pinza, direccionPulgar };
}

const extendidos = (d, nombres) => nombres.every((n) => d[n] === 'ext');
const doblados = (d, nombres) => nombres.every((n) => d[n] === 'dob');
const CUATRO = ['indice', 'medio', 'anular', 'menique'];

function resultado(gesto, m, score, extra = {}) {
  return { gesto, score: Math.max(0, Math.min(1, score)), metricas: m, ...extra };
}

/** Mano IZQUIERDA → desplazamiento por inclinación de la palma abierta. */
function clasificarIzquierda(m, u, neutro, previo) {
  if (doblados(m.dedos, CUATRO)) return resultado('PUNO', m, 1);
  if (!extendidos(m.dedos, CUATRO)) return resultado('AMBIGUO', m, 0.2, { motivo: 'palma no abierta' });

  const dInc = m.inclinacion - neutro.inclinacion;
  const dCab = m.cabeceo - neutro.cabeceo;
  if (Math.abs(dInc) > u.INCLINACION_MAXIMA) return resultado('AMBIGUO', m, 0.1, { motivo: 'mano invertida o fuera de rango' });
  const umbralInc = (g) => (previo === g ? u.INCLINACION_GRADOS - u.INCLINACION_HISTERESIS : u.INCLINACION_GRADOS);
  const umbralCab = (g) => (previo === g ? u.CABECEO - u.CABECEO_HISTERESIS : u.CABECEO);

  const candidatos = [];
  if (dInc >= umbralInc('INCLINAR_DERECHA')) candidatos.push(['INCLINAR_DERECHA', dInc / u.INCLINACION_GRADOS]);
  if (dInc <= -umbralInc('INCLINAR_IZQUIERDA')) candidatos.push(['INCLINAR_IZQUIERDA', -dInc / u.INCLINACION_GRADOS]);
  if (dCab >= umbralCab('INCLINAR_ADELANTE')) candidatos.push(['INCLINAR_ADELANTE', dCab / u.CABECEO]);
  if (dCab <= -umbralCab('INCLINAR_ATRAS')) candidatos.push(['INCLINAR_ATRAS', -dCab / u.CABECEO]);

  if (candidatos.length === 0) {
    const enZonaMuerta = Math.abs(dInc) <= u.ZONA_MUERTA_GRADOS && Math.abs(dCab) <= u.ZONA_MUERTA_CABECEO;
    return enZonaMuerta ? resultado('NEUTRO', m, 1) : resultado('NEUTRO', m, 0.6, { motivo: 'fuera de zona muerta, bajo umbral' });
  }
  if (candidatos.length > 1) return resultado('AMBIGUO', m, 0.3, { motivo: 'inclinación y cabeceo a la vez' });
  const [g, fuerza] = candidatos[0];
  return resultado(g, m, Math.min(1, fuerza - 0.5));
}

/** Mano DERECHA → mecanismos por forma de la mano. */
function clasificarDerecha(m, u, previo) {
  const d = m.dedos;
  const umbralPinza = previo === 'PINZA' ? u.PINZA_CERRADA + u.PINZA_HISTERESIS : u.PINZA_CERRADA;
  if (m.pinza <= umbralPinza && extendidos(d, ['medio', 'anular', 'menique'])) return resultado('PINZA', m, 1 - m.pinza);
  if (doblados(d, CUATRO) && d.pulgar !== 'ext') return resultado('PUNO', m, 1);
  if (doblados(d, CUATRO) && d.pulgar === 'ext') {
    if (m.direccionPulgar >= u.PULGAR_DIRECCION) return resultado('PULGAR_DERECHA', m, m.direccionPulgar);
    if (m.direccionPulgar <= -u.PULGAR_DIRECCION) return resultado('PULGAR_IZQUIERDA', m, -m.direccionPulgar);
    return resultado('AMBIGUO', m, 0.3, { motivo: 'pulgar vertical' });
  }
  if (extendidos(d, CUATRO) && d.pulgar === 'ext' && m.pinza > umbralPinza) return resultado('PALMA_ABIERTA', m, 0.9);
  if (d.indice === 'ext' && doblados(d, ['medio', 'anular', 'menique'])) return resultado('INDICE', m, 0.9);
  if (extendidos(d, ['indice', 'medio']) && doblados(d, ['anular', 'menique'])) return resultado('INDICE_MEDIO', m, 0.9);
  return resultado('AMBIGUO', m, 0.2, { motivo: 'forma no reconocida' });
}

/**
 * Clasifica una mano. Función pura: mismos argumentos ⇒ mismo resultado.
 * @returns {{gesto:string, score:number, metricas:object, motivo?:string}}
 */
export function clasificarMano(landmarks, lateralidad, opciones) {
  const { umbrales, neutro = NEUTRO_POR_DEFECTO, aspecto = 1, espejo = false, previo = null } = opciones;
  if (!validarLandmarks(landmarks)) return { gesto: 'INVALIDO', score: 0, metricas: null, motivo: 'landmarks inválidos' };
  const m = medirMano(landmarks, { aspecto, espejo, umbrales });
  if (lateralidad === 'Left') return clasificarIzquierda(m, umbrales, neutro, previo);
  if (lateralidad === 'Right') return clasificarDerecha(m, umbrales, previo);
  return resultado('AMBIGUO', m, 0, { motivo: 'lateralidad desconocida' });
}

/** Neutro de calibración: promedio de inclinación/cabeceo de varias muestras de la mano relajada. */
export function calcularNeutro(muestras) {
  if (!muestras.length) return { ...NEUTRO_POR_DEFECTO };
  const suma = muestras.reduce((a, m) => ({ inclinacion: a.inclinacion + m.inclinacion, cabeceo: a.cabeceo + m.cabeceo }),
    { inclinacion: 0, cabeceo: 0 });
  return { inclinacion: suma.inclinacion / muestras.length, cabeceo: suma.cabeceo / muestras.length };
}

/** Combina ambas manos en un SÍMBOLO único para el controlador (sin tiempo). */
export function combinarManos(izq, der) {
  const gi = izq?.gesto ?? 'AUSENTE', gd = der?.gesto ?? 'AUSENTE';
  if (gi === 'PUNO' && gd === 'PUNO') return { simbolo: 'AMBOS_PUNOS', tipo: 'parada' };
  if (gi === 'AUSENTE' && gd === 'AUSENTE') return { simbolo: 'SIN_MANOS', tipo: 'perdida' };
  // Se controla con las dos manos a la vista: perder una equivale a pérdida de seguimiento.
  if (gi === 'AUSENTE' || gd === 'AUSENTE') return { simbolo: 'MANO_PERDIDA', tipo: 'perdida' };
  if ([gi, gd].some((g) => g === 'AMBIGUO' || g === 'INVALIDO')) return { simbolo: 'AMBIGUO', tipo: 'perdida' };
  const movIzq = gi.startsWith('INCLINAR_') ? gi : null;
  const mecDer = ['INDICE', 'INDICE_MEDIO', 'PALMA_ABIERTA', 'PINZA', 'PULGAR_IZQUIERDA', 'PULGAR_DERECHA'].includes(gd) ? gd : null;
  if (movIzq && mecDer) return { simbolo: 'CONFLICTO', tipo: 'conflicto' };
  if (movIzq) return { simbolo: movIzq, tipo: 'accion' };
  if (mecDer) return { simbolo: mecDer, tipo: 'accion' };
  return { simbolo: 'NEUTRO', tipo: 'neutro' };
}
