/*
 * Pruebas del modo ligero (fragmento 63): pantalla completa con canvas 2D
 * y tiles de OpenStreetMap, lista virtualizada y sincronizacion con la
 * configuracion, el refresco y el arranque.
 *
 * Las funciones puras se extraen del bundle y se ejecutan sin DOM ni red.
 * El resto son comprobaciones de la fuente y del manifiesto.
 */
'use strict';

const fs = require('fs');
const path = require('path');
const { ARCHIVO, src, raiz } = require('./_source.js');

function extraerFuncion(nombre) {
    const rx = new RegExp('\\bfunction\\s+' + nombre + '\\s*\\(');
    const m = rx.exec(src);
    if (!m) return '';
    const i = m.index;
    let depth = 0, started = false;
    for (let j = i; j < src.length; j++) {
        const c = src[j];
        if (c === '{') { depth++; started = true; }
        else if (c === '}') { depth--; if (started && depth === 0) return src.slice(i, j + 1); }
    }
    return '';
}
function extraerConst(nombre) {
    const rx = new RegExp('\\bconst\\s+' + nombre + '\\b');
    const m = rx.exec(src);
    if (!m) return '';
    const i = m.index;
    const f = src.indexOf(';', i);
    if (f < 0) return '';
    return src.slice(i, f + 1);
}

// Quita comentarios para que una mencion en documentacion no cuente como
// uso real (y no marque en falso el veto a WebGL). Respeta las URLs https://.
function sinComentarios(txt) {
    return String(txt || '')
        .replace(/\/\*[\s\S]*?\*\//g, ' ')
        .replace(/(^|[^:])\/\/[^\n]*/g, '$1');
}

const partes = [
    extraerConst('RX_LIGERO_FILA'),
    extraerConst('RX_LIGERO_TILES_MAX'),
    extraerConst('RX_LIGERO_ZOOM_MIN'),
    extraerConst('RX_LIGERO_ZOOM_MAX'),
    extraerFuncion('rxLigeroClaveTile'),
    extraerFuncion('rxLigeroRangoVisible'),
    extraerFuncion('rxLigeroZoomEn'),
    extraerFuncion('rxLigeroZoomPaso'),
    extraerFuncion('rxLigeroPonerTile'),
    extraerFuncion('rxLigeroEtiqueta'),
    extraerFuncion('rxLigeroClaseEstado')
];
if (partes.some((p) => !p)) {
    console.error('No se encontro el modo ligero en ' + ARCHIVO);
    process.exit(1);
}
const code = partes.join('\n') +
    '\nreturn { RX_LIGERO_FILA, RX_LIGERO_TILES_MAX, RX_LIGERO_ZOOM_MIN, RX_LIGERO_ZOOM_MAX,' +
    ' rxLigeroClaveTile, rxLigeroRangoVisible, rxLigeroZoomEn, rxLigeroZoomPaso,' +
    ' rxLigeroPonerTile, rxLigeroEtiqueta, rxLigeroClaseEstado };';
// El fragmento puede usar el helper clamp() del ambito compartido.
const mod = new Function('clamp', code)(
    (v, lo, hi) => Math.min(Math.max(v, lo), hi)
);

let fallos = 0;
function ok(nombre, cond, extra) {
    if (cond) console.log('ok    - ' + nombre);
    else { fallos++; console.log('FALLO - ' + nombre + (extra ? ' (' + extra + ')' : '')); }
}

// ── Constantes ─────────────────────────────────────────────────────────
ok('constantes: fila de 56 px',
    mod.RX_LIGERO_FILA === 56, 'valor=' + mod.RX_LIGERO_FILA);
ok('constantes: tope de 96 tiles en cache',
    mod.RX_LIGERO_TILES_MAX === 96, 'valor=' + mod.RX_LIGERO_TILES_MAX);
ok('constantes: zoom minimo 3',
    mod.RX_LIGERO_ZOOM_MIN === 3, 'valor=' + mod.RX_LIGERO_ZOOM_MIN);
ok('constantes: zoom maximo 19',
    mod.RX_LIGERO_ZOOM_MAX === 19, 'valor=' + mod.RX_LIGERO_ZOOM_MAX);

// ── Clave de tile ──────────────────────────────────────────────────────
ok('tile: clave z/x/y',
    mod.rxLigeroClaveTile(5, 10, 12) === '5/10/12');
ok('tile: clave con ceros validos',
    mod.rxLigeroClaveTile(0, 0, 0) === '0/0/0',
    JSON.stringify(mod.rxLigeroClaveTile(0, 0, 0)));

// ── Ventana virtual de la lista ────────────────────────────────────────
{
    const r = mod.rxLigeroRangoVisible(0, 300, 100, 56);
    ok('rango: ejemplo del contrato (ini 0, fin ~7)',
        r && r.ini === 0 && r.fin >= 6 && r.fin <= 8,
        JSON.stringify(r));

    const medio = mod.rxLigeroRangoVisible(560, 300, 100, 56);
    ok('rango: overscan de una fila arriba y abajo',
        medio && medio.ini === 9 && medio.fin === 17,
        JSON.stringify(medio));

    const grande = mod.rxLigeroRangoVisible(100000, 300, 100, 56);
    ok('rango: scrollTop grande se acota a [0,total]',
        grande && grande.ini >= 0 && grande.ini <= 100 &&
        grande.fin === 100 && grande.ini <= grande.fin,
        JSON.stringify(grande));

    const corta = mod.rxLigeroRangoVisible(0, 300, 2, 56);
    ok('rango: lista corta no supera total',
        corta && corta.ini === 0 && corta.fin === 2,
        JSON.stringify(corta));

    const sinFilas = [
        mod.rxLigeroRangoVisible(0, 300, 0, 56),
        mod.rxLigeroRangoVisible(0, 300, -1, 56),
        mod.rxLigeroRangoVisible(0, 300, NaN, 56),
        mod.rxLigeroRangoVisible(0, 300, null, 56)
    ];
    ok('rango: total vacio o invalido devuelve {0,0}',
        sinFilas.every((x) => x && x.ini === 0 && x.fin === 0),
        JSON.stringify(sinFilas));

    const medidasMalas = [
        mod.rxLigeroRangoVisible(0, 0, 100, 56),
        mod.rxLigeroRangoVisible(0, 300, 100, 0),
        mod.rxLigeroRangoVisible(0, 300, 100, -10)
    ];
    ok('rango: vista o alto invalido devuelve {0,0}',
        medidasMalas.every((x) => x && x.ini === 0 && x.fin === 0),
        JSON.stringify(medidasMalas));
}

// ── Zoom centrado en el cursor ─────────────────────────────────────────
{
    const dentro = mod.rxLigeroZoomEn(5, 100, 200, 50, 80, 6);
    ok('zoom: acercar mantiene el punto bajo el cursor',
        dentro && dentro.z === 6 && dentro.ox === 250 && dentro.oy === 480,
        JSON.stringify(dentro));

    const fuera = mod.rxLigeroZoomEn(6, 100, 200, 50, 80, 5);
    ok('zoom: alejar mantiene el punto bajo el cursor',
        fuera && fuera.z === 5 && fuera.ox === 25 && fuera.oy === 60,
        JSON.stringify(fuera));

    const igual = mod.rxLigeroZoomEn(7, 10, 20, 30, 40, 7);
    ok('zoom: mismo nivel no desplaza el mapa',
        igual && igual.z === 7 && igual.ox === 10 && igual.oy === 20,
        JSON.stringify(igual));
}

// ── Pasos de zoom con limites ──────────────────────────────────────────
ok('zoom paso: suma y resta dentro del rango',
    mod.rxLigeroZoomPaso(5, 1) === 6 && mod.rxLigeroZoomPaso(5, -1) === 4);
ok('zoom paso: recorta en el maximo',
    mod.rxLigeroZoomPaso(19, 1) === 19 && mod.rxLigeroZoomPaso(18, 5) === 19);
ok('zoom paso: recorta en el minimo',
    mod.rxLigeroZoomPaso(3, -1) === 3 && mod.rxLigeroZoomPaso(6, -5) === 3);
ok('zoom paso: delta 0 conserva el nivel',
    mod.rxLigeroZoomPaso(9, 0) === 9 && mod.rxLigeroZoomPaso(1, 0) === 3);

// ── Cache LRU de tiles ─────────────────────────────────────────────────
{
    const cache = new Map();
    const v1 = { id: 1 }, v2 = { id: 2 }, v3 = { id: 3 }, v1b = { id: '1b' }, v4 = { id: 4 };
    const r1 = mod.rxLigeroPonerTile(cache, 'a', v1, 3);
    const r2 = mod.rxLigeroPonerTile(cache, 'b', v2, 3);
    const r3 = mod.rxLigeroPonerTile(cache, 'c', v3, 3);
    ok('tile cache: llena sin podar',
        r1 === 0 && r2 === 0 && r3 === 0 && cache.size === 3 &&
        Array.from(cache.keys()).join(',') === 'a,b,c',
        Array.from(cache.keys()).join(','));

    const r4 = mod.rxLigeroPonerTile(cache, 'a', v1b, 3);
    ok('tile cache: reinsertar mueve la clave al final sin quitar',
        r4 === 0 && cache.size === 3 && cache.get('a') === v1b &&
        Array.from(cache.keys()).join(',') === 'b,c,a',
        Array.from(cache.keys()).join(','));

    const r5 = mod.rxLigeroPonerTile(cache, 'd', v4, 3);
    ok('tile cache: al superar el tope quita la mas antigua',
        r5 === 1 && cache.size === 3 && !cache.has('b') &&
        Array.from(cache.keys()).join(',') === 'c,a,d',
        'r=' + r5 + ' keys=' + Array.from(cache.keys()).join(','));

    const cacheImg = new Map();
    const img = { onload: () => {}, onerror: () => {} };
    mod.rxLigeroPonerTile(cacheImg, 'viejo', { img }, 1);
    const quitados = mod.rxLigeroPonerTile(cacheImg, 'nuevo', { img: null }, 1);
    ok('tile cache: limpia onload/onerror del tile podado',
        quitados === 1 && !cacheImg.has('viejo') && !img.onload && !img.onerror,
        'quitados=' + quitados);

    let sinRomper = false;
    try {
        const cachePlano = new Map();
        mod.rxLigeroPonerTile(cachePlano, 'x', {}, 1);
        const r = mod.rxLigeroPonerTile(cachePlano, 'y', {}, 1);
        sinRomper = r === 1 && cachePlano.size === 1 && cachePlano.has('y');
    } catch (_) { sinRomper = false; }
    ok('tile cache: podar un valor sin img no rompe', sinRomper);
}

// ── Etiqueta y clase de estado ─────────────────────────────────────────
ok('etiqueta: prefiere economico',
    mod.rxLigeroEtiqueta({ eco: '123', placa: 'ABC', nombre: 'N', id: 9 }) === '123');
ok('etiqueta: placa si falta economico',
    mod.rxLigeroEtiqueta({ eco: '', placa: 'XYZ', nombre: 'N', id: 9 }) === 'XYZ');
ok('etiqueta: nombre si faltan economicos y placa',
    mod.rxLigeroEtiqueta({ eco: null, placa: null, nombre: 'Unidad', id: 9 }) === 'Unidad');
ok('etiqueta: id como ultimo recurso (incluye 0) y vacio si null',
    mod.rxLigeroEtiqueta({ id: 42 }) === '42' &&
    mod.rxLigeroEtiqueta({ id: 0 }) === '0' &&
    mod.rxLigeroEtiqueta({ id: null }) === '' &&
    mod.rxLigeroEtiqueta({}) === '');

ok('estado: moviendo/detenida/offline',
    mod.rxLigeroClaseEstado('moviendo') === 'mov' &&
    mod.rxLigeroClaseEstado('detenida') === 'det' &&
    mod.rxLigeroClaseEstado('offline') === 'off');
ok('estado: desconocido cae en off',
    mod.rxLigeroClaseEstado('otro') === 'off' &&
    mod.rxLigeroClaseEstado('') === 'off' &&
    mod.rxLigeroClaseEstado(null) === 'off' &&
    mod.rxLigeroClaseEstado(undefined) === 'off');

// ── Fuente y manifiesto ────────────────────────────────────────────────
let frag = '';
try {
    frag = fs.readFileSync(path.join(raiz, 'src', 'parts', '63-modo-ligero.js'), 'utf8');
} catch (_) { frag = ''; }
if (!frag) {
    console.error('No se encontro src/parts/63-modo-ligero.js');
    process.exit(1);
}
const limpio = sinComentarios(frag);

let manifest = null;
try { manifest = JSON.parse(fs.readFileSync(path.join(raiz, 'src', 'manifest.json'), 'utf8')); } catch (_) { manifest = null; }
ok('manifest: registra 63-modo-ligero.js en chunk ui',
    !!(manifest && Array.isArray(manifest.parts) &&
        manifest.parts.some((p) => p.file === '63-modo-ligero.js' && p.chunk === 'ui')));

// Overlay / canvas 2D y tiles OSM
ok('overlay: canvas 2D (sin WebGL)',
    /getContext\(\s*['"]2d['"]\s*\)/.test(limpio) &&
    !/getContext\s*\(\s*['"](?:experimental-)?webgl/i.test(limpio));
ok('overlay: canvas con id rlg-canvas',
    /rlg-canvas/.test(limpio));
ok('tiles: URL de OpenStreetMap',
    /https:\/\/tile\.openstreetmap\.org\//.test(limpio));
ok('tiles: usa RX_LIGERO_TILES_MAX en la carga/poda',
    (limpio.match(/RX_LIGERO_TILES_MAX/g) || []).length >= 2 &&
    (limpio.match(/rxLigeroPonerTile\s*\(/g) || []).length >= 2);
ok('overlay: limita el DPR (Math.min con 2 o equivalente)',
    /Math\.min\(\s*2\s*,/.test(limpio) ||
    /Math\.min\([^)]*\b2\b[^)]*\)/.test(limpio) ||
    /(?:devicePixelRatio|dpr)[\s\S]{0,80}\b2\b/.test(limpio));

// Lista virtualizada
ok('lista virtualizada: llama a rxLigeroRangoVisible',
    (limpio.match(/rxLigeroRangoVisible\s*\(/g) || []).length >= 2);
ok('lista virtualizada: espaciador rlg-espacio y contenedor rlg-lista',
    /rlg-espacio/.test(limpio) && /rlg-lista/.test(limpio));
ok('lista virtualizada: dimensiona filas con RX_LIGERO_FILA',
    (limpio.match(/RX_LIGERO_FILA/g) || []).length >= 2);
ok('lista virtualizada: reutiliza filas visibles (no un nodo por unidad)',
    /filasDOM/.test(limpio) && /rxLigeroCrearFila/.test(limpio) &&
    /filasDOM\.length\s*</.test(limpio));

// Aislamiento de la pagina
ok('pagina: oculta hijos del body con rondo-lg-oculto y los restaura',
    /rondo-lg-oculto/.test(limpio) &&
    (/(?:classList\.(?:remove|toggle)|removeAttribute)\([^)]*rondo-lg-oculto/.test(limpio) ||
     /rondo-lg-oculto[\s\S]{0,160}(?:classList\.remove|removeAttribute)/.test(limpio)));
ok('pagina: marca el body con rondo-ligero-activo',
    /rondo-ligero-activo/.test(limpio) &&
    /(?:body|body\.classList)[\s\S]{0,120}rondo-ligero-activo/.test(limpio));

// Integracion con ajustes, eventos, refresco e init
ok('DEFAULTS incluye modoLigero: false',
    /modoLigero\s*:\s*false/.test(src));
ok('Ajustes guarda cf.modoLigero',
    /cf\.modoLigero\b/.test(src));
ok('boton rondo-ligero con binding rxLigeroAlternar',
    /rondo-ligero/.test(src) &&
    (src.match(/rxLigeroAlternar/g) || []).length >= 2);
{
    const refreshSrc = extraerFuncion('refresh');
    ok('refresh llama a rxLigeroSync',
        !!refreshSrc && /rxLigeroSync\s*\(/.test(refreshSrc));
    const initSrc = extraerFuncion('init');
    ok('init abre el modo ligero si APP.config.modoLigero',
        !!initSrc && /APP\.config\.modoLigero/.test(initSrc) &&
        /rxLigero\w*\s*\(/.test(initSrc));
}

// Geometria existente y cero dependencias
ok('geometria: reutiliza rxMMLonX, rxMMLatY y rxMMPt',
    /\brxMMLonX\s*\(/.test(limpio) &&
    /\brxMMLatY\s*\(/.test(limpio) &&
    /\brxMMPt\s*\(/.test(limpio));
ok('sin dependencias ni imports en el fragmento',
    !/\b(?:import|export)\s/.test(limpio) &&
    !/\brequire\s*\(/.test(limpio) &&
    !/\beval\s*\(/.test(limpio));

console.log(fallos ? ('\n' + fallos + ' fallo(s)') : '\nTodos los tests pasaron');
process.exit(fallos ? 1 : 0);
