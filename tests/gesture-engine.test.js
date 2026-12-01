import { test } from 'node:test';
import assert from 'node:assert/strict';
import { UMBRALES } from '../assets/js/cv/config-cv.js';
import { clasificarMano, combinarManos, calcularNeutro, medirMano, angulo } from '../assets/js/cv/gesture-engine.js';
import { manoSintetica, sinEspejo } from './sinteticos.js';

const op = (extra = {}) => ({ umbrales: UMBRALES, aspecto: 1, espejo: false, ...extra });
const izq = (o, extra) => clasificarMano(manoSintetica(o), 'Left', op(extra)).gesto;
const der = (o, extra) => clasificarMano(manoSintetica(o), 'Right', op(extra)).gesto;
const TODOS = ['indice', 'medio', 'anular', 'menique'];

test('geometría base: ángulo recto y llano', () => {
  assert.equal(Math.round(angulo({ x: 1, y: 0, z: 0 }, { x: 0, y: 0, z: 0 }, { x: 0, y: 1, z: 0 })), 90);
  assert.equal(Math.round(angulo({ x: -1, y: 0, z: 0 }, { x: 0, y: 0, z: 0 }, { x: 1, y: 0, z: 0 })), 180);
});

test('medirMano: palma abierta, vector 0→9 vertical y pinza normalizada', () => {
  const m = medirMano(manoSintetica(), { umbrales: UMBRALES });
  assert.deepEqual(Object.values(m.dedos), ['ext', 'ext', 'ext', 'ext', 'ext']);
  assert.ok(Math.abs(m.inclinacion) < 0.5);
  assert.ok(Math.abs(m.palma - 0.2) < 1e-9);
  assert.ok(m.pinza > 1); // pulgar e índice separados más que una palma
});

test('mano izquierda: neutro, inclinaciones y cabeceo', () => {
  assert.equal(izq({}), 'NEUTRO');
  assert.equal(izq({ inclinacion: 35 }), 'INCLINAR_DERECHA');
  assert.equal(izq({ inclinacion: -35 }), 'INCLINAR_IZQUIERDA');
  assert.equal(izq({ cabeceo: 0.5 }), 'INCLINAR_ADELANTE');
  assert.equal(izq({ cabeceo: -0.5 }), 'INCLINAR_ATRAS');
  assert.equal(izq({ extendidos: [], pulgar: 'dob' }), 'PUNO');
});

test('histéresis: 20° mantiene el giro previo pero no lo inicia', () => {
  assert.equal(izq({ inclinacion: 20 }), 'NEUTRO');
  assert.equal(izq({ inclinacion: 20 }, { previo: 'INCLINAR_DERECHA' }), 'INCLINAR_DERECHA');
  assert.equal(izq({ inclinacion: 15 }, { previo: 'INCLINAR_DERECHA' }), 'NEUTRO');
});

test('ambigüedad: inclinación + cabeceo a la vez, mano invertida, palma a medio cerrar', () => {
  assert.equal(izq({ inclinacion: 35, cabeceo: 0.5 }), 'AMBIGUO');
  assert.equal(izq({ inclinacion: 180 }), 'AMBIGUO');
  assert.equal(izq({ extendidos: ['indice', 'medio'] }), 'AMBIGUO');
});

test('calibración: el neutro desplaza los umbrales', () => {
  const muestras = [10, 12, 8].map((g) => medirMano(manoSintetica({ inclinacion: g }), { umbrales: UMBRALES }));
  const neutro = calcularNeutro(muestras);
  assert.ok(Math.abs(neutro.inclinacion - 10) < 0.5);
  assert.equal(izq({ inclinacion: 30 }, { neutro }), 'NEUTRO');           // solo 20° sobre el neutro
  assert.equal(izq({ inclinacion: 40 }, { neutro }), 'INCLINAR_DERECHA');
});

test('mano derecha: mecanismos por forma', () => {
  assert.equal(der({ extendidos: ['indice'], pulgar: 'dob' }), 'INDICE');
  assert.equal(der({ extendidos: ['indice', 'medio'], pulgar: 'dob' }), 'INDICE_MEDIO');
  assert.equal(der({}), 'PALMA_ABIERTA');
  assert.equal(der({ pulgar: 'pinza', extendidos: ['medio', 'anular', 'menique'] }), 'PINZA');
  assert.equal(der({ extendidos: [], pulgar: 'ext' }), 'PULGAR_IZQUIERDA');
  assert.equal(der({ extendidos: [], pulgar: 'ext', reflejar: true }), 'PULGAR_DERECHA');
  assert.equal(der({ extendidos: [], pulgar: 'dob' }), 'PUNO');
  assert.equal(der({ extendidos: ['anular'], pulgar: 'dob' }), 'AMBIGUO');
});

test('espejo: el fotograma original se interpreta desde la perspectiva del usuario', () => {
  const raw = sinEspejo(manoSintetica({ inclinacion: 35 }));
  assert.equal(clasificarMano(raw, 'Left', op({ espejo: true })).gesto, 'INCLINAR_DERECHA');
  assert.equal(clasificarMano(raw, 'Left', op({ espejo: false })).gesto, 'INCLINAR_IZQUIERDA');
});

test('escala: el mismo gesto a distinta distancia de la cámara', () => {
  for (const L of [0.08, 0.2, 0.35]) {
    assert.equal(clasificarMano(manoSintetica({ L, inclinacion: 35 }), 'Left', op()).gesto, 'INCLINAR_DERECHA');
    assert.equal(clasificarMano(manoSintetica({ L, pulgar: 'pinza', extendidos: ['medio', 'anular', 'menique'] }), 'Right', op()).gesto, 'PINZA');
  }
});

test('entradas inválidas y lateralidad desconocida', () => {
  assert.equal(clasificarMano([], 'Left', op()).gesto, 'INVALIDO');
  assert.equal(clasificarMano(manoSintetica().map((p, i) => (i === 3 ? { x: NaN, y: 0 } : p)), 'Left', op()).gesto, 'INVALIDO');
  assert.equal(clasificarMano(manoSintetica(), '?', op()).gesto, 'AMBIGUO');
});

test('combinarManos: prioridades', () => {
  const g = (gesto) => ({ gesto });
  assert.deepEqual(combinarManos(g('PUNO'), g('PUNO')), { simbolo: 'AMBOS_PUNOS', tipo: 'parada' });
  assert.equal(combinarManos(undefined, undefined).simbolo, 'SIN_MANOS');
  assert.equal(combinarManos(g('INCLINAR_DERECHA'), undefined).tipo, 'perdida');
  assert.equal(combinarManos(g('INCLINAR_DERECHA'), g('PINZA')).simbolo, 'CONFLICTO');
  assert.equal(combinarManos(g('INCLINAR_DERECHA'), g('PUNO')).simbolo, 'INCLINAR_DERECHA');
  assert.equal(combinarManos(g('NEUTRO'), g('INDICE')).simbolo, 'INDICE');
  assert.equal(combinarManos(g('NEUTRO'), g('PUNO')).simbolo, 'NEUTRO');
  assert.equal(combinarManos(g('AMBIGUO'), g('PUNO')).tipo, 'perdida');
});
