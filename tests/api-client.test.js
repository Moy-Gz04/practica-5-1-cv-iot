import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ClienteApi, ErrorApi, crearAdaptadorComandos } from '../js/api-client.js';

const respuesta = (status, cuerpo) => ({
  ok: status >= 200 && status < 300, status,
  text: async () => (typeof cuerpo === 'string' ? cuerpo : JSON.stringify(cuerpo)),
});

test('rechaza URL sin HTTPS', () => {
  assert.throws(() => new ClienteApi({ baseUrl: 'http://13.218.5.111' }));
});

test('POST de movimiento con Bearer y JSON documentado', async () => {
  let pedido;
  const api = new ClienteApi({ baseUrl: 'https://x.test', fetchImpl: async (url, init) => {
    pedido = { url, init };
    return respuesta(200, { id_comando: 7, codigo: 1, comando: 'AVANZAR', clientes_notificados: 2 });
  } });
  api.setToken('abc');
  const r = await api.mover(1, 7, 'WEB-CV', 'continuo');
  assert.equal(pedido.url, 'https://x.test/vehiculos/1/movimientos');
  assert.equal(pedido.init.method, 'POST');
  assert.equal(pedido.init.headers.Authorization, 'Bearer abc');
  assert.deepEqual(JSON.parse(pedido.init.body), { id_comando: 7, origen: 'WEB-CV', modo: 'continuo' });
  assert.equal(r.status, 200);
});

test('timeout, red, HTTP no exitoso y JSON inválido', async () => {
  const lenta = new ClienteApi({ baseUrl: 'https://x.test', timeoutMs: 20, fetchImpl: (u, { signal }) =>
    new Promise((_, mal) => signal.addEventListener('abort', () => mal(Object.assign(new Error('a'), { name: 'AbortError' })))) });
  await assert.rejects(lenta.salud(), (e) => e instanceof ErrorApi && e.tipo === 'timeout');

  const sinRed = new ClienteApi({ baseUrl: 'https://x.test', fetchImpl: async () => { throw new TypeError('Failed to fetch'); } });
  await assert.rejects(sinRed.salud(), (e) => e.tipo === 'red');

  const http = new ClienteApi({ baseUrl: 'https://x.test', fetchImpl: async () => respuesta(403, { detail: 'Sin permiso' }) });
  await assert.rejects(http.mover(1, 2, 'WEB-CV', 'toque'), (e) => e.tipo === 'http' && e.status === 403 && e.message === 'Sin permiso');

  const html = new ClienteApi({ baseUrl: 'https://x.test', fetchImpl: async () => respuesta(200, '<html>') });
  await assert.rejects(html.salud(), (e) => e.tipo === 'json');
});

test('valida identificadores y catálogo', async () => {
  const api = new ClienteApi({ baseUrl: 'https://x.test', fetchImpl: async () => respuesta(200, [{ nombre: 'X' }]) });
  await assert.rejects(api.mover('1;DROP', 2, 'o', 'toque'), (e) => e.tipo === 'validacion');
  await assert.rejects(api.comandos(1), (e) => e.tipo === 'validacion');
});

test('adaptador: nombre del catálogo → id_comando real; inexistente o inactivo se rechaza', async () => {
  const llamadas = [];
  const api = { mover: async (...a) => { llamadas.push(a); return { status: 200, datos: {} }; } };
  const catalogo = [
    { id_comando: 31, nombre: 'AVANZAR', codigo: 1, activo: true },
    { id_comando: 39, nombre: 'DETENER', codigo: 0, activo: true },
    { id_comando: 40, nombre: 'LUCES', codigo: 12, activo: false },
  ];
  const enviar = crearAdaptadorComandos({ api, idVehiculo: 3, catalogo, origen: 'WEB-CV', modo: 'continuo' });
  await enviar('AVANZAR');
  assert.deepEqual(llamadas[0], [3, 31, 'WEB-CV', 'continuo']);
  await assert.rejects(enviar('LUCES'), (e) => e.tipo === 'validacion');
  await assert.rejects(enviar('VOLAR'), (e) => e.tipo === 'validacion');
  assert.equal(enviar.comando('DETENER').id_comando, 39);
});
