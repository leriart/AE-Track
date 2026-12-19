# Modo ligero (opt-in)

Rondo anade un **modo ligero** pensado para equipos modestos o sesiones donde
la SPA de AE-Track/Wialon se vuelve pesada. Es una vista superpuesta minima
(mapa Canvas 2D + lista virtualizada) que oculta el DOM de la plataforma
mientras esta activa y se alimenta del mismo refresco que ya usa Rondo. No
abre conexiones nuevas ni cambia el backend inexistente del proyecto.

La opcion vive en `DEFAULTS` como `modoLigero: false`: por defecto Rondo se
comporta igual que siempre y solo se activa si el operador lo pide.

## 1. Objetivo

- Reducir el coste de **DOM visible, layout y paint** cuando el operador solo
  necesita vigilar unidades sobre un mapa.
- Dibujar el mapa sin WebGL y sin marcadores DOM: un unico `<canvas>` 2D con
  tiles OSM cacheados y marcadores pintados en el propio lienzo.
- Listar la flota con **virtualizacion** (solo se crean las filas visibles)
  y un buscador/resumen que reutilizan los datos ya normalizados por Rondo.
- Mantener el modo ligero como **opt-in** y reversible en caliente, sin
  recargar la pagina ni tocar el estado persistido de la plataforma.
- Dejar el camino preparado para una **fase 2** de cliente independiente
  (Rondo Lite) donde la SPA anfitriona ni siquiera se cargue.

Lo que el modo ligero **no** pretende: sustituir a la SPA en memoria. Al ser un
userscript, la aplicacion anfitriona sigue cargada en el navegador; esta fase
reduce lo que se muestra y se repinta, no la RAM total del arbol de la SPA.

## 2. Por que Canvas 2D y no WebGL

El Chrome auditado en campo **falla al inicializar WebGL** (contexto perdido o
no disponible segun equipo/politica grafica). Ese fallo era el disparador del
bucle de reconstruccion/reintento del mapa tipo Mapbox: la vista intentaba
levantar WebGL una y otra vez y arrastraba CPU y memoria.

Decisiones:

- **Canvas 2D (`getContext('2d')`)**: disponible en todos los navegadores
  objetivo, sin drivers ni extensiones, con consumo estable y errores
  observables. No hay bucle de reintento por perdida de contexto grafico.
- **Sin librerias de mapas**: no se incorpora Mapbox/Leaflet/OpenLayers ni un
  bundle externo. Rondo sigue sin dependencias npm y sin CDN.
- **Proyeccion propia reutilizada**: se usan `rxMMLonX`, `rxMMLatY` y
  `rxMMPt` del fragmento `48-mapa-ruta.js` (misma proyeccion Web Mercator y
  mismo convenio de desplazamiento `ox/oy`), de modo que las coordenadas del
  modo ligero son coherentes con el resto del mapa de Rondo.
- **Tiles como imagenes**: las teselas OSM se descargan como `Image` y se
  dibujan con `drawImage`; si una tile aun no esta o falla la red, se pinta el
  fondo del mapa y se reintenta en el siguiente repintado, sin bloquear la UI.

## 3. Arquitectura y flujo de datos

El modo ligero es un fragmento nuevo `src/parts/63-modo-ligero.js` en el chunk
`ui` (despues de CSS y de las utilidades de mapa ya existentes), registrado en
`src/manifest.json`. Comparte el ambito unico del userscript: no hay modulos,
imports ni fugas a `window`.

Flujo de datos:

1. El **refresco existente** de Rondo (`refresh()`) sigue consultando la
   plataforma y normalizando la flota en `APP.unidades`. No se anade polling.
2. Justo despues de `APP.rev++`, `refresh()` llama a `rxLigeroSync()`. Si el
   modo no esta abierto, la llamada sale sin coste; si esta abierto, vuelve a
   pintar mapa, lista, resumen y ficha con los datos del ultimo refresco.
3. Los datos de flota llegan por los helpers ya existentes:
   `APP.unidades` con `parseUnitName`, `unitState`, `shouldWatch` y
   `watchDest`; las zonas desde `APP.zonas` (geometria con `_rxZonaPuntos` y
   `zoneAt` para la ficha).
4. `rxLigeroSync()` actualiza el DOM minimo (filas virtualizadas, contadores y
   ficha) y solicita un repintado del canvas. El canvas lee posiciones y
   zonas directamente de `APP` y de la cache de tiles.

No hay almacenamiento nuevo obligatorio: el estado de apertura vive en memoria
y la preferencia `modoLigero` se persiste por la via normal de `APP.config` /
`localStorage` con el prefijo de Rondo.

## 4. Componentes y responsabilidades

### 4.1 Interfaz DOM

| Elemento | Responsabilidad |
| --- | --- |
| `#rondo-ligero` | Overlay raiz del modo ligero; contiene mapa, controles, lista, resumen y ficha. |
| `#rlg-canvas` | Canvas 2D donde se pintan tiles, zonas y unidades; recibe pan/zoom y clics de seleccion. |
| `#rlg-mapa` | Contenedor del mapa (dimensiones, eventos de puntero y rueda). |
| `#rlg-lista` | Contenedor con scroll de la lista virtualizada de unidades. |
| `#rlg-espacio` | Espaciador de altura `total * 56px` que da el rango de scroll a la lista virtualizada. |
| `#rlg-buscar` | Buscador de texto para filtrar unidades de la lista. |
| `#rlg-resumen` | Contadores agregados de flota (visibles, vigiladas, estados). |
| `#rlg-card` | Ficha de la unidad seleccionada (nombre, estado y datos del refresco). |
| `#rlg-mas`, `#rlg-menos` | Zoom de un paso sobre el mapa. |
| `#rlg-fit` | Encaja la vista en las unidades/zonas disponibles. |
| `#rlg-salir` | Cierra el modo ligero y restaura el DOM de la plataforma. |
| `#rondo-ligero-css` | Hoja `<style>` inyectada una sola vez con los estilos del overlay. |

Mientras el modo esta activo, `document.body` lleva la clase
`rondo-ligero-activo` y los hijos directos del body ajenos al overlay reciben
`rondo-lg-oculto` (ocultacion del DOM pesado de la plataforma). Al cerrar se
retiran ambas marcas y se libera lo que no deba quedar vivo.

### 4.2 Funciones globales

| Funcion | Responsabilidad |
| --- | --- |
| `rxLigeroAbrir()` | Construye/muestra el overlay, inyecta CSS, oculta el DOM anfitrion, carga datos actuales y pinta. |
| `rxLigeroCerrar()` | Retira overlay, clases y listeners de la sesion; libera canvas y cache temporal. |
| `rxLigeroAlternar()` | Abre o cierra segun el estado actual. |
| `rxLigeroSync()` | Sincroniza la vista abierta con `APP.unidades`/`APP.zonas` tras el refresco; no-op si esta cerrado. |
| `rxLigeroClaveTile(z, x, y)` | Helper puro: clave estable de cache para una tile. |
| `rxLigeroRangoVisible(scrollTop, viewH, total, alto)` | Helper puro: primer/ultimo indice visible y desplazamiento de filas para la lista virtualizada. |
| `rxLigeroZoomEn(z, ox, oy, mx, my, nz)` | Helper puro: nuevo `ox/oy` al cambiar de zoom manteniendo fijo el punto del mapa bajo el cursor. |
| `rxLigeroZoomPaso(z, delta)` | Helper puro: aplica un paso de zoom con limites soportados. |
| `rxLigeroPonerTile(cache, clave, val, max)` | Inserta/actualiza una tile en la cache LRU con tope `max` (96). |
| `rxLigeroEtiqueta(info)` | Formatea el texto de una unidad/ficha a partir de los datos normalizados. |
| `rxLigeroClaseEstado(estado)` | Clasifica el estado de la unidad en la clase visual usada por lista y canvas. |

Los helpers puros (`rxLigeroClaveTile`, `rxLigeroRangoVisible`,
`rxLigeroZoomEn`, `rxLigeroZoomPaso`, `rxLigeroPonerTile`, `rxLigeroEtiqueta`,
`rxLigeroClaseEstado`) no tocan DOM ni red, por lo que se prueban de forma
aislada en las suites.

### 4.3 Render y cache de tiles

- El canvas se dimensiona con **DPR limitado a 2** (`min(devicePixelRatio, 2)`)
  para no multiplicar area de dibujo en pantallas de alta densidad.
- El viewport en pixeles CSS se convierte a rango de tiles `z/x/y`; solo se
  piden y dibujan las teselas visibles mas un margen de precarga.
- La cache de tiles es **LRU en memoria con maximo 96 imagenes**. Al superar
  el tope se descarta la menos usada (`rxLigeroPonerTile`), evitando el
  crecimiento sin limite que provocaba el problema anterior.
- Las tiles fallidas se marcan como error y no se reintentan en bucle; si
  salen de la cache LRU o se vuelve a abrir el modo, se pediran de nuevo.
- Zonas y unidades se dibujan en el mismo canvas (poligonos y circulos desde
  `APP.zonas` con `_rxZonaPuntos`, y marcadores por unidad coloreados con
  `rxLigeroClaseEstado`). No se crean marcadores DOM.

## 5. Presupuesto de memoria y rendimiento

| Recurso | Presupuesto | Comentario |
| --- | --- | --- |
| Cache de tiles | 96 imagenes como maximo | LRU; cada tile se reutiliza hasta que sale del tope. |
| Canvas | Backing store segun CSS x DPR, con DPR <= 2 | Un unico canvas; sin capas WebGL ni contextos extra. |
| Lista | Filas visibles + margen de overscan | Alto de fila fijo de **56 px**; `#rlg-espacio` mide `total * 56` px. |
| Filas DOM | `ceil(viewH / 56) + 2` (aprox.) | Solo las visibles; el resto no existe en el DOM. |
| Polling | 0 peticiones nuevas | Solo se repinta con el refresco existente de Rondo. |
| Listeners | Ligados al abrir | Pan/zoom/scroll/busqueda se retiran al cerrar. |

El rango visible se calcula con `rxLigeroRangoVisible(scrollTop, viewH,
total, alto)`, de modo que desplazar la lista reutiliza unas pocas filas y
no recrea la flota completa. El repintado del canvas se agenda por frame para
coalescer pan, zoom y refrescos simultaneos.

## 6. Integracion y activacion opt-in

- **Configuracion**: clave `modoLigero: false` en `DEFAULTS`
  (`07-valores-por-defecto.js`). Se lee desde `APP.config.modoLigero`; nunca
  directamente de `localStorage`.
- **Boton**: `#rondo-ligero` en las herramientas del panel, construido en
  `34-ui-build.js`; su binding se registra en `44-eventos.js` y llama a
  `rxLigeroAlternar()`.
- **Ajustes**: casilla `#c-modo-ligero` en Ajustes, asociada a la clave
  `modoLigero`. Al cambiarla se actualiza `APP.config` y se persiste por la
  via normal de configuracion; si el modo esta abierto, se mantiene coherente
  con el estado de la casilla.
- **Refresco**: gancho `rxLigeroSync()` dentro de `refresh()`, justo despues
  de `APP.rev++` (fragmento `27-refresh.js`).
- **Arranque**: en `init` (`47-init.js`), si `APP.config.modoLigero` es
  verdadero, se abre el modo automaticamente con `rxLigeroAbrir()`.
- **Coordenadas**: se reutilizan `rxMMLonX`, `rxMMLatY` y `rxMMPt` de
  `48-mapa-ruta.js`.
- **Datos**: `APP.unidades` con `parseUnitName`, `unitState`, `shouldWatch` y
  `watchDest`; `APP.zonas` con `_rxZonaPuntos` y `zoneAt` cuando existan.

Al estar apagado por defecto, ningun operador ve cambios hasta pulsar el boton
o marcar la casilla. Cerrar con `#rlg-salir`, con `rxLigeroCerrar()` o con
`rxLigeroAlternar()` restaura el DOM anfitrion sin recargar.

## 7. Fases de implementacion

### Fase 1 (implementada)

- Fragmento `src/parts/63-modo-ligero.js` en chunk `ui` y registro en
  `src/manifest.json`.
- Contrato de funciones y elementos DOM descrito en este documento.
- Mapa Canvas 2D con tiles OSM, cache LRU de 96 imagenes y proyeccion
  compartida con `48-mapa-ruta.js`.
- Lista virtualizada de filas de 56 px con buscador, resumen y ficha.
- Ocultacion del DOM de la plataforma con `rondo-ligero-activo` y
  `rondo-lg-oculto`; cierre limpio.
- Integracion opt-in: boton `#rondo-ligero`, casilla `#c-modo-ligero`,
  `modoLigero` en `DEFAULTS`, gancho `rxLigeroSync()` en `refresh()` y
  auto-apertura en `init` si la configuracion lo pide.
- Pruebas de helpers puros y de integracion del contrato.

### Fase 2 (cliente independiente, Rondo Lite)

Pendiente y fuera de este cambio. Objetivo: eliminar la SPA anfitriona
cargada en memoria para reducir la RAM total, no solo el DOM visible/paint.
Implica un cliente autonomo (pagina propia o shell minimo) que hable con las
mismas fuentes de datos de la plataforma manteniendo las reglas de Rondo
(opt-in, sin backend propio, privacidad primero) y reutilizando la logica de
proyeccion, cache y helpers del modo ligero. Se documentara en su momento con
su propio contrato y plan de migracion.

## 8. Riesgos y limitaciones

- **La SPA sigue en memoria**: es un userscript; `rondo-lg-oculto` y
  `rondo-ligero-activo` reducen DOM visible, layout/paint y marcadores DOM,
  pero no descargan el codigo ni el estado de la plataforma. La reduccion de
  RAM total queda para la fase 2.
- **Dependencia del refresco existente**: si la plataforma deja de entregar
  datos o el refresco de Rondo se pausa, el modo ligero muestra el ultimo
  estado conocido; no hay polling propio que lo mantenga vivo.
- **Red y tiles**: sin conexion o con tiles OSM lentas, el mapa queda con
  fondo y unidades/zonas dibujadas; no debe romper la vista ni bloquear la
  lista.
- **Tiles externas**: las teselas se piden a OpenStreetMap como el resto de
  servicios publicos del proyecto; conviene respetar su uso razonable y no
  abrir varias pestanas del modo ligero a la vez sin necesidad.
- **Dominio del DOM anfitrion**: ocultar hijos directos del body parte de la
  estructura esperada de AE-Track/Wialon. Si la plataforma cambia su wrapper
  raiz o inserta nodos nuevos con el modo activo, deben quedar cubiertos por
  la clase `rondo-lg-oculto` o el overlay podria solaparse con contenido
  visible.
- **Alto de fila fijo**: la virtualizacion asume filas de 56 px; cambiar el
  CSS a otra altura exige actualizar el calculo de `rxLigeroRangoVisible` y
  `#rlg-espacio`.
- **Rendimiento grafico**: en areas con muchas unidades o zonas muy densas el
  repintado 2D puede degradarse; se mitiga con coalescencia por frame,
  simplicidad de trazos y DPR <= 2, no con WebGL.
- **Accesibilidad y teclado**: el overlay debe conservar foco razonable y no
  dejar al operador atrapado; cerrar con `#rlg-salir` y `rxLigeroCerrar()`
  debe devolver el foco al panel de Rondo cuando aplique.

## 9. Plan de verificacion

1. **Build y suites base**
   - `node scripts/build.mjs --mode=bundle --out build/rondo.bundle.js`
   - `node scripts/test-all.mjs`
   - El bundle compila, `syntax.test.js` y las suites existentes siguen en
     verde; `settings.test.js` reconoce `modoLigero` en `DEFAULTS`.
2. **Helpers puros (suite nueva o ampliada)**
   - `rxLigeroClaveTile(z, x, y)`: claves distintas por z/x/y y estables.
   - `rxLigeroRangoVisible(scrollTop, viewH, total, alto)`: borde superior,
     borde inferior, lista vacia, scroll al final y `total` menor que las
     filas visibles; siempre dentro de `[0, total)`.
   - `rxLigeroZoomEn(z, ox, oy, mx, my, nz)`: el punto `(mx, my)` cae sobre
     la misma coordenada antes y despues del cambio de zoom; `nz == z` no
     altera offsets.
   - `rxLigeroZoomPaso(z, delta)`: respeta zoom minimo/maximo y pasos
     invalidos.
   - `rxLigeroPonerTile(cache, clave, val, max)`: insercion, reuso por LRU,
     actualizacion de existente y expulsion al superar 96.
   - `rxLigeroEtiqueta(info)` y `rxLigeroClaseEstado(estado)`: casos felices,
     datos ausentes y estados conocidos/desconocidos.
3. **Integracion del contrato**
   - Tras `rxLigeroAbrir()` existen `#rondo-ligero`, `#rlg-canvas`, `#rlg-mapa`,
     `#rlg-lista`, `#rlg-espacio`, `#rlg-buscar`, `#rlg-resumen`, `#rlg-card`,
     `#rlg-mas`, `#rlg-menos`, `#rlg-fit`, `#rlg-salir` y la hoja
     `#rondo-ligero-css`.
   - `document.body` tiene `rondo-ligero-activo` y los hijos directos ocultados
     llevan `rondo-lg-oculto`; al cerrar desaparecen y no quedan listeners
     duplicados tras abrir/cerrar varias veces.
   - `rxLigeroSync()` con el modo cerrado no modifica el DOM ni pinta; con el
     modo abierto refleja cambios de `APP.unidades`/`APP.zonas` y `APP.rev` sin
     crear filas de mas alla del rango visible.
4. **Prueba manual en navegador (AE-Track/Wialon)**
   - Activar `modoLigero` en Ajustes o con `#rondo-ligero`; recargar con la
     casilla marcada y comprobar auto-apertura.
   - Verificar que el canvas usa `2d` (no WebGL), que no hay bucle de
     reintentos en consola, que `devicePixelRatio` se limita a 2 y que el
     numero de tiles en cache no supera 96 al navegar de forma sostenida.
   - Comprobar lista virtualizada con flota grande: solo filas visibles en el
     DOM, scroll fluido, buscador y seleccion actualizan `#rlg-card`.
   - Probar `#rlg-mas`, `#rlg-menos`, `#rlg-fit`, pan/zoom con rueda y
     arrastre, y cierre con `#rlg-salir` restaurando el panel y el mapa de la
     plataforma.
   - Escenario sin red o con tiles fallidas: la UI sigue operativa y no lanza
     errores no capturados.
