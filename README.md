# Delta Oil Operativa · Despachos y Producción

Desde la 2.0.0 la app de Despachos incluye Producción. Mismo paquete (`co.deltaoil.despachos`), firma y canal.

- `operativa.js`: ingreso único (la cuenta decide el área), carga diferida y botón atrás.
- `app.js` + `gps.js`: Despachos (claves `dp_*`, su propia API). El GPS solo existe aquí.
- `produccion/`: cliente de Producción 0.6.2 en un marco aparte (claves `pr_*`, su propia API).
- `actualizador.js` + `ActualizadorPlugin.java`: actualizador único, con descarga verificada.
- Pruebas: `npm test`.

Quien use la app anterior de Producción debe enviar sus pendientes allí antes de pasarse: cada app de
Android tiene su propio almacenamiento y no se migran.

- **Web (PWA):** https://ricardopl-deltaoil.github.io/app-conductores/ — se abre en el navegador y se puede instalar.
- **Android (nativa, con recorrido GPS):** descarga el APK más reciente en
  https://github.com/RicardoPl-deltaoil/app-conductores/releases/latest/download/despachos-delta-oil.apk
  e instálalo (Android pide permitir "instalar apps desconocidas" la primera vez).

La app nativa es la misma app web empaquetada con Capacitor, más el rastreo en segundo plano:
al tocar "Iniciar ruta" registra la ubicación (notificación "Ruta en curso") hasta que no queden
servicios programados o en ruta, o el conductor toque "Terminar jornada".

## Cómo se compila el APK (gratis)
GitHub Actions (`.github/workflows/android.yml`) lo compila en cada cambio de la app y lo publica en
**Releases**. Necesita una sola vez el secreto `ANDROID_KEYSTORE_B64` (llave de firma en base64) en
Settings > Secrets and variables > Actions. La llave debe ser siempre la misma: si cambia, los celulares
tienen que desinstalar la app para instalar la nueva.

Para publicar una versión nueva: subir `version` en `package.json`, `VERSION` en `config.js` y `apk` en
`version.json` (este último avisa a los celulares que hay actualización).
