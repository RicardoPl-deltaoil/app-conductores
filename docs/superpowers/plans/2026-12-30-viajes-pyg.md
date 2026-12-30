# Viajes, gastos y PyG — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:executing-plans (native, one final reviewer).

**Goal:** La app gira alrededor del viaje (salida → entregas → llegada) y el portal gana PyG.
**Architecture:** Registro `Viajes` propio; los servicios apuntan a él con `viajeId`. Estados guardados sin cambios (PROGRAMADO, EN RUTA = entregando, …) más `pausada` y `NO ENTREGADO` al cerrar. Gasolina sale solo de `Tickets`.
**Tech Stack:** Apps Script (V8), HTML/JS sin framework, app web + Capacitor.
**Spec:** https://claude.ai/artifact/6vkNa9XnrCbdCfgLkb49AZ (+ tickets con fecha, confirmado 30 dic).

## Global Constraints
- No publicar (ni app, ni API, ni portal, ni version.json) sin aprobación de Ricardo.
- El portal se comparte con Cartera y Producción: no tocar sus funciones; partir del editor actual.
- Gasto: foto obligatoria salvo PEAJE; sin tipo COMBUSTIBLE; desde la salida hasta 24 h después de la llegada.
- Aprueban gastos solo `control` y `admin`. Tickets: `transporte`, `control`, `admin`, `despachos`.
- Regla nueva de vencidos solo para fechas >= 2026-12-30 (`DESP_VIAJES_DESDE_`); lo anterior sigue venciendo.

## Review Focus
1. Eventos sin señal que llegan después de que el jefe cerró el viaje: una entrega hecha antes del cierre se acepta.
2. Reintentos (mismo id) de salida, llegada, gasto y ticket: no duplican.
3. Dos viajes abiertos para el mismo conductor o carro: se rechaza con mensaje claro.
4. Mes sin km o sin tickets: no divide por cero; queda sin calcular.
5. Gasto revisado dos veces o mes cerrado con ticket anulado: el costo cerrado no cambia sin reabrir.

## Tasks
1. **Servidor: viajes** (`ViajesServidor.gs`, `DespachosServidor.gs`, `KilometrajeServidor.gs`). Produces `despSalida(p{id,vehiculo,km,fechaHora,sinSenal})`, `despLlegada(p)` (cierra viaje), `despCerrarViaje(id,km,traspasar)`, `despViajeApp_()`, estado `PAUSADO` como evento en `despCambiarEstado`, `despDirectorio()`. Test: `test/t_viajes.js`.
2. **Servidor: PyG** (`PygServidor.gs`). `despGasto` con `viajeId,rutaId`; `pygRutas(f)`, `pygViaje(id)`, `pygRevisarGasto(id,accion,obs,cambios)`, `pygTickets(mes)`, `pygGuardarTicket(t)`, `pygAnularTicket(id)`, `pygCombustible(mes)`, `pygCerrarMes(mes,placa)`, `pygReabrirMes(mes,placa)`, `pygCostos(f)`, `despMapaEntregas(f)`. Rol `transporte`, módulo `pyg`. Test: `test/t_pyg.js`.
3. **App** (`app.js`, `index.html`, `sw.js`). Inicio (buscador, salida/llegada, preoperacional), Rutas (una entrega a la vez, pausar, gasto en la ruta), preoperacional de cualquier carro, sin mapa, coordenadas antes de enviar. Test: `pruebas-despachos.cjs`, `pruebas-integracion.cjs`.
4. **Portal** (`Pyg.html`, `Index.html`, `Despachos.html`, `PortalEstilos.html`). PyG con 4 pestañas (Gastos por aprobar, Tickets, Combustible del mes, Costo por viaje); viaje en "En ruta"; cerrar viaje; mapa de entregas en Estadísticas; quitar aprobar gasto y valor por km de Despachos. Test: render con datos de mentira en Chromium.
5. **Revisión final** por un revisor y entrega para pruebas.

Los archivos del portal viven en `/mnt/project-files/rediseno-viajes/portal/` (`antes/`, `nuevo/`, `test/`), no en este repositorio.
