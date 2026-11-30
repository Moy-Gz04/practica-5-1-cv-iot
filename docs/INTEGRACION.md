# Guía de integración futura con CONTROL

En esta práctica CONTROL **no se modifica**. Pasos para la práctica siguiente:

1. Copiar sin cambios `gesture-engine.js`, `command-controller.js`, `hand-tracker.js`, `camera.js` y los umbrales/mapa de `config.js`.
2. **No copiar** `api-client.js` completo: reutilizar el cliente REST de CONTROL y solo `crearAdaptadorComandos`, pasándole el cliente de CONTROL (debe exponer `mover(idVehiculo, idComando, origen, modo)`). Así el contrato vive en un solo lugar.
3. Selector exclusivo de fuente de control: `JOYSTICK | GESTOS`.
   ```js
   async function cambiarFuente(nueva) {
     await controlador.detener('cambio de fuente');   // STOP siempre al cambiar
     controlador.desarmar('cambio de fuente');
     if (nueva === 'GESTOS') controlador.iniciar(); else await controlador.apagar('joystick activo');
     fuente = nueva;                                   // el joystick ignora entradas si fuente !== 'JOYSTICK'
   }
   ```
4. Reutilizar la sesión WSS de CONTROL: si se cierra, llamar `controlador.fallo('WSS desconectado')`.
5. Con hardware real: watchdog independiente en el ESP32 (p. ej. modo `mantener` con aviso cada 0.4 s) antes de habilitar gestos.
6. Probar de nuevo las pruebas A–E dentro de CONTROL.
