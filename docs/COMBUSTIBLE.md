# Combustible: calibracion, deteccion e alerta en vivo

Rondo lee el nivel de combustible que publica la plataforma (Wialon / AE-Track),
lo convierte a litros con la calibracion real de cada sensor y busca **escalones
sostenidos** con la unidad parada. Cuando el escalon es firme avisa en vivo
(toast, voz, pitido, notificacion de escritorio e historial de Avisos).

Este documento explica el porque de cada decision, como se configura y como se
valida un sensor antes de confiar en sus alertas.

## 1. El dato: crudo no es litros

Los mensajes de Wialon traen el valor **crudo** del sensor (tipicamente el ADC
de 12 bits, `0..4095`). Los litros salen de la tabla de calibracion:

- `sens[].tbl`: lista de tramos `{x, a, b}`; en `x` el nivel es `a*x+b`.
- Si no hay `tbl`, se lee la tabla que algunas instalaciones guardan en la
  descripcion del sensor (`"tanque izq|1:0:70:5:176:10:..."`).
- Si tampoco hay tabla, se usa el crudo tal cual (sensores que ya publican
  litros).

Ejemplo real de la flota: un tanque de 390 L con tabla `0..4095`; el mensaje
`io_270 = 3679` son **~346 L**, no 3679 L. Comparar crudos contra umbrales en
litros hacia que cualquier ruido de 10 cuentas pareciera una descarga.

Ademas, una unidad puede traer **varios sensores sobre el mismo parametro**
(`DIESEL TOTAL` y `SENSOR COMBUSTIBLE DER` sobre `io_273`). Sumarlos contaria el
tanque dos veces. Rondo deduplica por parametro y prefiere el sensor que tiene
tabla de calibracion.

El nivel de la unidad es la **suma de sus tanques unicos**, que es el mismo
`*TOTAL*` que muestra la plataforma.

## 2. El detector: escalon, no diferencia entre muestras

Una diferencia entre dos muestras no distingue un robo del oleaje del tanque
(±15 L al frenar o al arrancar), del consumo (baja despacio y en marcha) ni del
sensor que pierde senal. Rondo v8.15 busca otra forma:

1. **Serie por minuto**: mediana de las muestras de cada minuto (absorbe el pico
   de un solo dato).
2. **Suavizado**: mediana movil de 9 minutos (quita el diente de sierra sin
   retrasar el escalon).
3. **Dos mesetas**: compara la mediana de los 30 minutos anteriores con la de
   los 15 posteriores. Las dos deben ser **estables** (MAD <= 3 L).
4. **Umbral adaptativo**: `max(25 L, 6 * sigma)` donde `sigma` es el ruido
   robusto del sensor (MAD de su residuo). Un sensor ruidoso exige mas litros;
   uno limpio se conforma con 25 L.
5. **Unidad parada**: la velocidad no puede superar 3 km/h entre el inicio del
   escalon y la confirmacion.
6. **Sin repostaje cercano**: una subida fuerte justo antes del escalon explica
   la caida (espuma que se asienta) y resta firmeza.
7. **Sin recuperacion**: si el nivel vuelve a la meseta alta en menos de 2 h, no
   fue una perdida (rebote, trasvase o salpicadura).

Solo se avisa cuando **no hay ninguna salvedad**:

| Salvedad | Significado |
| --- | --- |
| `sensor_perdido` | el nivel termina en ~0: el sensor perdio senal |
| `delta_imposible` | la caida supera la capacidad de los tanques |
| `tanque_unico` | con dos tanques, solo cae uno: mas pinta de sensor que de robo |
| `recupera` | el nivel vuelve: rebote o trasvase |
| `repostaje_cerca` | el escalon sigue a un repostaje |
| `movimiento` | la unidad se movia: consumo |
| `delta_bajo` | la caida no supera el umbral |

Cuando hay duda, el evento queda como **candidato** para el informe y **no**
genera aviso. Esa es la diferencia entre una alarma util y una alarma ruidosa.

El mismo detector se usa en tres sitios:

- la **alerta en vivo** (fragmento 61), que solo avisa de los eventos firmes;
- el **informe de perdida de combustible** con fuente *sensor propio*, que
  muestra firmes y candidatos con su veredicto y confianza;
- la **convergencia con carnada** con fuente *sensor propio*, que solo usa los
  eventos firmes para no formar puntos con falsos positivos.

El informe con fuente *plataforma* sigue leyendo la tabla nativa de descargas
(no hay serie cruda que analizar); alli se aplican los descartes de nivel 0,
sensores que no cuadran y movimiento que ya tenia el analisis.

La tabla de perdidas del informe agrega una columna **Veredicto** con el
resultado del detector y la confianza (por ejemplo `Robo 6/7`, `Rebote 5/7` o
`Fallo de sensor 5/7`). Los eventos con salvedades se muestran como candidatos
para revisarlos, pero no alimentan la carnada.

## 4.1 Hojas por incidencia (una por evento)

Cada incidencia del informe puede salir en su **propia hoja A4**, con:

- **Vehiculo, fecha, hora, incidencia, datos de la incidencia, chofer, zona,
  coordenadas y fuente**.
- Una **grafica del nivel** con las tres zonas sombreadas (**antes, durante la
  perdida y despues**), marcas de inicio y fin, litros y horas.
- Un **mapa de calles** (OpenStreetMap) con la traza de la unidad y el punto
  rojo de la incidencia. Si los tiles no cargan, cae a un croquis SVG con la
  traza, la escala y las coordenadas; en el pie quedan los enlaces a
  OpenStreetMap y Google Maps. El correo usa un mapa estatico (en espanol)
  para los clientes que no dibujan SVG.

El boton **Incidencias** del informe abre las hojas en pantalla y el **PDF**
las agrega al final, una por pagina. No hay tope practico: 200 incidencias son
200 hojas (el informe guarda detalle hasta 300; el resto se lista en la tabla).

Los criterios del informe de robo son **fijos** (no se editan en pantalla):
caida de **25 L** o mas, meseta estable de **30 min** antes y **15 min** despues,
unidad parada a **3 km/h** o menos, **sin recuperacion** en 2 h, ambos tanques de
acuerdo y confianza **5/7** como minimo. Los eventos que no cumplen no se
imprimen: quedan como candidatos en la tabla o en la pestana de descartados.

La grafica del correo usa QuickChart y el mapa estatico de Yandex; son solo
imagenes y no envian datos de la flota a Rondo.

### Chofer

La cuenta de Wialon de esta flota **no tiene conductores** (`avl_driver` vacio),
asi que no hay asignacion historica en la plataforma. Rondo permite llevar un
registro local en **Ajustes > Avisos > Choferes**, una linea por asignacion:

```
ECO, Nombre, desde, hasta
ECO-001, Juan Perez, 2026-11-01, 2026-11-30
ECO-002, Maria Lopez
```

Las fechas son ISO (`AAAA-MM-DD`) y opcionales: sin fechas, la asignacion vale
siempre; con fechas, se elige la que cubre la hora del evento. El informe y el
correo muestran el chofer vigente; si no hay registro, muestran
`Sin chofer registrado`. Si la plataforma devuelve un conductor actual, se usa
como respaldo y se marca `(Wialon, actual)`.

## 4.2 Correo

El correo de una alerta de combustible incluye los mismos campos (vehiculo,
fecha, hora, incidencia, datos y chofer) y las imagenes de la grafica y del
mapa. Los clientes de correo no dibujan SVG ni CSS de impresion: por eso la
grafica y el mapa viajan como imagenes (QuickChart y mapa estatico) y el texto
lleva los enlaces. Ver [CORREO.md](./CORREO.md).

## 3. Puntaje de confianza (0-7)

| Componente | Puntos |
| --- | --- |
| Volumen: >= 150 L / >= 80 L / >= 40 L | 3 / 2 / 1 |
| Mesetas muy estables (MAD <= 1.5 L) | 2 (1 si son solo estables) |
| Tanques de acuerdo (o un solo sensor) | 2 / 1 (`0` si discrepan) |
| Motor apagado | 1 |
| Horario nocturno (20:00-06:00) | 1 |

El aviso en vivo sale con `puntaje >= 4` y **cero salvedades**.

## 4. Alerta en vivo

- **Alcance** `vigiladas`: solo la lista seleccionada (la misma que usan las
  demas reglas).
- **Alcance** `flota`: todas las unidades con sensor de combustible y que esten
  reportando. Para no saturar la API se consulta un **lote** por ciclo y se rota.
- **Cadencia**: 60 s por defecto (configurable 15-900 s).
- **Primer arranque**: baja las ultimas 4 h de cada unidad para tener mesetas.
- **Confirmacion**: espera los 15 minutos posteriores al escalon; un pico se
  recupera en segundos, una descarga real se queda abajo.
- **Dedupe**: un evento se avisa una sola vez, aunque Rondo se recargue (se
  recuerda en `sessionStorage`).
- **Cooldown**: 3 h por unidad (configurable) para no repetir el mismo aviso.

El aviso usa el historial normal: severidad **critica**, texto con litros,
tiempo, niveles antes/despues, tanques afectados, motor y confianza. Si la voz
esta activada, tambien lo dice.

## 5. Configuracion

En **Ajustes > Reglas > Combustible en vivo**:

| Ajuste | Por defecto | Para que |
| --- | --- | --- |
| Vigilar combustible | apagado | interruptor maestro (`combustible.on`) |
| Alcance | vigiladas | `vigiladas` o `flota` |
| Caida minima (L) | 25 | umbral absoluto |
| Confirmacion (min) | 15 | meseta posterior |
| Consultar cada (s) | 60 | cadencia |
| Unidades por ciclo | 8 | rotacion cuando el alcance es flota |
| Confianza minima (0-7) | 4 | puntaje minimo |

Los detalles finos viven en `DEFAULTS.combustible` (`antMin`, `estabL`,
`ruidoK`, `recuperaMinVivo`, `repostajeL`, `capacidadVivo`, `cooldownVivoMin`,
`recenciaMin`, `arranqueMin`).

Antes de activarlo, revisa el **informe de combustible** (pestana Informe >
Perdida de combustible): alli estan el diagnostico de sensores y los eventos
candidatos.

## 6. Que se encontro en la flota (muestra de 45 unidades, 7 dias)

Se descargaron 45 unidades con sensor de nivel, ~250.000 mensajes, y se
compararon contra la tabla nativa de "Descargas de combustible" de la
plataforma (124 eventos en la muestra):

- **22 eventos** de la plataforma terminaban en **nivel 0**: perdida de senal
  del sensor, no robo (hasta 944 L "descargados" en un minuto con la unidad
  parada).
- **26 eventos** estaban en unidades con un tanque fijo en ~5 L (sensor roto):
  el total oscila cientos de litros al minuto y el informe nativo los marca
  como descarga.
- Varias unidades muestran **deriva lenta** del nivel durante la marcha
  (consumo real) que la tabla nativa recorta como "descarga" de 20-50 L.
- La mayoria de las caidas de 20-40 L en unidades ruidosas **no se sostienen**:
  el nivel vuelve en minutos.

Con el detector nuevo, la misma muestra deja **7 eventos firmes**:

| Patron | Unidades | Lectura |
| --- | --- | --- |
| Escalon de 115 L con los DOS tanques a la vez (-57.5 y -57.8 L), parada, tras 3.5 h de meseta | 1 | descarga real |
| Perdidas repetidas de 40-90 L, ambos tanques, en el mismo horario y en sitios distintos | 1 | fuga o robo recurrente |
| Escalon de 27 L, ambos tanques, parada | 1 | descarga probable |

Esto no significa que no haya mas robos: significa que el resto de la muestra
no tiene evidencia suficiente para afirmarlo sin arriesgar un falso positivo.

## 7. Limites y validacion

- **Sensor mal calibrado**: si la tabla no corresponde al tanque, los litros
  mienten. Valida en la plataforma que el nivel con el tanque lleno y vacio
  coincida con la capacidad real.
- **Un tanque fijo o saltando**: es un sensor roto. Rondo lo descarta, pero
  conviene repararlo: sin el, la unidad queda a ciegas.
- **Dos tanques que no bajan igual**: puede ser un trasvase o un sensor. Rondo
  no lo marca como firme.
- **Robo en marcha**: el detector exige unidad parada. Un sifonado con la unidad
  en movimiento no se avisa (es indistinguible del consumo con los datos
  actuales).
- **Primer arranque**: la primera media hora puede tardar en tener mesetas;
  a partir de ahi la vigilancia es continua.

## 8. Diagnostico rapido

1. **Informe > Perdida de combustible** con la fuente "Sensor propio": la
   columna de sensores dice `OK`, `Revisar`, `Defectuoso` o `Alterado`.
2. Si la unidad no aparece en la lista de vigiladas, revisa que tenga sensor de
   nivel (`fuel level`) en la plataforma.
3. Si el aviso no llega, comprueba en Ajustes que `Vigilar combustible` este
   activo, el alcance correcto y que la unidad este reportando (menos de 6 h).
