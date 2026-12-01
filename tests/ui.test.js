/*
 * Pruebas de los helpers de UI de Rondo: ordenamiento, estado vacio y escala.
 */
'use strict';

const fs = require('fs');
const path = require('path');

const { ARCHIVO, src } = require('./_source.js');

function bloque(inicio, fin) {
    const i = src.indexOf(inicio);
    const f = src.indexOf(fin, i);
    if (i < 0 || f < 0) {
        console.error('No se encontro el bloque "' + inicio + '" en ' + ARCHIVO);
        process.exit(1);
    }
    return src.slice(i, f);
}

// valorOrden + cmpOrd + actualizarCabecerasOrden usan zoneAt y odometroDe.
const codeOrden =
    'function esc(v){return String(v==null?"":v).replace(/[&<>"\']/g,function(c){return {"&":"&amp;","<":"&lt;",">":"&gt;","\\"":"&quot;","\'":"&#39;"}[c];});}\n' +
    'const zoneAt = (lat, lon) => (lat == null ? "" : "ZONA_" + lat);\n' +
    'const odometroDe = (info) => ({ m: (info.kmi || 0) * 1000 });\n' +
    bloque('function valorOrden', 'function actualizarCabecerasOrden') +
    '\nreturn {valorOrden, cmpOrd};';
const mod = new Function(codeOrden)();

// emptyState + setHtml + invalidarHtml.
const codeEmpty =
    'function esc(v){return String(v==null?"":v).replace(/[&<>"\']/g,function(c){return {"&":"&amp;","<":"&lt;",">":"&gt;","\\"":"&quot;","\'":"&#39;"}[c];});}\n' +
    bloque('function emptyState', 'function abrirBienvenida') +
    '\nreturn {emptyState, setHtml, invalidarHtml};';
const modEmpty = new Function(codeEmpty)();

// normalizarEscala usa ESCALAS_UI.
const codeEsc =
    bloque('const ESCALAS_UI', 'function nmActivo') +
    '\nreturn {normalizarEscala, ESCALAS_UI};';
const modEsc = new Function(codeEsc)();

let fallos = 0;
function ok(nombre, cond, extra) {
    if (cond) console.log('ok    - ' + nombre);
    else { fallos++; console.log('FALLO - ' + nombre + (extra ? ' (' + extra + ')' : '')); }
}

// valorOrden por columna.
ok('valorOrden eco devuelve el economico',
    mod.valorOrden({ info: { eco: '4381' }, st: { lat: 0, lon: 0 } }, 'eco') === '4381');
ok('valorOrden vel devuelve numero',
    mod.valorOrden({ info: { eco: '4381' }, st: { vel: 40, lat: 0, lon: 0 } }, 'vel') === 40);
ok('valorOrden edad devuelve edadMin',
    mod.valorOrden({ info: { eco: '4381' }, st: { edadMin: 12, lat: 0, lon: 0 } }, 'edad') === 12);
ok('valorOrden edad null -> Infinity',
    mod.valorOrden({ info: { eco: '4381' }, st: { edadMin: null, lat: 0, lon: 0 } }, 'edad') === Infinity);
ok('valorOrden zona usa zoneAt',
    mod.valorOrden({ info: { eco: '4381' }, st: { lat: 19, lon: 0 } }, 'zona') === 'ZONA_19');
ok('valorOrden odo convierte metros',
    mod.valorOrden({ info: { eco: '4381', kmi: 7 }, st: { lat: 0, lon: 0 } }, 'odo') === 7000);

ok('cmpOrd numerico ascendente', mod.cmpOrd(1, 2) < 0 && mod.cmpOrd(5, 3) > 0);
ok('cmpOrd strings natural (ecos)', mod.cmpOrd('10', '2') > 0,
    'esperado 10 > 2 en orden natural');
ok('cmpOrd strings alfabetico', mod.cmpOrd('ABC', 'ABD') < 0);
ok('cmpOrd iguales', mod.cmpOrd(4, 4) === 0);

function U(eco, placa, estado, edad, vel, lat, kmi) {
    return { info: { eco, placa, nombre: eco, kmi }, st: { estado, edadMin: edad, vel, lat, lon: 0 } };
}
const lista = [
    U('10', 'ZZZ', 'moviendo', 1, 10, 19, 1),
    U('2', 'AAA', 'detenida', 5, 0, 20, 30),
    U('100', 'MMM', 'offline', 9, 0, null, 5)
];
const porEco = lista.slice().sort((a, b) => mod.cmpOrd(mod.valorOrden(a, 'eco'), mod.valorOrden(b, 'eco')));
ok('orden por eco natural: 2 < 10 < 100',
    porEco.map((x) => x.info.eco).join(',') === '2,10,100', porEco.map((x) => x.info.eco).join(','));
const porVel = lista.slice().sort((a, b) => mod.cmpOrd(mod.valorOrden(b, 'vel'), mod.valorOrden(a, 'vel')));
ok('orden por velocidad descendente: 10,0,0',
    porVel.map((x) => x.st.vel).join(',') === '10,0,0', porVel.map((x) => x.st.vel).join(','));

// emptyState.
const e = modEmpty.emptyState('X', 'Sin <unidades>', 'Prueba & demo');
ok('emptyState incluye clase rondo-vacio', e.indexOf('rondo-vacio') >= 0);
ok('emptyState escapa el titulo', e.indexOf('Sin &lt;unidades&gt;') >= 0, e);
// La pista es HTML controlado por el script (admite <b>, etc.), no se escapa.
ok('emptyState conserva HTML en la pista', e.indexOf('Prueba & demo') >= 0);
ok('emptyState renderiza el icono', e.indexOf('>X<') >= 0);

// setHtml: solo reescribe el DOM cuando el contenido cambia.
const fake = { id: 'probando', innerHTML: '' };
ok('setHtml: primer render escribe', modEmpty.setHtml(fake, '<b>A</b>') === true && fake.innerHTML === '<b>A</b>');
ok('setHtml: mismo HTML no reescribe', modEmpty.setHtml(fake, '<b>A</b>') === false && fake.innerHTML === '<b>A</b>');
ok('setHtml: HTML distinto si reescribe', modEmpty.setHtml(fake, '<b>B</b>') === true && fake.innerHTML === '<b>B</b>');
modEmpty.invalidarHtml('probando');
ok('setHtml: invalidar fuerza reescritura', modEmpty.setHtml(fake, '<b>B</b>') === true);
ok('setHtml: elemento nulo no rompe', modEmpty.setHtml(null, 'x') === false);

// Escala de interfaz (accesibilidad).
ok('normalizarEscala: 1 -> 1', modEsc.normalizarEscala(1) === 1);
ok('normalizarEscala: "1.15" -> 1.15', modEsc.normalizarEscala('1.15') === 1.15);
ok('normalizarEscala: 1.2 -> 1.15 (mas cercano)', modEsc.normalizarEscala(1.2) === 1.15);
ok('normalizarEscala: 1.4 -> 1.3', modEsc.normalizarEscala(1.4) === 1.3);
ok('normalizarEscala: 1.6 -> 1.5', modEsc.normalizarEscala(1.6) === 1.5);
ok('normalizarEscala: no numerico -> 1', modEsc.normalizarEscala('x') === 1 && modEsc.normalizarEscala(undefined) === 1);
ok('normalizarEscala: 999 -> 1.5', modEsc.normalizarEscala(999) === 1.5);
ok('ESCALAS_UI tiene 4 niveles', modEsc.ESCALAS_UI.length === 4);

/* ── Chequeos estructurales de la UI ────────────────────────────
 * Previenen regresiones en el cambio de pestanas, el modo sidebar
 * unico y la lista de unidades en tarjetas.
 */
// setTab debe incluir las 7 pestanas (incluida 'riesgo').
const mSetTab = src.match(/const ids = \[([^\]]*)\];/);
ok('setTab declara un arreglo de pestanas', !!mSetTab);
if (mSetTab) {
    const ids = mSetTab[1].split(',').map((s) => s.trim().replace(/['"]/g, '')).filter(Boolean);
    // Geocercas y zonas de riesgo se fusionaron en la pestana 'zonas'.
    ['dash', 'unidades', 'alertas', 'rutas', 'caravana', 'zonas'].forEach((t) => {
        ok('setTab incluye "' + t + '"', ids.indexOf(t) >= 0, ids.join(','));
    });
}
// Los 6 contenedores deben existir en el HTML del panel.
['dash', 'unidades', 'alertas', 'rutas', 'caravana', 'zonas'].forEach((t) => {
    ok('HTML tiene rondo-wrap-' + t, src.indexOf("id=\"rondo-wrap-" + t + "\"") >= 0);
});
// Ya no debe existir la pestana riesgo separada.
ok('sin pestana riesgo separada', src.indexOf("data-tab=\"riesgo\"") < 0);
ok('sin wrap riesgo separado', src.indexOf("rondo-wrap-riesgo") < 0);
// Alt+5 -> zonas.
ok('atajo Alt+5 -> zonas', /'5':\s*'zonas'/.test(src));
// La pestana zonas pinta geocercas y riesgo.
ok('zonas pinta geocercas y riesgo', /name === 'zonas'\)\s*\{[^}]*paintGeocercas\(\);\s*paintRiesgo\(\);/.test(src));
ok('zonas tiene segmentado', src.indexOf('id="rondo-zonas-seg"') >= 0);
ok('zonas tiene panel geocercas', src.indexOf('id="rondo-zpane-geocercas"') >= 0);
ok('zonas tiene panel riesgo', src.indexOf('id="rondo-zpane-riesgo"') >= 0);

// Modo sidebar unico: sin boton ni selector de modo flotante.
ok('sin boton rondo-btn-modo', src.indexOf('rondo-btn-modo') < 0);
ok('sin boton rondo-sb-modo', src.indexOf('rondo-sb-modo') < 0);
ok('sin selector c-panel-modo', src.indexOf('c-panel-modo') < 0);
ok('esLateral siempre true', /function esLateral\(\)\s*{\s*return true;/.test(src));

// Pestanas solo icono y sin marco verde en Riesgo.
ok('CSS oculta siempre la etiqueta de la pestana', /#rondo-panel \.tab \.etqt\{display:none\}/.test(src));
ok('sin indicador verde tab-regla-activa', src.indexOf('tab-regla-activa') < 0);
ok('sin clase regla-activa en la pestana Riesgo', src.indexOf('regla-activa') < 0);
// Riesgo no se repinta cada segundo (anti-parpadeo).
ok('setInterval no llama paintRiesgo', !/setInterval[^)]+if \(APP\.tab === 'riesgo'\) paintRiesgo\(\)/.test(src));

// Header: refrescar y ajustes como iconos arriba (junto a tema y no molestar).
ok('header tiene rondo-refresh', /<header id="rondo-drag">[\s\S]*id="rondo-refresh"/.test(src));
ok('header tiene rondo-cfg-btn', /<header id="rondo-drag">[\s\S]*id="rondo-cfg-btn"/.test(src));
ok('rondo-refresh es rondo-iconbtn', /id="rondo-refresh" class="rondo-iconbtn"|class="rondo-iconbtn" id="rondo-refresh"/.test(src));
ok('rondo-cfg-btn es rondo-iconbtn', /id="rondo-cfg-btn" class="rondo-iconbtn"|class="rondo-iconbtn" id="rondo-cfg-btn"/.test(src));

// Barra de herramientas contextual por pestaña.
ok('existe paintTools', /function paintTools\(\)/.test(src));
ok('setTab llama paintTools', /function setTab\(name\)[\s\S]*paintTools\(\)/.test(src));
ok('herramientas declaran data-tabs', (src.match(/class="[^"]*rondo-tool[^"]*"[^>]*data-tabs=/g) || []).length >= 6);

// Dashboard re-hecho: KPIs compactos y bloques.
ok('dash usa rondo-dash-kpis', src.indexOf('rondo-dash-kpis') >= 0);
ok('dash usa rondo-dash-block', src.indexOf('rondo-dash-block') >= 0);
ok('dash sin kpi-grid viejo', src.indexOf('class="kpi-grid"') < 0);
// v6.0.13: el sparkline de tendencia ya esta activo (antes estaba oculto).
ok('dash con sparkline de tendencia visible',
    src.indexOf('id="rondo-spark"') >= 0 && /#rondo-dash \.sparkline\{display:block/.test(src) &&
    /function paintSparkline\(/.test(src));
ok('dash: accesos rapidos a secciones', /class="rondo-dash-go" data-go="unidades"/.test(src) &&
    (src.match(/class="rondo-dash-go"/g) || []).length >= 4);
ok('dash: KPIs de exceso y silenciadas', /id="rondo-kpi-exc"/.test(src) && /id="rondo-kpi-sil"/.test(src) &&
    /id="rondo-kpi-ruta"/.test(src) && /kv\('rondo-kpi-exc', exceso\)/.test(src));
ok('dash: cabecera muestra la velocidad promedio', /id="rondo-dash-vel"/.test(src) &&
    /kv\('rondo-dash-vel', total \?/.test(src));
ok('dash: ranking de unidades por avisos de hoy', /id="rondo-dash-top"/.test(src) &&
    /class="rondo-top-item" data-eco=/.test(src) && /sort\(\(a, b\) => b\[1\] - a\[1\]\)/.test(src));
ok('dash: KPIs nuevos navegan sin romper el filtro de estado',
    /acc === 'ruta'\) \{ setTab\('rutas'\)/.test(src) && /acc === 'exceso' \|\| acc === 'silenciadas'/.test(src));
ok('dash: el ranking filtra Avisos por unidad', /closest\('\.rondo-top-item'\)/.test(src) && /setTab\('alertas'\)/.test(src));

// Sin tarjeta de actualizaciones en el Dashboard (se quito).
ok('dash sin tarjeta de update', src.indexOf('rondo-upd-card') < 0);
ok('dash sin boton de update', src.indexOf('rondo-upd-btn') < 0);
// Dashboard expandido: salud + zonas ocupadas + rutas activas + acciones
ok('dash tiene bloque salud', src.indexOf('rondo-salud') >= 0);
ok('dash tiene lista de zonas', src.indexOf('id="rondo-dash-zonas"') >= 0);
ok('dash tiene lista de rutas', src.indexOf('id="rondo-dash-rutas"') >= 0);
ok('dash sin acciones rapidas (se quitaron)', src.indexOf('rondo-dash-acciones') < 0);
ok('dash sin botones de acciones', src.indexOf('rondo-dash-lista') < 0 && src.indexOf('rondo-dash-informe') < 0);
// Motores de voz (TTS gratis online)
ok('DEFAULTS.vozMotor (online por defecto)', /vozMotor:\s*'online'/.test(src));
ok('DEFAULTS.vozOnline', /vozOnline:\s*'Mia'/.test(src));
ok('lista TTS_ONLINE_VOCES', src.indexOf('TTS_ONLINE_VOCES') >= 0);
ok('speakOnline (StreamElements)', /function speakOnline\(/.test(src));
ok('speakGoogle (Google TTS)', /function speakGoogle\(/.test(src));
ok('poblarVozSelect', /function poblarVozSelect\(/.test(src));
ok('config c-voz-motor', src.indexOf('id="c-voz-motor"') >= 0);
ok('paintSalud existe', /function paintSalud\(/.test(src));
ok('paintZonasDash existe', /function paintZonasDash\(/.test(src));
ok('paintRutasDash existe', /function paintRutasDash\(/.test(src));
// Dashboard: la cabecera ya no lleva el icono (imagen rota)
ok('dash-head sin icono', !/rondo-dash-head">'\s*\+\s*'<span class="rondo-usym/.test(src));
// Ayuda rapida mejorada
ok('ayuda menciona Voz y notificaciones', src.indexOf('Voz y notificaciones') >= 0);
ok('ayuda menciona Datos y privacidad', src.indexOf('Datos y privacidad') >= 0);
// Selector de voz por modelo
ok('config tiene c-voz-voice', src.indexOf('id="c-voz-voice"') >= 0);
ok('DEFAULTS.voiceVoice', /voiceVoice:\s*''/.test(src));
ok('speak usa voiceVoice', src.indexOf('APP.config.voiceVoice') >= 0);
ok('pobla voces con getVoices', src.indexOf('getVoices()') >= 0);

// Anti-solapamiento en la pestana Zonas: los hijos no deben encogerse.
ok('zonas hijos flex-shrink:0', /#rondo-wrap-zonas > \*\{flex-shrink:0/.test(src));
ok('dash hijos flex-shrink:0', /#rondo-dash > \*\{flex-shrink:0/.test(src));
ok('filtros de riesgo sin sticky', src.indexOf('.rondo-riesgo-filters{position:sticky') < 0);
ok('hero de riesgo sin animacion', !/\.rondo-riesgo-hero\{[^}]*animation:/.test(src));
ok('seccion sin animacion (anti-parpadeo)', !/\.rondo-seccion\{[^}]*animation: rondoFadeUp/.test(src));

// Iconos: deben ser los MISMOS que la plataforma (Ant Design, SVG inline).
// UIS es un Proxy que devuelve el SVG del icono; NA_ICONS tiene los paths.
ok('NA_ICONS localizado', /const NA_ICONS = Object\.freeze\(\{/.test(src));
ok('naSvg helper', /function naSvg\(/.test(src));
ok('UIS es Proxy con naSvg', /const UIS = new Proxy\(\{\}, \{[\s\S]*?naSvg\(NA_ICONS/.test(src));
ok('viewBox de Ant Design', src.indexOf("viewBox=\"64 64 896 896\"") >= 0);
ok('SVG con class rondo-na', src.indexOf("class=\"rondo-na\"") >= 0);
(function () {
    const m = src.match(/const NA_ICONS = Object\.freeze\(\{([\s\S]*?)\n    \}\);/);
    if (!m) { ok('NA_ICONS parseable', false); return; }
    const keys = (m[1].match(/^\s{8}([a-zA-Z0-9_]+):/gm) || []).length;
    ok('NA_ICONS tiene suficientes iconos', keys >= 30, 'keys=' + keys);
    // Los paths son SVG (empiezan por comando de path, sin comillas raras).
    ok('NA_ICONS con paths SVG', m[1].indexOf("['M") >= 0 || m[1].indexOf("['m") >= 0);
})();
// Ya no se usan los simbolos Unicode crudos del set anterior.
ok('sin UIS Unicode crudo', !/const UIS = Object\.freeze\(\{/.test(src));
ok('CSS de .rondo-na', src.indexOf('.rondo-na{width:1em') >= 0);
// Los iconos SVG nunca deben asignarse con textContent (se verian como texto).
ok('sin SVG en textContent', !/\.textContent\s*=\s*[^;]*UIS\./.test(src));
ok('sin SVG en .textContent con ternario', !/\.textContent\s*=\s*\([^;]*UIS\./.test(src));
ok('sin iconos en detalle de alertas', !/detalle:\s*UIS\./.test(src));

// Cada par de iconos con la misma intencion visual debe tener paths distintos.
// Antes varios pares (warn/riesgo, alertas/mute, pin/zone) eran el mismo path.
(function () {
    const m = src.match(/const NA_ICONS = Object\.freeze\(\{([\s\S]*?)\n    \}\);/);
    if (!m) return;
    const body = m[1];
    // Extrae clave -> array de paths.
    const re = /^\s{8}([a-zA-Z0-9_]+):\s*\[([\s\S]*?)\],?\s*$/gm;
    const icons = {};
    let mm;
    while ((mm = re.exec(body)) !== null) {
        const key = mm[1];
        // Extrae todos los strings entre comillas simples.
        const paths = (mm[2].match(/'[^']+'/g) || []).map((s) => s.slice(1, -1));
        icons[key] = paths.join('|');
    }
    // Pares que DEBEN ser distintos (cada uno un icono Ant Design distinto).
    const pares = [
        ['warn', 'riesgo'],        // triangulo vs llama
        ['alertas', 'mute'],       // campana outlined vs campana filled
        ['pin', 'zone'],           // pin relleno vs pin outlined
        ['clear', 'close'],        // papelera vs X
        ['ok', 'error'],           // check en circulo vs X en circulo
        ['expand', 'collapse'],    // + en cuadrado vs - en cuadrado
        ['down', 'up'],            // chevron abajo vs chevron arriba
        ['right', 'left'],         // chevron derecha vs chevron izquierda
        ['csv', 'upload']          // documento vs nube con flecha
    ];
    for (const [a, b] of pares) {
        ok('iconos distintos: ' + a + ' vs ' + b, icons[a] !== icons[b],
            a + ' y ' + b + ' comparten path (deben ser iconos Ant Design distintos)');
    }
    // Cada uno debe tener al menos un path SVG no vacio.
    for (const key of Object.keys(icons)) {
        ok('icono ' + key + ' tiene path SVG', icons[key].length > 0);
    }
})();
// El bug del ternario del mute (sil ? UIS.mute : UIS.mute) debe estar
// corregido: ambos branches del ternario deben ser iconos distintos.
ok('bug mute corregido: ternario usa iconos distintos en tarjeta de unidad',
    !/\(sil \? UIS\.mute : UIS\.mute\)/.test(src));
ok('bug mute corregido: ternario en menu contextual usa iconos distintos',
    !/silenciado \? UIS\.mute : UIS\.mute/.test(src));

// Test de voz: boton Probar/Detener + texto editable en Ajustes > Avisos.
ok('boton Probar voz existe', /id="c-voz-test"/.test(src));
ok('boton Detener voz existe', /id="c-voz-detener"/.test(src));
ok('texto de prueba editable existe', /id="c-voz-test-text"/.test(src));
ok('frase por defecto del test existe', /vozTest:\s*'[^']*'/.test(src));
ok('icono SoundOutlined en NA_ICONS', /\bspeak:\s*\['/.test(src));

// IA de razonamiento: pestana en Configuracion + 3 proveedores + handler.
ok('pestana IA en configuracion', /data-cfg="ia"/.test(src));
ok('proveedor DeepSeek', /deepseek-chat/.test(src));
ok('proveedor NVIDIA NIM', /integrate\.api\.nvidia\.com/.test(src));
ok('proveedor Kimi for Coding (/coding/v1)', /api\.kimi\.ai\/coding\/v1\/chat\/completions/.test(src));
ok('modelo Kimi for Coding por defecto', /kimi-for-coding/.test(src));
ok('proveedor Moonshot (api.moonshot.ai)', /api\.moonshot\.ai\/v1\/chat\/completions/.test(src));
ok('proveedor MiniMax', /api\.minimax\.io\/v1\/chat\/completions/.test(src));
ok('proveedor Personalizado (custom)', /custom:\s*\{[\s\S]*?Personalizado/.test(src));
ok('IA_SYSTEM prompt estructurado JSON', /"veredicto":\s*"falso_positivo" \| "normal" \| "sospechoso" \| "critico"/.test(src));
ok('boton Probar conexion IA existe', /id="c-ia-test"/.test(src));
ok('boton Borrar API key IA existe', /id="c-ia-clear"/.test(src));
ok('campo API key IA existe', /id="c-ia-key"/.test(src));
ok('campo modelo IA existe', /id="c-ia-modelo"/.test(src));
ok('campo endpoint IA existe', /id="c-ia-endpoint"/.test(src));
ok('default iaEndpoint en DEFAULTS', /iaEndpoint:\s*''/.test(src));
ok('la IA usa iaEndpoint si esta definido', /String\(cfg\.iaEndpoint \|\| ''\)\.trim\(\) \|\| prov\.endpoint/.test(src));
ok('pista 401 en el error de la IA', /endpoint '\s*\+\s*endpoint/.test(src) || /Revisa que la API key corresponda/.test(src));
ok('pista 404 (ruta del endpoint) en la IA', /La RUTA del endpoint no existe/.test(src));
ok('pista 429 (rate limit) en la IA', /Limite de uso alcanzado/.test(src));
ok('pista 400 (parametro rechazado) en la IA', /El modelo rechazo un parametro/.test(src));

// temperature/max_tokens OPCIONALES: si no se definen, se omiten para no
// romper modelos que solo aceptan temperature=1 (p. ej. Kimi for Coding).
ok('temperature NO va fija en el body', !/temperature:\s*0\.2/.test(src));
ok('temperature opcional en el body', /if \(cfg\.iaTemperature !== ''[\s\S]*?body\.temperature = Number\(cfg\.iaTemperature\)/.test(src));
ok('max_tokens opcional en el body', /if \(cfg\.iaMaxTokens !== ''[\s\S]*?body\.max_tokens =/.test(src));
ok('campo temperatura IA existe', /id="c-ia-temp"/.test(src));
ok('campo max tokens IA existe', /id="c-ia-maxtok"/.test(src));
ok('default iaTemperature en DEFAULTS', /iaTemperature:\s*''/.test(src));
ok('default iaMaxTokens en DEFAULTS', /iaMaxTokens:\s*''/.test(src));

// Indicador/toggle de IA en la cabecera (junto al tema).
ok('boton IA en cabecera existe', /id="rondo-ia"/.test(src));
ok('boton IA tiene badge de estado', /rondo-ia-badge/.test(src));
ok('boton IA arranca oculto sin key', /id="rondo-ia"[\s\S]{0,140}style="display:none"/.test(src));
ok('funcion paintIASwitch existe', /function paintIASwitch\(/.test(src));
ok('funcion toggleIA existe', /function toggleIA\(/.test(src));
ok('paintIASwitch llamada al inicio', /updateNoMolestar\(\);\s*\n\s*paintIASwitch\(\);/.test(src));
ok('paintIASwitch tras guardar config', /paintAlertas\(\);\s*\n\s*paintIASwitch\(\);/.test(src));
ok('click de rondo-ia ligado a toggleIA', /byId\('rondo-ia'\)\.addEventListener\('click', \(\) => toggleIA\(\)\)/.test(src));
ok('CSS ia-on con check', /rondo-ia-head\.ia-on \.rondo-ia-badge::after/.test(src));
ok('CSS ia-off con punto ambar', /rondo-ia-head\.ia-off \.rondo-ia-badge/.test(src));

// CORS: el script usa GM_xmlhttpRequest para las APIs de IA (que no
// mandan cabeceras CORS) y un helper httpRequest con fallback a fetch.
ok('grant GM_xmlhttpRequest', /\/\/ @grant\s+GM_xmlhttpRequest/.test(src));
ok('connect deepseek', /\/\/ @connect\s+api\.deepseek\.com/.test(src));
ok('connect nvidia', /\/\/ @connect\s+integrate\.api\.nvidia\.com/.test(src));
ok('connect kimi.ai', /\/\/ @connect\s+api\.kimi\.ai/.test(src));
ok('connect moonshot', /\/\/ @connect\s+api\.moonshot\.ai/.test(src));
ok('connect minimax', /\/\/ @connect\s+api\.minimax\.io/.test(src));
ok('connect streamelements (TTS)', /\/\/ @connect\s+api\.streamelements\.com/.test(src));
ok('connect google translate (TTS)', /\/\/ @connect\s+translate\.google\.com/.test(src));
ok('connect comodin', /\/\/ @connect\s+\*/.test(src));
ok('helper gmXhr existe', /function gmXhr\(/.test(src));
ok('helper httpRequest existe', /function httpRequest\(/.test(src));
ok('alias PAGE (unsafeWindow)', /const PAGE = \(typeof unsafeWindow !== 'undefined' && unsafeWindow\) \? unsafeWindow : window/.test(src));
ok('IA usa httpRequest (no fetch directo)', /async function aiLlamarProveedor[\s\S]*?httpRequest\(\{/.test(src));
ok('Overpass POIs usa httpRequest', /async function aiOverpassPois[\s\S]*?httpRequest\(\{/.test(src));
ok('wialon via PAGE (no global crudo)', /function session\(\) \{ return PAGE\.wialon\.core\.Session\.getInstance\(\); \}/.test(src));
ok('wialonReady via PAGE', /const w = PAGE\.wialon;/.test(src));
ok('sin fetch directo al endpoint de IA', !/await fetch\(endpoint/.test(src));

// Sandbox: los eventos y constructores del realm de la pagina (PAGE) son
// necesarios para que React (Wialon) y las APIs del navegador funcionen.
ok('eventos via PAGE.Event', /new PAGE\.Event\('input'/.test(src));
ok('KeyboardEvent via PAGE', /new PAGE\.KeyboardEvent\(/.test(src));
ok('MouseEvent via PAGE (doubleClick)', /PAGE\.MouseEvent \|\| MouseEvent/.test(src) && /new C\(tipo/.test(src));
ok('MouseEvent via PAGE (cerrar ventanas)', /new PAGE\.MouseEvent\('click'/.test(src));
ok('HTMLInputElement via PAGE', /PAGE\.HTMLInputElement\.prototype/.test(src));
ok('sin new MouseEvent crudo', !/new MouseEvent\(/.test(src));
ok('sin new Event crudo', !/new Event\('input'/.test(src));
ok('sin HTMLInputElement crudo', !/window\.HTMLInputElement/.test(src));
ok('SpeechSynthesisUtterance via pageCtor', /pageCtor\('SpeechSynthesisUtterance'\)/.test(src) && /new Utter\(text\)/.test(src));
ok('Audio via pageCtor', /pageCtor\('Audio'\)/.test(src) && /new A\(src\)/.test(src));
ok('TTS baja bytes por GM (salta CORS/CSP)', /function _ttsBytesViaGM\(/.test(src) && /responseType: 'arraybuffer'/.test(src));
ok('TTS reproduce con Web Audio (decodeAudioData)', /decodeAudioData\(data\)/.test(src));
ok('TTS fallback a <audio> con blob', /function _ttsPlayBlob\(/.test(src) && /createObjectURL\(new B\(\[bytes\]/.test(src));
ok('TTS fallback final a URL directa', /return _ttsPlayUrl\(url, onEnd, onError\)/.test(src));
ok('Notification via PAGE', /PAGE\.Notification/.test(src));
ok('DOMMatrixReadOnly via PAGE', /PAGE\.DOMMatrixReadOnly/.test(src));
ok('helper pageCtor existe', /function pageCtor\(nombre\)/.test(src));
ok('speak devuelve boolean', /return speakOnline\(txt\)/.test(src) && /return speakGoogle\(txt\)/.test(src));
ok('ttsmp3 como proveedor online', /ttsmp3\.com\/makemp3_new\.php/.test(src));
ok('cadena online ttsmp3 -> StreamElements -> Google', /speakTtsmp3\(text, voz, aStreamElements\)/.test(src) && /_ttsPlay\(url, null, aGoogle\)/.test(src));
ok('voz Lupe (es-US)', /v: 'Lupe'/.test(src));
ok('connect ttsmp3', /\/\/ @connect\s+ttsmp3\.com/.test(src));
ok('speakWeb fallback a online', /if \(speakWeb\(txt\)\) return true;[\s\S]*?return speakOnline\(txt\)/.test(src));
ok('probarVoz existe', /function probarVoz\(/.test(src));
ok('status de voz en la UI', /id="c-voz-status"/.test(src));
ok('boton Probar voz llama probarVoz', /vozTestBtn\.addEventListener\('click', \(\) => probarVoz\(\)\)/.test(src));
ok('sin watchdog de voz (evita doble/retardo)', !/_ttsWatchdog/.test(src));
ok('probarVoz prueba aunque Voz este off', /el test suena aunque "Voz" este desactivada/.test(src));
ok('probarVoz lee los desplegables (no la config guardada)', /const voz = selVoz \? selVoz\.value : ''/.test(src));
ok('probarVoz avisa si cae a Google', /StreamElements saturado/.test(src));
ok('reintentos de TTS (rate limit)', /recuperable && n < max/.test(src));
ok('marca de uso de Google', /_ttsUsandoGoogle = true/.test(src));
ok('StreamElements como fallback', /return speakOnline\(txt\)/.test(src));
ok('voz reporta error de sintesis', /error de sintesis/.test(src));
ok('guarda de generacion de voz', /gen !== _ttsGen/.test(src));
ok('cache de buffers de voz', /const _ttsCache = new Map\(\)/.test(src) && /_ttsCache\.get\(url\)/.test(src));
ok('voz web es sincrona (sin espera)', /if \(speakWeb\(txt\)\) return true;[\s\S]{0,120}return speakOnline\(txt\)/.test(src));
ok('default de motor de voz = online', /vozMotor: 'online'/.test(src));
ok('migracion de voz en Linux', /rondo\.api\.vozLinux/.test(src));

// Voces: solo espanol.
(function () {
    const m = src.match(/const TTS_ONLINE_VOCES = Object\.freeze\(\[([\s\S]*?)\]\);/);
    if (!m) { ok('TTS_ONLINE_VOCES parseable', false); return; }
    const langs = (m[1].match(/l:\s*'([^']+)'/g) || []).map((s) => s.replace(/^l:\s*'|'$/g, ''));
    ok('TTS_ONLINE_VOCES solo espanol', langs.length > 0 && langs.every((l) => l.indexOf('es') === 0), langs.join(','));
})();
ok('selector de idioma solo espanol', /Idioma de voz[\s\S]{0,400}?c-voz-lang[\s\S]{0,400}?<\/select>/.test(src)
    && !/c-voz-lang[\s\S]{0,400}?en-GB/.test(src));
ok('voces del navegador filtradas a es', /const voces = todas\.filter\(\(v\) => String\(v\.lang \|\| ''\)\.toLowerCase\(\)\.indexOf\('es'\) === 0\)/.test(src));
ok('Overpass para POIs en aiContexto', /amenity"~"workshop\|fuel\|parking/.test(src));
ok('boton IA en alertas', /rondo-ia-btn/.test(src));
ok('veredicto IA en alertas', /rondo-ia-verdict/.test(src));
ok('defaults IA en bloque DEFAULTS', /iaHabilitada:\s*false/.test(src));
ok('proveedor por defecto DeepSeek en DEFAULTS', /iaProveedor:\s*'deepseek'/.test(src));

// v5.14: analisis en lote + resumen narrativo del informe.
ok('version presente en @UserScript', /@version\s+\d+\.\d+\.\d+/.test(src));
ok('funcion aiAnalizarLote existe', /async function aiAnalizarLote\(/.test(src));
ok('funcion aiResumenDia existe', /async function aiResumenDia\(/.test(src));
ok('prompt IA_SYSTEM_LOTE definido', /const IA_SYSTEM_LOTE = String\.raw/.test(src));
ok('prompt IA_SYSTEM_RESUMEN definido', /const IA_SYSTEM_RESUMEN = String\.raw/.test(src));
ok('wrapper aiLlamarProveedorPrompt existe', /async function aiLlamarProveedorPrompt\(/.test(src));
ok('cache IA: iaCacheGet/Set/Limpiar', /function iaCacheGet\(/.test(src) && /function iaCacheSet\(/.test(src) && /function iaCacheLimpiar\(/.test(src));
ok('contador diario IA: iaContadorHoy/Sumar', /function iaContadorHoy\(/.test(src) && /function iaContadorSumar\(/.test(src));
ok('guard iaLimiteExcedido', /function iaLimiteExcedido\(/.test(src));
ok('default iaBatchMax = 25', /iaBatchMax:\s*25/.test(src));
ok('default iaResumenInforme = true', /iaResumenInforme:\s*true/.test(src));
ok('default iaLimiteDiario = 200', /iaLimiteDiario:\s*200/.test(src));
ok('default iaCacheTTL = 21600 (6h)', /iaCacheTTL:\s*21600/.test(src));
ok('clave sessionStorage iaCache', /iaCache:\s*'rondo\.api\.s\.iaCache'/.test(src));
ok('boton Analizar lote en cabecera Avisos', /id="rondo-ia-batch"/.test(src));
ok('barra de IA en Avisos arranca oculta', /id="rondo-ia-bar"[\s\S]{0,80}display:none/.test(src));
ok('barra de IA con acciones Analizar lote/flota', /class="rondo-ia-action" id="rondo-ia-batch"/.test(src) && /class="rondo-ia-action" id="rondo-ia-flota"/.test(src));
ok('toggle c-ia-resumen-on existe', /checkRow\('c-ia-resumen-on'/.test(src));
ok('input c-ia-batchmax existe', /numRow\('c-ia-batchmax'/.test(src));
ok('input c-ia-limite existe', /numRow\('c-ia-limite'/.test(src));
ok('status de uso IA c-ia-uso existe', /id="c-ia-uso"/.test(src));
ok('informe inserta bloque ## Resumen IA', /## Resumen IA/.test(src));
ok('informe genera placeholder hasta recibir IA', /_Generando resumen con IA/.test(src));
ok('paintIABatchBtn existe', /function paintIABatchBtn\(/.test(src));
ok('paintIAUso existe', /function paintIAUso\(/.test(src));
ok('aiAnalizarLoteUI existe', /async function aiAnalizarLoteUI\(/.test(src));
ok('exportInforme llama aiResumenDia cuando procede', /exportInforme\)[\s\S]{0,4000}aiResumenDia/.test(src));
ok('save handler recoge iaBatchMax', /cf\.iaBatchMax = clamp/.test(src));
ok('save handler recoge iaResumenInforme', /cf\.iaResumenInforme = !!iaResumenEl\.checked/.test(src));
ok('save handler recoge iaLimiteDiario', /cf\.iaLimiteDiario = clamp/.test(src));

// v5.14: deteccion de patrones en la bitacora.
ok('prompt IA_SYSTEM_PATRONES definido', /const IA_SYSTEM_PATRONES = String\.raw/.test(src));
ok('funcion aiPatrones existe', /async function aiPatrones\(/.test(src));
ok('funcion aiPatronesUI existe', /async function aiPatronesUI\(/.test(src));
ok('funcion aplicarSugerenciaIA existe', /function aplicarSugerenciaIA\(/.test(src));
ok('boton Detectar patrones en pestana IA', /id="c-ia-patrones"/.test(src));
ok('prompt de patrones lista parametros ajustables (v5.14.2: sin comillas)', /\bpollMs\b[\s\S]{0,200}\bofflineMin\b[\s\S]{0,200}\bgpsMin\b/.test(src));
ok('prompt de patrones exige JSON con patrones y sugerencias', /"patrones":[\s\S]{0,200}"sugerencias":/.test(src));
ok('aiPatrones valida minimo 10 avisos', /lista\.length < 10[\s\S]{0,80}Se necesitan al menos 10 avisos/.test(src));
ok('aiPatrones envia parametrosActuales al prompt', /\bpollMs\b[\s\S]{0,400}parametrosActuales/.test(src));
ok('aplicarSugerenciaIA valida parametro conocido', /if \(!['"]\(s && s\.parametro['"]\)/.test(src) || /if \(!s \|\| !s\.parametro\) return;/.test(src));
ok('aiPatronesUI engancha handler por sugerencia', /rondo-ia-aplicar[\s\S]{0,2000}aplicarSugerenciaIA/.test(src));
ok('abrirDialogo soporta onOpen', /if \(typeof opts\.onOpen === 'function'\)[\s\S]{0,200}opts\.onOpen\(el\)/.test(src));
ok('save handler no requiere cambios para patrones', !/c-ia-patrones[\s\S]{0,300}cf\.ia/.test(src));

// v5.14.2: detectar patrones robusto.
ok('IA_SYSTEM_PATRONES recortado (sin descripcion de rangos por parametro)', /pollMs[\s\S]{0,500}partidaHoras[\s\S]{0,200}Devuelve SOLO/.test(src));
ok('aiPatrones limite de muestra a 80 max', /Math\.max\(15, \(\+APP\.config\.iaBatchMax \|\| 25\) \* 2\)\), 15, 80/.test(src));
ok('aiPatrones detalle truncado a 80 chars', /a\.detalle \|\| ''\)\.slice\(0, 80\)/.test(src));
ok('aiPatrones parametrosActuales desde DEFAULTS', /DEFAULTS \|\| {}/.test(src) && /params = \['pollMs'/.test(src));
ok('aiPatrones valida shouldWatch con try/catch', /try \{ return shouldWatch\(u\); \} catch \(_\) \{ return false; \}/.test(src));
ok('extraerPatronesDeTexto fallback existe', /function extraerPatronesDeTexto\(texto\)/.test(src));
ok('extraerPatronesDeTexto usa regex para sugerencias', /sugRegex[\s\S]{0,300}valor_sugerido/.test(src));
ok('extraerPatronesDeTexto usa regex para patrones', /patRegex[\s\S]{0,300}descripcion/.test(src));
ok('aiPatrones llama fallback si JSON parseable', /reparado[\s\S]{0,400}extraerPatronesDeTexto/.test(src));
ok('extraerPatronesDeTexto marca reparadoDeTexto', /r\.reparadoDeTexto = true/.test(src));
ok('aiPatronesUI muestra error en dialog con pista', /parse/.test(src) || /400/.test(src));
ok('aiPatronesUI dialog distingue 401/429/400/timeout', /401\|403/.test(src) && /429/.test(src) && /400/.test(src));
ok('aiPatronesUI muestra respuesta cruda del modelo en details', /details[\s\S]{0,500}Respuesta cruda/.test(src));
ok('aiPatronesUI try/catch con dialog de error interno', /\} catch \(e\) \{[\s\S]{0,1500}Error interno al detectar patrones/.test(src));
ok('aiPatronesUI limpia setBusy en finally', /\} finally \{[\s\S]{0,100}setBusy\(btn, false\)/.test(src));
ok('chip de version dentro del h3', /<h3><span class="rondo-nlogo"[\s\S]*?id="rondo-version-chip"/.test(src));
ok('chip CSS mas compacto (18px height)', /height:18px/.test(src));
ok('chip CSS no es .rondo-iconbtn (estilo inline)', !/#rondo-panel\s+\.rondo-iconbtn[\s\S]{0,400}#rondo-version-chip/.test(src));

// v5.14.3: dialogo de error IA rico (endpoint, tips, cambio rapido).
ok('helper mostrarDialogoErrorIA existe', /function mostrarDialogoErrorIA\(/.test(src));
ok('helper muestra endpoint en monospace', /font-family:monospace[\s\S]{0,500}word-break:break-all/.test(src));
ok('helper detecta 400/401/429/timeout/JSON', /context length[\s\S]{0,3000}timeout\|red/.test(src));
ok('helper tiene tips por proveedor', /tipsPorProv[\s\S]{0,3000}kimi:/.test(src));
ok('helper tiene tip para Kimi', /kimi: 'Kimi for Coding/.test(src));
ok('helper tiene tip para Moonshot', /moonshot: 'Moonshot/.test(src));
ok('helper tiene tip para DeepSeek', /deepseek: 'DeepSeek/.test(src));
ok('helper sugiere cambiar proveedor (botones)', /rondo-ia-cambiar-prov/.test(src));
ok('helper genera botones de deepseek/minimax/nvidia', /fiables\s*=\s*\['deepseek',\s*'minimax',\s*'nvidia'\]/.test(src));
ok('helper filtra proveedor actual', /\.filter\(\(k\) => k !== provKey\)/.test(src));
ok('helper muestra respuesta cruda en details', /Respuesta cruda del modelo/.test(src));
ok('aiPatronesUI usa helper', /mostrarDialogoErrorIA\(r,\s*'Error al detectar patrones'\)/.test(src));
ok('aiAnalizarLoteUI usa helper', /mostrarDialogoErrorIA\(r,\s*'Error al analizar lote'\)/.test(src));
ok('helper cambia config.iaProveedor al click', /APP\.config\.iaProveedor = nuevo/.test(src));
ok('helper avisa al cambiar proveedor', /adviceOk\('Proveedor cambiado a/.test(src));

// v5.14.4: regla "detenida en geocerca" con el texto literal
// "La unidad X se encuentra detenida en la geocerca Y".
ok('default reglas.geocercaDetenido = true', /geocercaDetenido:\s*true/.test(src));
ok('default geocercaDetenidoMin = 5', /geocercaDetenidoMin:\s*5/.test(src));
ok('funcion reglaGeocercaDetenido existe', /function reglaGeocercaDetenido\(/.test(src));
ok('reglaGeocercaDetenido usa texto literal pedido', /se encuentra detenida en la geocerca/.test(src));
ok('reglaGeocercaDetenido usa R.zona como nombre de geocerca', /en la geocerca ' \+ R\.zona/.test(src));
ok('reglaGeocercaDetenido filtra por velocidad', /velSuavizada\(info, st\) > 1\.5 \|\| !R\.zona/.test(src));
ok('reglaGeocercaDetenido rearma al moverse/salir', /R\.geoDetenidoDesde = null/.test(src));
ok('reglaGeocercaDetenido dispara una vez por episodio', /R\.geoDetenidoAlerta = true/.test(src));
ok('toggle c-r-geo-det existe', /checkRow\('c-r-geo-det'/.test(src));
ok('input c-geo-det-min existe', /numRow\('c-geo-det-min'/.test(src));
ok('save handler recoge reglas.geocercaDetenido', /cf\.reglas\.geocercaDetenido = !!geoDetEl\.checked/.test(src));
ok('save handler recoge geocercaDetenidoMin', /cf\.geocercaDetenidoMin = clamp\(isoNum\(geoDetMinEl\.value/.test(src));
ok('precarga UI de c-r-geo-det', /cRGeoDet\.checked = !!APP\.config\.reglas\.geocercaDetenido/.test(src));
ok('R inicializa geoDetenidoDesde/Alerta', /geoDetenidoDesde: prev \? prev\.geoDetenidoDesde : null/.test(src));
ok('evaluateUnit llama reglaGeocercaDetenido', /reglaGeocerca\(st, prev, R, info, etq\)[\s\S]{0,200}reglaGeocercaDetenido\(st, R, info, etq\)/.test(src));
ok('reglaGeocercaDetenido usa severity bajo', /regla: 'geocercaDetenido', sev: 'bajo'/.test(src));
ok('reglaGeocercaDetenido respeta geocercaDetenidoMin >= 1', /Math\.max\(1, \+APP\.config\.geocercaDetenidoMin/.test(src));

// v6.12: "Alerta de geocercas" (seleccion + alcance + gravedad + disparador).
ok('default reglas.geoAlerta apagado', /geoAlerta:\s*false/.test(src));
ok('default geoAlertas con los 3 disparadores', /disparo: 'paso'/.test(src) && /minMin: 2/.test(src) && /motorMin: 15/.test(src));
ok('fragmento con el nucleo de la alerta', src.includes('/* ====================== ALERTA DE GEOCERCAS: NUCLEO'));
ok('fragmento con la UI de la alerta', src.includes('/* ====================== ALERTA DE GEOCERCAS: UI'));
ok('catalogo con los 3 disparadores',
    /GEO_ALERTA_DISPAROS = Object\.freeze\(\{[\s\S]{0,400}motor:/.test(src) &&
    /paso: \{ txt: 'Solo pas/.test(src) && /detenida: \{ txt: 'Se detuvo'/.test(src));
ok('catalogo de etiquetas para el reloj en vivo',
    /GEO_ALERTA_ETIQUETAS = Object\.freeze\(\{[\s\S]{0,120}MOTOR/.test(src));
ok('la maquina de estados es por geocerca', /function geoAlertaEvalua\(e, o\)/.test(src) &&
    /const cfg = geoAlertaLimpia\(o\.cfg\)/.test(src));
ok('franja resumen de la alerta en la pestana Zonas', /id="rondo-geo-ga-resumen"/.test(src));
ok('KPI "En alerta" en las geocercas', /id="rondo-geo-kpi-alerta"/.test(src));
// v6.12: cada geocerca con su propio menu (dialogo propio).
ok('menu de alerta por geocerca', /function abrirGeoAlerta\(nombre\)/.test(src));
ok('el menu edita una copia y guarda al aceptar', /const pend = geoAlertaLimpia\(cfg0\)/.test(src) &&
    /onOk: \(\) => \{[\s\S]{0,200}geoAlertaGuardaZona\(titulo, limpio\)/.test(src));
ok('menu: selector de unidades vigiladas / toda la flota',
    /data-gz="alcance"', 'vigiladas'/.test(src) && /data-gz="alcance"', 'todas'/.test(src));
ok('menu: selector de gravedad con 4 niveles',
    /data-gz="sev"', s\.k/.test(src) && /\{ k: 'critico', txt:/.test(src) && /\{ k: 'bajo', txt:/.test(src));
ok('menu: selector de disparador con motor',
    /data-gz="disparo"', k, GEO_ALERTA_DISPAROS\[k\]\.txt/.test(src) && /motor: \{ txt: 'Motor apagado'/.test(src));
ok('menu: los 4 parametros numericos',
    /data-gz-num="minMin"/.test(src) && /data-gz-num="motorMin"/.test(src) &&
    /data-gz-num="estableSeg"/.test(src) && /data-gz-num="cooldownS"/.test(src));
ok('menu: vista previa del aviso', /function geoAlertaPreview\(/.test(src) && /As\\u00ed se ver\\u00e1 el aviso/.test(src));
ok('menu: interruptor propio de la geocerca', /data-gz="on"/.test(src));
ok('franja: pills con zona y gravedad', /data-ga="cfg" data-zona="/.test(src) && /rondo-ga-pill sev-/.test(src));
ok('franja: acciones en cascada', /data-ga="todas"/.test(src) && /data-ga="ninguna"/.test(src));
ok('campana en la tarjeta de geocerca', /class="mini rondo-geo-ga/.test(src));
ok('tarjeta: badge con la gravedad y el disparador', /class="rondo-geo-gabadge sev-/.test(src) &&
    /GEO_ALERTA_ETIQUETAS\[gac\.disparo\]/.test(src));
ok('tarjeta: la tarjeta vigilada se marca por gravedad', /alerta-sel sev-/.test(src));
ok('la campana abre el menu de ESA geocerca',
    /classList\.contains\('rondo-geo-ga'\)\) \{ abrirGeoAlerta\(nombre\); return; \}/.test(src));
ok('config por geocerca en un mapa por nombre', /porZona: Object\.freeze\(\{\}\)/.test(src));
ok('guardar una geocerca enciende el interruptor general',
    /APP\.config\.reglas\.geoAlerta = true/.test(src));
ok('toggle c-r-geo-alerta existe', /checkRow\('c-r-geo-alerta'/.test(src));
ok('precarga UI de c-r-geo-alerta', /cRGeoAl\.checked = !!APP\.config\.reglas\.geoAlerta/.test(src));
ok('save handler recoge reglas.geoAlerta', /cf\.reglas\.geoAlerta = !!rGeoAlEl\.checked/.test(src));
ok('R inicializa geoAlerta', /geoAlerta: \(prev && prev\.geoAlerta && typeof prev\.geoAlerta === 'object'\)/.test(src));
ok('evaluateUnit llama reglaGeoAlerta', /reglaGeocercaDetenido\(st, R, info, etq\);[\s\S]{0,600}reglaGeoAlerta\(u, info, st, R\)/.test(src));
ok('la alerta avisa con la regla y la gravedad de ESA geocerca',
    /regla: 'geoAlerta', sev: cfg\.severidad/.test(src));
ok('la regla itera las geocercas vigiladas', /const zonas = geoAlertaZonasDe\(mapa\)/.test(src));
ok('cada geocerca guarda su propio estado', /nuevo\[nom\] = res\.e/.test(src));
ok('la flota se recorre si alguna geocerca pide toda la flota',
    /Object\.keys\(mapa\)\.some\(\(k\) => mapa\[k\]\.alcance === 'todas'\)/.test(src));
ok('refresh recorre la flota para la alerta', /geoAlertaFlota\(unidades, nuevas\)/.test(src));
ok('estado de la flota en sessionStorage', /geoAlerta: 'rondo\.api\.s\.geoalerta'/.test(src));
ok('deepMerge fusiona geoAlertas', /if \(base\.geoAlertas\)/.test(src));
ok('estado vivo en vivo para la UI', /geoAlertaVivo: \{\}/.test(src));
ok('paintGeocercas repinta la alerta', /function paintGeocercas\(\) \{\s*paintGeoAlertas\(\);/.test(src));
ok('bindings delegan los eventos de la alerta', /bindGeoAlerta\(\);/.test(src));
ok('manual lista la alerta de geocercas', /Alerta de geocercas \|/.test(require('fs').readFileSync(require('path').join(__dirname, '..', 'MANUAL.md'), 'utf8')));
// v6.13: geocercas creadas en Rondo (fuera de la plataforma).
ok('fragmento con el nucleo de las geocercas de la app', src.includes('/* ====================== GEOCERCAS DE LA APP: NUCLEO'));
ok('fragmento con el mapa de dibujo', src.includes('/* ====================== GEOCERCAS DE LA APP: MAPA'));
ok('fragmento con la UI de las geocercas de la app', src.includes('/* ====================== GEOCERCAS DE LA APP: UI'));
ok('boton "Nueva" geocerca en la barra', /id="rondo-geo-nueva"/.test(src));
ok('el boton abre el editor con mapa', /geoNueva\.addEventListener\('click', \(\) => abrirGeocercaApp\(\)\)/.test(src));
ok('la tarjeta de la app tiene boton de editar', /class="mini rondo-geo-edit"/.test(src));
ok('la tarjeta de la app se marca con APP', /class="rondo-geo-app"/.test(src) && /\.rondo-geo-card \.rondo-geo-app\{/.test(src));
ok('filtro por origen de la geocerca', /<option value="app">De la app<\/option>/.test(src) &&
    /rol === 'app'\) lista = lista\.filter\(\(x\) => glocEsApp\(x\.z\)\)/.test(src));
ok('la lista muestra nombre y tamano de cada geocerca',
    /function glocListaHTML\(\)/.test(src) && /glocTextoTam\(z\)/.test(src));
ok('modal con mapa y paneles', /\{ id: 'rondo-geocerca-modal' \}/.test(src) &&
    /id="rondo-gg-mapa"/.test(src) && /class="gg-lados"/.test(src));
ok('el mapa usa los tiles de OpenStreetMap', /rxMiniMapa\(cont, \{ lineas: \[\], marcas: \[\] \}\)/.test(src));
ok('capas propias para dibujar encima del mapa', /rondo-gg-capa/.test(src) && /rondo-gg-ctx/.test(src));
ok('inversa del mapa (px -> lat/lon)', /function glocPxALatLon\(/.test(src) &&
    /Math\.atan\(Math\.sinh\(Math\.PI \* \(1 - 2 \* \(oy \/ n\)\)\)\)/.test(src));
ok('modos de dibujo: marco, circulo y linea',
    /glocModoChip\(e, 'poligono', 'Marco'/.test(src) && /glocModoChip\(e, 'circulo'/.test(src) && /glocModoChip\(e, 'linea'/.test(src));
ok('entrada de coordenadas en el editor', /id="gg-lat"/.test(src) && /id="gg-lon"/.test(src));
ok('exportar e importar', /id="gg-exporta"/.test(src) && /id="gg-importa"/.test(src) && /id="gg-file"/.test(src));
ok('recordar en este navegador', /id="gg-recordar"/.test(src) && /geolocalRecordar/.test(src));
ok('las geocercas de la app se guardan en la sesion',
    /geolocal: 'rondo\.api\.s\.geolocal'/.test(src) && /geolocal: 'rondo\.api\.geolocal'/.test(src) &&
    /readArray\(SS\.geolocal, \[\]\)/.test(src));
ok('se fusionan con APP.zonas reasignando (indice espacial)', /APP\.zonas = nativas\.concat\(validas\)/.test(src) &&
    /APP\.zonasIndex = null/.test(src));
ok('no se pierden al recargar las de la plataforma', /glocSincroniza\(glocLista\(\)\);[\s\S]{0,40}paintGeocercas\(\)/.test(src));
ok('refresh fusiona tras cargar la plataforma', /try \{ glocSincroniza\(glocLista\(\)\); \}/.test(src));
ok('Escape cierra el editor de geocercas', /glocM\.classList\.contains\('abierto'\)\) \{ cerrarGeocercaApp\(\); return; \}/.test(src));
ok('esUIPropia incluye el modal nuevo', /#rondo-geocerca-modal/.test(src));
ok('el modal define sus propios estilos de boton (mini)',
    /#rondo-geocerca-modal \.mini\{display:inline-flex/.test(src) &&
    /#rondo-geocerca-modal \.mini:hover\{background:var\(--rondo-bg\)/.test(src));
ok('el modal lleva chapa flotante sobre el mapa', /id="gg-hud"/.test(src) &&
    /function glocPintarHud\(\)/.test(src) && /gg-hud-m/.test(src));
ok('el modal respeta el tema claro en la chapa',
    /body\[data-rondo-theme='claro'\] #rondo-geocerca-modal \.gg-hud-m/.test(src));
ok('el modal tiene tira de cifras del borrador', /function glocStatsHTML\(\)/.test(src) && /class="gg-stat/.test(src));
ok('el modal marca la lista con su icono de forma', /glocListaHTML\(\)/.test(src) &&
    /gg-ptag"><span class="rondo-usym">' \+ UIS\[ico\]/.test(src));
ok('el GeoJSON de geocercas marca el origen', /origen: org\.id === 'app' \? 'rondo-app' : 'plataforma'/.test(src));
ok('el GeoJSON marca donde se guarda', /guardado: \(org\.id === 'app'\) \? \(org\.guardado \? 'navegador' : 'sesion'\) : null/.test(src));
ok('el CSV de geocercas tiene columnas de origen y guardado',
    /\['nombre', 'origen', 'guardado', 'rol', 'area_km2', 'lat', 'lon', 'unidades'\]/.test(src));
// v6.14: previsualizacion en el mapa, import con seleccion y origen visible.
ok('helper de origen de cada geocerca', /function glocOrigen\(z, cfg\)/.test(src) &&
    /id: 'plat', txt: 'Plataforma'/.test(src) && /id: 'app', txt: 'App'/.test(src));
ok('el mapa previsualiza las geocercas de la plataforma',
    /function glocPintarPlataforma\(\)/.test(src) && /rondo-gg-plat/.test(src) &&
    /De la plataforma/.test(src));
ok('el mapa previsualiza las de la app', /function glocPintarContexto\(\)/.test(src) &&
    /de la app/.test(src));
ok('anillo compartido para las tres capas', /function glocAnillo\(inst, z, segmentos\)/.test(src) &&
    /_zonaPuntos\(z\)/.test(src));
ok('leyenda del mapa con filtro de origen', /function glocLeyendaHTML\(\)/.test(src) &&
    /data-gg="preview"/.test(src) && /gg-ley-b/.test(src));
ok('el filtro de previsualizacion cambia de capa',
    /APP\.geoPreview = \(lp\.dataset\.v === 'app' \|\| lp\.dataset\.v === 'plat'\)/.test(src) &&
    /glocPintarPlataforma\(\);/.test(src));
ok('tope de geocercas dibujadas por capa', /const GEOLOC_MAX_PREVIEW = 140/.test(src));
ok('la lista del editor filtra por origen', /function glocFiltroChip\(val, txt, n\)/.test(src) &&
    /data-gg="lista"/.test(src) && /Las de la plataforma no se editan aqui/.test(src));
ok('cada fila muestra su origen', /gg-origen o-' \+ org\.id/.test(src) && /org\.corto/.test(src));
ok('marca las recordadas en el navegador', /class="gg-lock"/.test(src) && /Se recuerda al cerrar el navegador/.test(src));
ok('importar con seleccion de geocercas', /function glocAbrirImport\(txt\)/.test(src) &&
    /data-gg-imp="/.test(src) && /Elige cuales importar/.test(src));
ok('importar una sola de un archivo con varias', /function glocImporta\(txt, modo, sel\)/.test(src) &&
    /Array\.isArray\(sel\) && sel\.length/.test(src));
ok('el dialogo de import avisa de nombres repetidos', /gg-imp-dup/.test(src) &&
    /Ya existe una con ese nombre/.test(src));
ok('el clic en la leyenda no anade puntos al mapa',
    /ev\.target\.closest\('.gg-leyenda,.gg-hud'\)\) return/.test(src));
ok('la lista muestra nombre y tamano de cada geocerca', /function glocListaHTML\(\)/.test(src) &&
    /glocTextoTam\(z\)/.test(src));
ok('RONDO_DOC menciona las geocercas de la app', /Geocercas de la app/.test(src));
ok('manual lista las geocercas de la app', /Geocercas de la app/.test(require('fs').readFileSync(require('path').join(__dirname, '..', 'MANUAL.md'), 'utf8')));
// v6.15: informe por geocerca (cruces y paradas dentro).
ok('boton de informes en la barra', /id="rondo-informe-geo"/.test(src) &&
    /Informes de la plataforma: ejecuta una plantilla por API/.test(src));
ok('el boton abre el dialogo de informes por plantilla',
    /informeGeo\.addEventListener\('click', \(\) => abrirInformesPlantilla\(\)\)/.test(src));
ok('dialogo: informe de cruces o de paradas',
    /'data-rgi="modo"', 'cruces', 'Cruces por unidad'/.test(src) &&
    /'data-rgi="modo"', 'paradas', 'Paradas dentro'/.test(src) &&
    /'data-rgi="rango"', 'hoy'/.test(src));
ok('dialogo: rango de dias con dos fechas',
    /id="rgi-desde"/.test(src) && /id="rgi-hasta"/.test(src) && /class="rgi-rango"/.test(src));
ok('dialogo: atajos de periodo en dias',
    /'data-rgi="rango"', '15d', '15 d\\u00edas'/.test(src) && /'data-rgi="rango"', '30d', '30 d\\u00edas'/.test(src));
ok('rango escrito manda sobre el atajo', /RX_GEO\.desde \? rxGeoInfFechaMs\(RX_GEO\.desde, false\) : rxGeoInfDesde\(RX_GEO\.rango\)/.test(src) &&
    /RX_GEO\.hasta \? rxGeoInfFechaMs\(RX_GEO\.hasta, true\) : 0/.test(src));
ok('al elegir un atajo se borra el rango escrito',
    /RX_GEO\.desde = '';\s*\n\s*RX_GEO\.hasta = '';/.test(src));
ok('el filtro de fechas incluye el dia final', /if \(hastaMs && e\.ts && e\.ts > hastaMs\) continue;/.test(src));
ok('corige el rango si desde es posterior a hasta', /RX_GEO\.desde > RX_GEO\.hasta/.test(src));
ok('boton de informe en la pestana Replay', /id="rondo-replay-informe-geo"/.test(src) &&
    /Informe<\/button>/.test(src));
ok('desde Replay el informe toma las fechas del recorrido',
    /informeGeo\.addEventListener\('click', \(\) => abrirInformesPlantilla\('replay'\)\)/.test(src) &&
    /RX_INF\.desde = String\(r\.fecha\)/.test(src));
ok('dialogo: selector de geocerca', /id="rgi-zona"/.test(src) && /Todas las geocercas/.test(src));
ok('dialogo: tres fuentes de datos', /data-rgi="fuente"/.test(src) &&
    /bitacora: 'Avisos'/.test(src) && /viajes: 'Viajes analizados'/.test(src));
ok('dialogo: cabecera con la geocerca, su ficha y su origen',
    /class="rgi-hero/.test(src) && /rgi-herot/.test(src) && /rgi-ori o-/.test(src));
ok('dialogo: mapa con la geocerca y las unidades', /id="rgi-mapa"/.test(src) &&
    /function rxGeoInfPintaMapa\(d\)/.test(src) && /rxMiniMapa\(cont, \{ lineas: lineas, marcas: marcas \}\)/.test(src));
ok('dialogo: barra de progreso', /id="rgi-carga"/.test(src) && /id="rgi-barra"/.test(src) &&
    /function rxGeoInfYield\(\)/.test(src) && /setProg\(6,/.test(src));
ok('dialogo: barra de acciones con PDF principal', /class="rgi-btn primary" id="rgi-pdf"/.test(src) &&
    /class="rgi-btn" id="rgi-csv"/.test(src) && /class="rgi-btn" id="rgi-md"/.test(src));
ok('dialogo: un solo boton de cierre', /cancel: false,\s*\n\s*html: '<div class="rgi-tool">/.test(src));
ok('informe: busca por la geocerca elegida (O(1) por punto)', /function rxGeoInfZonaSel\(\)/.test(src) &&
    /const z = rxGeoInfZonaSel\(\);\s*\n\s*return \(z && rxGeoInfEnZona/.test(src));
ok('informe: usa el indice espacial cuando no hay geocerca elegida',
    /typeof zoneAt === 'function' && APP\.config && APP\.config\.loadZones\) return zoneAt\(lat, lon\)/.test(src));
ok('informe: la cache se puede reiniciar', /function rxGeoInfCacheReset\(\)/.test(src));
ok('dialogo: buscador de geocercas', /id="rgi-buscar"/.test(src) && /function rxGeoInfSelect\(\)/.test(src) &&
    /rgi-busca-n/.test(src) && /Buscar geocerca/.test(src));
ok('dialogo: el buscador no pierde el foco al escribir',
    /if \(!t \|\| t\.id !== 'rgi-buscar'\) return;/.test(src) &&
    /sel\.innerHTML = info\.html/.test(src));
ok('dialogo: chips de quienes estan dentro ahora', /class="rgi-dentro"/.test(src) && /rgi-dchip/.test(src));
ok('informe: el PDF se maqueta como el del recorrido (secciones numeradas y mapa)',
    /'<h2 class="seccion">' \+ esc\(num/.test(src) && /function rxGeoInfAnillo\(z\)/.test(src) &&
    /rxMiniMapaHTML\(\{ lineas: lineas, marcas: marcas \}, 680, 300\)/.test(src) &&
    /class="mapa-leyenda"/.test(src));
ok('informe: portada con el mismo patron que el recorrido',
    /rxInfCabecera\('Rondo', 'Informe por geocerca', meta\)/.test(src) &&
    /Documento de solo lectura/.test(src));
ok('dialogo: vista previa y salidas PDF/CSV/Markdown',
    /class="rgi-prev"/.test(src) && /id="rgi-pdf"/.test(src) && /id="rgi-csv"/.test(src) && /id="rgi-md"/.test(src));
ok('informe: el PDF se imprime con el maquetado del informe general',
    /rxImprimirHTML\(rxGeoInfHTML\(rxGeoInfReune\(\)\)\)/.test(src) &&
    /rxInfEstilo\(\)/.test(src) && /rxInfCabecera\(/.test(src) && /rxInfPie\(\)/.test(src));
ok('informe: el CSV sale evento a evento', /rxCsvCelda/.test(src) &&
    /'Fecha y hora', 'Evento', 'Geocerca', 'Eco', 'Chofer', 'Minutos', 'Detalle', 'Lat', 'Lon', 'Fuente'/.test(src));
ok('informe: el markdown con tablas', /rxReplayDescargar\(rxGeoInfNombreArchivo\(d, '\.md'\)/.test(src));
ok('informe: el nombre del archivo lleva geocerca, modo y fecha',
    /function rxGeoInfNombreArchivo\(d, ext\)/.test(src) &&
    /\? 'paradas_' : 'cruces_'/.test(src) && /rondo_geocerca_/.test(src));
ok('informe: lee los cuatro origenes de datos', /function rxGeoInfDeBitacora\(/.test(src) &&
    /function rxGeoInfDeViajes\(/.test(src) && /function rxGeoInfDeReplay\(/.test(src) &&
    /function rxGeoInfDeRastreo\(/.test(src));
ok('rastreo: recorre las trazas de todas las unidades',
    /for \(const k of Object\.keys\(trazas\)\)/.test(src) && /rxGeoInfCruces\(pts, rxGeoInfZonaDe, \{ eco: k, fuente: 'rastreo' \}\)/.test(src));
ok('rastreo: paradas con detector unico y umbrales configurables',
    /function rxGeoInfParadasDePuntos\(/.test(src) && /rxGeoInfParam\('pMin', 2/.test(src) &&
    /rxGeoInfParadasDePuntos\(\s*[\s\S]*?s: p\.v \}\)\), k, 'rastreo'/.test(src));
ok('parada: parametros de minutos, velocidad y margen de borde en `RX_GEO`',
    /pMin: 2, pVel: 3, pMargen: 60,/.test(src) && /id="rgi-pmin"/.test(src) &&
    /id="rgi-pvel"/.test(src) && /id="rgi-pmargen"/.test(src));
ok('parada: la deteccion resuelve la zona por dentro, centro o margen de borde',
    /function rxGeoInfZonaCerca\(/.test(src) && /geoAlertaDentro\(z, lat, lon, margen\)/.test(src));
ok('chofer: se saca de los campos personalizados y se agrega por unidad',
    /function rxGeoInfChofer\(/.test(src) && /conductor\|chofer\|driver\|piloto/.test(src) &&
    /choferes: \{\}/.test(src) && /f\.choferes\[e\.chofer\]/.test(src));
ok('rastreo: quien esta dentro ahora',
    /tipo: 'dentro', eco: info\.eco \|\| clave/.test(src) && /Dentro ahora/.test(src));
ok('rastreo: alcance todas / seleccionadas',
    /function rxGeoInfSoloSel\(\)/.test(src) && /function rxGeoInfEnSeleccion\(clave, info\)/.test(src) &&
    /data-rgi="unidades"', 'todas'/.test(src) && /data-rgi="unidades"', 'sel'/.test(src));
ok('rastreo: la cache separa todas de seleccionadas',
    /const key = f \+ \(\(f === 'rastreo'\) \? ':' \+ \(RX_GEO\.unidades \|\| 'todas'\) : ''\)/.test(src));
ok('historial: escaneo con una peticion por unidad, cancelable y con tope',
    /function rxGeoInfEscanear\(onProg, token\)/.test(src) &&
    /messages\/load_interval/.test(src) && /RX_GEO_HIST_MAX_U/.test(src) &&
    /token\.cancelado/.test(src));
ok('historial: deteccion sobre mensajes crudos (pura)',
    /function rxGeoInfDeMensajes\(msgs, eco, fuente, chofer\)/.test(src) &&
    /rxGeoInfCruces\(pts, rxGeoInfZonaDe, \{ eco: eco, fuente: fuente \|\| 'historial' \}\)/.test(src) &&
    /rxGeoInfParadasDePuntos\(arr, eco, fuente \|\| 'historial', chofer\)/.test(src));
ok('historial: es la fuente por defecto con geocerca y flota',
    /if \(RX_GEO\.zona && hay\.some\(\(h\) => h\.k === 'historial'\)\) \{\s*\n\s*RX_GEO\.fuente = 'historial';/.test(src));
ok('sin geocerca se prefiere una fuente local (instantanea)',
    /const local = hay\.find\(\(h\) => h\.k !== 'historial'\)/.test(src));
ok('historial: el dialogo lo escanea con la barra por unidad',
    /if \(RX_GEO\.fuente === 'historial'\)/.test(src) && /'Consultando ' \+ hechas/.test(src));
ok('dialogo: boton "Generar reporte" (no recarga en cada cambio)',
    /id="rgi-generar"/.test(src) && /Generar reporte/.test(src) &&
    /RX_GEO\.listo = false;\s*\n\s*pinta\(false\);/.test(src));
ok('dialogo: al abrir no barre la flota (espera al boton con Plataforma)',
    /pinta\(RX_GEO\.fuente !== 'historial'\)/.test(src));
ok('historial: peticiones en paralelo con pool',
    /const RX_GEO_HIST_CONC = 10/.test(src) && /const obrero = async \(\) =>/.test(src) &&
    /await Promise\.all\(tareas\)/.test(src));
ok('historial: la flota entera se escanea (tope solo de seguridad) y sin datos se saltan',
    /const RX_GEO_HIST_MAX_U = 5000/.test(src) && /rango\.desde > 0 && t < rango\.desde\) \{ sinDatos\+\+; continue; \}/.test(src));
ok('escaneo: los fallos de la plataforma se reintentan y se muestran',
    /const RX_GEO_HIST_MAX_MSG = 400000/.test(src) &&
    /async function rxGeoInfCargaTrozo\(uid, desde, hasta, token\)/.test(src) &&
    /fallos: fallos, errores: errores/.test(src) &&
    /unidad\(es\) fallaron al consultar/.test(src));
ok('escaneo: reanuda por trozos cacheados (no se pierde el trabajo al cortar)',
    /const _rxGeoTrozo = new Map\(\)/.test(src) && /function rxGeoInfTrozos\(desde, hasta, paso\)/.test(src));
ok('informe: el boton se vuelve "Cancelar busqueda" mientras barre',
    /id="rgi-cancel"/.test(src) && /Cancelar busqueda/.test(src) &&
    /RX_GEO\._token\.cancelado = true;/.test(src) && /detiene el barrido y conserva lo encontrado/.test(src));
ok('informe: mientras barre no se puede volver a generar ni cambiar opciones',
    /if \(rxGeoInfBuscando\(\)\) return;/.test(src) && /RX_GEO\._buscando = true;/.test(src) &&
    /RX_GEO\._buscando = false;/.test(src) && /function rxGeoInfBloq\(\) \{ return rxGeoInfBuscando\(\) \? ' disabled' : ''; \}/.test(src));
ok('informe: el repintado en vivo solo rehace la zona de datos (no el select de geocercas)',
    /<div id="rgi-dyn">/.test(src) && /function rxGeoInfCuerpoDyn\(d, generarPend\)/.test(src) &&
    /dyn\.innerHTML = rxGeoInfCuerpoDyn\(rxGeoInfReune\(\), true\)/.test(src));
ok('informes: ejecuta la plantilla elegida por API y por trozos',
    /async function rxInfPlantillas\(\)/.test(src) && /id="rgi-ejecutar"/.test(src) &&
    /id="rgi-cancel"/.test(src) && /report\/exec_report/.test(src) &&
    /async function rxInfCorre\(tpl, desde, hasta, unidades, onProg, token(, forzar)?(, defFijo)?\)/.test(src) &&
    /data-i="vista"/.test(src) && /rxInfResumenUnidad/.test(src));
// V8.1: acceso oculto a los informes de la plataforma (5 clics en el logo).
ok('informes: el boton arranca oculto y se revela con el gesto',
    /data-reveal="informes"/.test(src) && /function rxRevelarInformes\(\)/.test(src) &&
    /function rxBindLogoRevelar\(\)/.test(src) && /NECESARIOS = 5/.test(src) &&
    /rxBindLogoRevelar\(\)/.test(src) && /rxRevelado\('informes'\)/.test(src));
ok('informes: paintTools respeta el reveal persistente',
    /if \(el\.dataset\.reveal\)/.test(src) && /rxRevelado\(el\.dataset\.reveal\)/.test(src) &&
    /writeJSON\(LS\.revelado, APP\.revelado\)/.test(src) && /revelado: 'rondo\.api\.revelado'/.test(src) &&
    /function rxPintaReveal\(\)/.test(src) && /rondo-replay-informe-geo" data-reveal="informes"/.test(src));
// V8.1: reporte extra de perdida de combustible dentro del dialogo.
ok('informes: la plantilla integrada de combustible encabeza la lista',
    /RX_FUEL_TPL/.test(src) && /plantillas = \[RX_FUEL_TPL, RX_CARN_TPL\]\.concat\(plantillas\)/.test(src) &&
    /'Perdida de combustible'/.test(src));
ok('informes: descarta la perdida si el nivel vuelve a subir o si es trasvase entre tanques',
    /recuperaMin/.test(src) && /recuperaPlat/.test(src) && /function rxFuelRecuperado\(/.test(src) &&
    /function rxFuelMarcaRecuperacion\(/.test(src) && /function rxFuelAplicaRecuperacion\(/.test(src) &&
    /trasvase/i.test(src) && /id="rgi-fuel-recup"/.test(src) && /rxFuelAplicaRecuperacion\(an, cfgF/.test(src));
ok('informes: convergencia con carnada integrada (puntos, mapa, PDF, geocercas y datos por punto)',
    /const RX_CARN_TPL/.test(src) && /function carnPuntos\(/.test(src) && /function carnHTML\(/.test(src) &&
    /function carnCreaGeocercas\(/.test(src) && /function carnCSVDatos\(/.test(src) && /id="rgi-carn-lleg"/.test(src) &&
    /id="rgi-carn-geo"/.test(src) && /res = await carnCorre\(/.test(src) && /carnMapaDatos\(\)/.test(src) && /id="rgi-carn-geodesc"/.test(src));
ok('informes: todos los reportes nativos (recurso, ruta, retranslador), tablas elegibles y ajustes de formato',
    /AVL_RESOURCE: 'avl_resource'/.test(src) && /AVL_ROUTE: 'avl_route'/.test(src) && /AVL_RETRANSLATOR: 'avl_retranslator'/.test(src) &&
    /function rxInfDefTablasSel\(/.test(src) && /function rxInfAjustesDe\(/.test(src) && /data-tabsel=/.test(src) &&
    /function rxInfHash\(/.test(src));
ok('informes: informe de geocercas se prueba por varias formas (objeto, recurso+secundario, 0+secundario) y la plantilla propia se sanea',
    /function rxInfDefSana\(/.test(src) && /'c', 'cl', 'cp', 's', 'sl', 'sp'/.test(src) &&
    /recurso \+ /.test(src) && /geocerca secundaria/.test(src) && /info\.esGeo/.test(src));
ok('informes: el code 7 (plantilla que exige un filtro) reintenta con la definicion que lo rellena',
    /function rxInfDefConObjeto\(/.test(src) && /code 7\/\.test\(err\)/.test(src) &&
    /probo7 = true/.test(src) && /RX_INF\._datos = datos/.test(src));
ok('informes: la convergencia con carnada descarta geocercas, excluye bases y cruza toda la flota',
    /geoDescarta/.test(src) && /maxUnid/.test(src) && /rxFuelZona\(e\.lat, e\.lon\)/.test(src) &&
    /p\.flota && p\.flota\.length/.test(src) && /n\.unidades\.length > cfg\.maxUnid/.test(src) && /enHora/.test(src));
ok('informes: el reporte de combustible usa criterios fijos de robo',
    /function rxFuelDetecta\(msgs, opts\)/.test(src) && /function rxFuelCorre\(unidades, desde, hasta, opts, onProg, token\)/.test(src) &&
    /RX_FUEL_ROBO/.test(src) && /litros: 25/.test(src) && /puntajeMin: 5/.test(src) &&
    /id="rgi-fuel-litros"/.test(src) && /data-fuelmotor=/.test(src) &&
    /messages\/load_interval/.test(src) && /flags: 0, flagsMask: 0xFF00/.test(src));
ok('informes: filtro por marca de sensor y anti-rebote',
    /id="rgi-fuel-marca"/.test(src) && /function rxFuelFiltraMarca/.test(src) &&
    /rxFuelFiltraMarca\(base, RX_INF\.fuel\.marca\)/.test(src) &&
    /Anti-rebote/.test(src) && /marca: '\(SC\)'/.test(src));
ok('informes: diagnostico de sensores defectuosos/alterados',
    /function rxFuelMetricas/.test(src) && /function rxFuelVeredicto/.test(src) &&
    /id="rgi-fuel-km"/.test(src) && /id="rgi-fuel-l100"/.test(src) &&
    /sensoresFallo/.test(src) && /'Sensores'/.test(src));
ok('informes: catalogo de sensores y clave manual para detectar el nivel',
    /function rxFuelCatalogo/.test(src) && /function rxFuelClaves/.test(src) &&
    /flags: 1 \| 4096/.test(src) && /id="rgi-fuel-sensor"/.test(src) &&
    /rxFuelParamsVistos/.test(src));
ok('informes: filtro anti-picos y agrupacion de perdidas (datos coherentes)',
    /function rxFuelLimpia/.test(src) && /function rxFuelAgrupa/.test(src) &&
    /return rxFuelAgrupa\(out, o\)/.test(src));
ok('informes: fuente plataforma (descargas del informe nativo)',
    /function rxFuelTablaDescarga/.test(src) && /function rxFuelTplDescarga/.test(src) &&
    /function rxInfDefSoloTablas/.test(src) && /rxInfDefSoloTablas\(datos, desc\.tpl\.id, \['unit_thefts'\]\)/.test(src) &&
    /data-fuelsrc=/.test(src) && /fSrc\('plataforma'/.test(src) && /fSrc\('sensor'/.test(src) &&
    /function rxFuelCorrePlataforma/.test(src) && /rxFuelCorrePlataforma\(desc\.tpl, listaUn/.test(src) &&
    /rxFuelFiltraMarca\(baseUn, RX_INF\.fuel\.marca\)/.test(src) &&
    /p\.sensor_name = '\*'/.test(src) && /if \(info\.esGeo\) continue;/.test(src) && /forzar === 'flota'/.test(src));
ok('informes: descargas con unidad, ubicacion, coordenadas, inicio/fin, duracion, veredicto y motivo',
    /RX_FUEL_DESC_COLS = \['Unidad', 'Ubicaci\\u00f3n', 'Coordenadas'/.test(src) && /'Veredicto', 'Motivo'\]/.test(src) &&
    /function rxFuelParseFecha/.test(src) && /function rxFuelMapeaColsDescarga/.test(src) &&
    /rxFuelFmtDur\(e\.durSeg\)/.test(src) && /lista\.filter\(\(x\) => x\.i === idx\.ubi\)/.test(src));
ok('informes: descargas sin falsos positivos (une sensores, descarta sensor a 0, usa el algoritmo del fragmento 56)',
    /function rxFuelUneSensores/.test(src) && /function rxFuelEvalDescarga/.test(src) &&
    /combEvaluaEvento\(\{/.test(src) && /function rxFuelAnalizaDescargas/.test(src) &&
    /label: 'Descartados'/.test(src) && /label: 'Lugares repetidos'/.test(src) && /id="rgi-fuel-tasa"/.test(src));
ok('escaneo: con "todo" arranca donde la plataforma guarda el primer mensaje',
    /async function rxGeoInfPrimerMensaje\(uid\)/.test(src) && /loadCount: 1/.test(src) &&
    /Datos desde el /.test(src));
ok('escaneo: el progreso dice cuantas unidades van y cuanto se ha leido',
    /Math\.round\(leidos \/ 1000\) \+ 'k mensajes'/.test(src));
ok('historial: resultados en vivo mientras escanea',
    /parcial: true/.test(src) && /ultimoPintado/.test(src) &&
    /if \(mio === pintaN && \(ahora - ultimoPintado\) > 800\)/.test(src));
ok('parada: el hueco sin reportes prolonga la parada (motor apagado o solo-en-movimiento)',
    /const hueco = rxGeoInfParam\('pHueco', RX_GEO_HUECO_MIN, 0, 240\)/.test(src) &&
    /hueco > 0 && ultimo && desde/.test(src) && /id="rgi-phueco"/.test(src));
ok('historial: prioriza vigiladas y reporte reciente',
    /lista\.sort\(\(a, b\) => \{/.test(src) && /return \(b\.t \|\| 0\) - \(a\.t \|\| 0\)/.test(src));
ok('dialogo: aviso para buscar en la plataforma si no hay eventos',
    /class="rgi-aviso"/.test(src) && /Buscar en la plataforma/.test(src));
ok('informe: el PDF lista a los que estan dentro ahora',
    /'Dentro ahora \(' \+ filasDentro\.length/.test(src) && /filasDentro/.test(src));
ok('informe: la tabla marca "dentro ahora"', /const dn = \(c\.dentro \? 'Si' : '-'\)/.test(src));
ok('informe: agrega cruces y paradas por unidad', /function rxGeoInfAgrupa\(eventos, modo\)/.test(src) &&
    /entradas: filas\.reduce/.test(src) && /min: filas\.reduce/.test(src));
ok('informe: resumen por geocerca para la segunda tabla',
    /function rxGeoInfPorZona\(eventos, orden\)/.test(src));
ok('informe: sin datos avisa en vez de abrir en vacio',
    /adviceWarn\('Sin datos de geocercas'/.test(src));
ok('avisos: la bitacora guarda la geocerca del aviso',
    /zona: alert\.zona \|\| ''/.test(src));
ok('reglas: pasan su geocerca al aviso',
    /eco: info\.eco, zona: actual/.test(src) && /eco: info\.eco, zona: previo/.test(src) &&
    /eco: info\.eco, zona: R\.zona/.test(src) && /eco: info\.eco, zona: nom/.test(src));
ok('RONDO_DOC menciona la alerta por geocerca', /Alerta de geocercas \(por geocerca/.test(src) &&
    /Cada geocerca tiene ademas su propia alerta/.test(src));

// v5.14.6: fix de los dos botones Cerrar + nueva tab Chat IA.
ok('abrirDialogo auto-hide cancel si mismo texto que OK', /cancelText !== okText/.test(src));
ok('abrirDialogo conserva cancel si cancel === false', /opts\.cancel !== false && cancelText !== okText/.test(src));
ok('tab Chat IA existe', /data-tab="chat"/.test(src));
ok('tab Chat IA arranca oculta (display:none)', /tab-ia[\s\S]{0,80}style="display:none"/.test(src));
ok('wrap-chat existe', /id="rondo-wrap-chat"/.test(src));
ok('chat-log existe', /id="rondo-chat-log"/.test(src));
ok('chat-input existe', /id="rondo-chat-input"/.test(src));
ok('chat-send button existe', /id="rondo-chat-send"/.test(src));
ok('chat-clear button existe', /id="rondo-chat-clear"/.test(src));
ok('paintTabsChat existe', /function paintTabsChat\(/.test(src));
ok('paintTabsChat muestra solo si IA habilitada + key', /APP\.config\.iaHabilitada && APP\.config\.iaApiKey/.test(src));
ok('paintTabsChat redirige a dash si tab chat estaba abierta', /APP\.tab === 'chat'[\s\S]{0,100}APP\.tab = 'dash'/.test(src));
ok('pintarChat existe', /function pintarChat\(/.test(src));
ok('pintarChat muestra empty state con ejemplos', /Preguntale algo a la IA/.test(src));
ok('pintarChat usa rondo-chat-bubble', /class="rondo-chat-bubble"/.test(src));
ok('pintarChat auto-scroll al fondo', /log\.scrollTop = log\.scrollHeight/.test(src));
ok('pintarChat usa animacion de entrada', /@keyframes rondo-chat-in/.test(src));
ok('pintarChat usa typing indicator', /@keyframes rondo-chat-typing/.test(src));
ok('aiChatLlamar existe', /async function aiChatLlamar\(/.test(src));
ok('aiChatLlamar usa iaLimiteExcedido', /aiChatLlamar[\s\S]{0,1500}iaLimiteExcedido\(\)/.test(src));
ok('aiChatLlamar construye messages con system + historial', /role: m\.role === 'ia' \? 'assistant' : m\.role/.test(src));
ok('aiChatLlamar contabiliza la llamada', /async function aiChatLlamar[\s\S]{0,4000}iaContadorSumar/.test(src));
ok('chatEnviar existe', /async function chatEnviar\(/.test(src));
ok('chatEnviar verifica IA habilitada', /APP\.config\.iaHabilitada \|\| !APP\.config\.iaApiKey/.test(src));
ok('chatEnviar abre Ajustes si IA no configurada', /abrirCfg\(\)[\s\S]{0,200}data-cfg="ia"/.test(src));
ok('chatEnviar envia ultimos 20 mensajes', /slice\(0, -20\)/.test(src) || /slice\(-20\)/.test(src));
ok('chatEnviar maneja errores con mensaje tipo error', /role: 'error'/.test(src));
ok('chatEnviar guarda en sessionStorage', /guardarChat\(\)/.test(src));
ok('limpiarChat existe', /function limpiarChat\(/.test(src));
ok('limpiarChat borra sessionStorage', /sessionStorage\.removeItem\(CHAT_KEY\)/.test(src));
ok('chatContextoFlota existe', /function chatContextoFlota\(/.test(src));
ok('chatContextoFlota devuelve alertasHoy y porSeveridad', /alertasHoy: hoyFiltrado\.length[\s\S]{0,200}porSeveridad/.test(src));
ok('CHAT_SYS es string.raw con reglas', /const CHAT_SYS = String\.raw[\s\S]{0,5000}sin emojis/.test(src));
ok('CHAT_SYS menciona Mexico y espanol', /Mexico[\s\S]{0,2000}espanol/.test(src));
ok('bindings: chatSendBtn -> chatEnviar', /chatSendBtn\.addEventListener\('click', \(\) => chatEnviar\(\)\)/.test(src));
ok('bindings: Enter envia, Shift+Enter inserta nueva linea', /e\.key === 'Enter' && !e\.shiftKey/.test(src));
ok('bindings: textarea autoresize', /Math\.min\(140, chatInput\.scrollHeight\)/.test(src));
ok('bindings: chatClearBtn con confirmacion', /rondoConfirm\('Limpiar conversacion'/.test(src));
ok('setTab incluye chat y replay en ids', /'dash', 'unidades', 'alertas', 'rutas', 'caravana', 'replay', 'chat', 'zonas'/.test(src));
ok('setTab pinta chat al cambiar', /else if \(name === 'chat'\) pintarChat\(\)/.test(src));
ok('toggleIA llama paintTabsChat', /paintIABatchBtn\(\);[\s\S]{0,200}paintTabsChat/.test(src));
ok('cargarChat al arranque', /cargarChat\(\);[\s\S]{0,200}paintTabsChat\(\)/.test(src));
ok('CSS chat: bubble user alineado derecha', /\.rondo-chat-msg\.user\{align-self:flex-end/.test(src));
ok('CSS chat: bubble ia alineado izquierda', /\.rondo-chat-msg\.ia\{align-self:flex-start/.test(src));
ok('CSS chat: typing indicator', /\.rondo-chat-typing span\{width:6px/.test(src));

// v5.14.7: chat sin parpadeo + toggle "Toda la flota".
ok('default chatTodaFlota = false', /chatTodaFlota:\s*false/.test(src));
ok('checkbox rondo-chat-all existe', /id="rondo-chat-all"/.test(src));
ok('label rondo-chat-scope existe', /class="rondo-chat-scope"/.test(src));
ok('CSS switch chat-scope existe', /\.rondo-chat-scope-track\{/.test(src));
ok('CSS switch checked mueve el dot', /input:checked \+ \.rondo-chat-scope-track \.rondo-chat-scope-dot\{transform:translateX\(13px\)/.test(src));
ok('chatContextoFlota respeta chatTodaFlota', /const toda = !!APP\.config\.chatTodaFlota/.test(src));
ok('chatContextoFlota filtra por shouldWatch si no toda', /if \(toda\) return true;[\s\S]{0,120}shouldWatch\(u\)/.test(src));
ok('chatContextoFlota devuelve alcance', /alcance: toda \? 'toda la flota' : 'solo unidades vigiladas'/.test(src));
ok('chatContextoFlota devuelve unidadesEnAlcance', /unidadesEnAlcance: unidadesRaw\.length/.test(src));
ok('helper chatMsgHTML existe', /function chatMsgHTML\(/.test(src));
ok('helper chatEmptyHTML existe', /function chatEmptyHTML\(/.test(src));
ok('helper setChatTyping existe', /function setChatTyping\(/.test(src));
ok('helper scrollChatBottom existe', /function scrollChatBottom\(/.test(src));
ok('helper appendMensajeChat existe', /function appendMensajeChat\(/.test(src));
ok('helper renderChatLog existe', /function renderChatLog\(/.test(src));
ok('pintarChat NO re-renderiza si el log tiene hijos', /if \(log\.children\.length\) return;/.test(src));
ok('pintarChat sincroniza el checkbox chat-all', /allEl\.checked = !!APP\.config\.chatTodaFlota/.test(src));
ok('appendMensajeChat quita el empty state', /const vacio = log\.querySelector\('\.rondo-chat-empty'\)/.test(src));
ok('scrollChatBottom no mueve si el usuario scrolleo arriba', /lejos < 120/.test(src));
ok('chatEnviar usa appendMensajeChat (no re-render)', /appendMensajeChat\(userMsg\)/.test(src));
ok('chatEnviar usa setChatTyping', /setChatTyping\(true\)/.test(src) && /setChatTyping\(false\)/.test(src));
ok('chatEnviar no llama pintarChat', !/async function chatEnviar[\s\S]{0,2000}pintarChat\(\)/.test(src));
ok('bindings: chatAllEl guarda en config', /APP\.config\.chatTodaFlota = !!chatAllEl\.checked/.test(src));
ok('bindings: chatAllEl persiste en LS', /chatAllEl\.addEventListener\('change'[\s\S]{0,400}writeJSON\(LS\.cfg/.test(src));
ok('limpiarChat usa renderChatLog', /limpiarChat[\s\S]{0,300}renderChatLog\(\)/.test(src));

// v5.14.8: manual como contexto de la IA + contexto de flota enriquecido.
ok('RONDO_DOC existe como String.raw', /const RONDO_DOC = String\.raw/.test(src));
// La ventana es amplia a proposito: la guia crece con cada feature nueva y
// el objetivo es que no se rompa porañadir un bullet.
ok('RONDO_DOC describe el panel y las tabs', /RONDO_DOC[\s\S]{0,4000}Dashboard[\s\S]{0,2600}Unidades[\s\S]{0,2600}Chat IA/.test(src));
ok('RONDO_DOC lista reglas', /Sin senal \(5 min\)[\s\S]{0,2000}Detenida en geocerca/.test(src));
ok('RONDO_DOC lista ajustes', /AJUSTES \(engranaje[\s\S]{0,2000}IA: habilitar/.test(src));
// El rango de atajos debe coincidir con las pestañas reales (43-teclas.js),
// no fijarse a mano: asi no se desfasa al añadir o quitar pestañas.
const mTabsDoc = src.match(/const tabs = \{([^}]*)\}/);
const nTabsDoc = mTabsDoc ? (mTabsDoc[1].match(/'[^']*'\s*:/g) || []).length : 0;
ok('RONDO_DOC lista atajos', nTabsDoc > 0 && new RegExp('ATAJOS: Alt\\+1\\.\\.' + nTabsDoc).test(src),
    'atajos=' + nTabsDoc);
ok('CHAT_SYS inyecta RONDO_DOC', /=== MANUAL DE RONDO \(contexto de uso\) ===\n` \+ RONDO_DOC/.test(src));
ok('CHAT_SYS menciona las dos fuentes', /Tienes DOS fuentes de informacion/.test(src));
ok('chatContextoFlota incluye detalle por unidad', /detalle\.push\(\{[\s\S]{0,300}eco, placa: info\.placa/.test(src));
ok('chatContextoFlota incluye zona o null (fuera)', /zona: zona \|\| null/.test(src));
ok('chatContextoFlota cuenta unidadesFueraDeGeocerca', /unidadesFueraDeGeocerca: fueraDeGeocerca\.length/.test(src));
ok('chatContextoFlota lista offlineFueraDeGeocerca', /offlineFueraDeGeocerca: offlineFuera\.slice\(0, 40\)/.test(src));
ok('chatContextoFlota devuelve unidades[]', /unidades: detalle/.test(src));
ok('chatContextoFlota cap de detalle configurable', /detalle\.length < \(Number\(APP\.config\.iaMaxUnidades\) \|\| 120\)/.test(src));
ok('chatContextoFlota cap de geocercas configurable', /geocercasTodas\.slice\(0, Number\(APP\.config\.iaMaxGeocercas\) \|\| 1200\)/.test(src));
ok('chatContextoFlota incluye geocercasCargadas', /geocercasCargadas: zonasCargadas/.test(src));
ok('chatContextoFlota incluye ecosFueraDeGeocerca', /ecosFueraDeGeocerca: fueraDeGeocerca\.slice\(0, 40\)/.test(src));
ok('chatContextoFlota lista TODAS las geocercas con unidades dentro', /geocercasTodas = zonasCargadas \? \(APP\.zonas \|\| \[\]\)\.map\(/.test(src) && /unidadesDentro: porZona\.get\(nom\)/.test(src) && /geocercasTotal/.test(src));
ok('chatContextoFlota resumen de zonas de riesgo', /zonasDeRiesgo: riesgoResumen/.test(src));
ok('chatContextoFlota cuenta rutas activas', /rutasActivas: Object\.keys\(APP\.rutas \|\| \{\}\)\.length/.test(src));
ok('chatContextoFlota ultimosAvisos con detalle', /detalle: \(a\.detalle \|\| ''\)\.slice\(0, 160\)/.test(src));
ok('chatContextoFlota desconexionesHoy', /desconexionesHoy: desconexiones/.test(src));
ok('chatContextoFlota detecta zonas sin cargar', /const zonasCargadas = !!\(APP\.config\.loadZones && \(APP\.zonas \|\| \[\]\)\.length\)/.test(src));
ok('CHAT_SYS describe los campos del contexto', /unidades\[\]: por unidad -> eco, placa, estado/.test(src));
ok('CHAT_SYS advierte si geocercas no cargadas', /Si geocercasCargadas es false, NO afirmes que una unidad esta "fuera de geocerca"/.test(src));
ok('CHAT_SYS explica offlineFueraDeGeocerca', /offlineFueraDeGeocerca: unidades SIN SENAL y fuera de geocerca/.test(src));
ok('atajo Alt+7 abre chat', /'6': 'caravana', '7': 'chat'/.test(src));
ok('Alt+7 solo si IA configurada', /tabs\[e\.key\] !== 'chat' \|\| \(APP\.config\.iaHabilitada && APP\.config\.iaApiKey\)/.test(src));
ok('ayuda rapida menciona Chat IA', /<b>Chat IA<\/b>: consultas libres a la IA/.test(src));
ok('ayuda rapida tiene seccion Chat con la IA', /<h4>Chat con la IA<\/h4>/.test(src));
ok('ayuda rapida menciona Alt+7', /<kbd>Alt<\/kbd>\+<kbd>7<\/kbd>: Chat IA/.test(src));
ok('MANUAL.md tiene seccion Chat con la IA', /## Chat con la IA/.test(require('fs').readFileSync(require('path').join(__dirname, '..', 'MANUAL.md'), 'utf8')));
ok('MANUAL.md menciona las ocho pestanas', /## Las ocho pestanas/.test(require('fs').readFileSync(require('path').join(__dirname, '..', 'MANUAL.md'), 'utf8')));
ok('MANUAL.md lista regla Detenida en geocerca', /Detenida en geocerca \| Lleva parada dentro de una geocerca/.test(require('fs').readFileSync(require('path').join(__dirname, '..', 'MANUAL.md'), 'utf8')));
ok('MANUAL.md lista regla Aproximacion a zona de riesgo', /Aproximacion a zona de riesgo \| Una unidad en movimiento/.test(require('fs').readFileSync(require('path').join(__dirname, '..', 'MANUAL.md'), 'utf8')));
ok('MANUAL.md atajo Alt+7', /Alt.*\+.*7.*Chat IA/.test(require('fs').readFileSync(require('path').join(__dirname, '..', 'MANUAL.md'), 'utf8')));

// v5.14.1: sistema de updates rehecho.
ok('VER constante existe', /const VER = ['"]\d+\.\d+\.\d+['"]/.test(src));
ok('@version sincronizado con VER (dinamico)', (function () {
    const a = src.match(/@version\s+(\d+\.\d+\.\d+)/);
    const b = src.match(/const VER = ['"](\d+\.\d+\.\d+)['"]/);
    return !!(a && b && a[1] === b[1]);
})());
ok('@connect raw.githubusercontent.com', /\/\/ @connect\s+raw\.githubusercontent\.com/.test(src));
ok('@connect api.github.com', /\/\/ @connect\s+api\.github\.com/.test(src));
ok('parseVersionHeader null-safe', /if \(!text \|\| typeof text !== 'string'\) return null/.test(src));
ok('parseVersionHeader usa regex estricto', /parseVersionHeader[\s\S]{0,200}0-9/.test(src));
ok('cmpVersion null-safe', /if \(!a \|\| !b \|\| typeof a !== 'string' \|\| typeof b !== 'string'\) return 0/.test(src));
ok('parseVersionFromFilename existe', /function parseVersionFromFilename\(name\)/.test(src));
ok('autodetectarVER existe', /function autodetectarVER\(/.test(src));
ok('autodetectarVER usa document.currentScript', /document\.currentScript/.test(src));
ok('autodetectarVER usa GM_xmlhttpRequest', /const gm = gmXhr\(\)/.test(src));
ok('autodetectarVER avisa si VER declarado deriva', /VER declarado \([\s\S]+?\) no coincide con @version detectado/.test(src));
ok('fetchVersionRemota usa httpRequest (no fetch directo)', /async function fetchVersionRemota[\s\S]{0,500}httpRequest\(/.test(src));
ok('fetchVersionRemota no usa fetch directo', !/function fetchVersionRemota[\s\S]{0,400}await fetch\(/.test(src));
ok('fetchVersionDesdeChangelogs existe', /async function fetchVersionDesdeChangelogs\(/.test(src));
ok('UPDATE_CHANGELOGS_API apunta a api.github.com', /UPDATE_CHANGELOGS_API = 'https:\/\/api\.github\.com\/repos\/leriart\/AE-Track\/contents\/changelogs'/.test(src));
ok('comprobarActualizacion prueba multiples fuentes', /intentos\.push\(\{ fuente: 'main'/.test(src) && /intentos\.push\(\{ fuente: 'dev'/.test(src) && /intentos\.push\(\{ fuente: 'changelogs'/.test(src));
ok('estado unknown cuando todas las fuentes fallan', /APP\.update\.state = 'unknown'/.test(src));
ok('finalizarUpdate maneja available/ahead/current', /APP\.update\.state = 'available'[\s\S]{0,2000}APP\.update\.state = 'ahead'[\s\S]{0,2000}APP\.update\.state = 'current'/.test(src));
ok('guardarUpdatePersistente persiste lastCheck', /localStorage\.setItem\('rondo\.api\.update'/.test(src));
ok('cargarUpdatePersistente restaura lastCheck', /localStorage\.getItem\('rondo\.api\.update'\)[\s\S]{0,400}APP\.update\.lastCheck/.test(src));
ok('paintVersionChip existe', /function paintVersionChip\(/.test(src));
ok('chip de version en cabecera', /id="rondo-version-chip"/.test(src));
ok('CSS chip version color por estado', /rondo-version-chip\[data-estado=\\?"(available|current|ahead|checking|unknown|error)\\?"\]/.test(src));
ok('click del chip fuerza comprobacion', /verChip[\s\S]{0,1500}comprobarActualizacion\(\)/.test(src));
ok('doble click del chip abre Ajustes', /ahora - lastClickChip < 350[\s\S]{0,400}cfg="avanzado"/.test(src));
ok('intervalo de check a 6h (no 30min)', /UPDATE_CHECK_INTERVAL_MS = 6 \* 60 \* 60 \* 1000/.test(src) && /setInterval\(comprobarActualizacion, UPDATE_CHECK_INTERVAL_MS\)/.test(src));
ok('re-check al recuperar foco', /window\.addEventListener\('focus', focusHandler\)/.test(src) && /visibilitychange[\s\S]{0,300}focusHandler/.test(src));
ok('cargarUpdatePersistente al arranque', /cargarUpdatePersistente\(\);[\s\S]{0,400}autodetectarVER\(\)/.test(src));

// v5.14: regla predictiva de aproximacion a zona de riesgo.
ok('default riesgoPredictMinScore = 4', /riesgoPredictMinScore:\s*4/.test(src));
ok('default riesgoPredictBufferM = 500', /riesgoPredictBufferM:\s*500/.test(src));
ok('default riesgoPredictNocturno = false', /riesgoPredictNocturno:\s*false/.test(src));
ok('default riesgoPredictNocturnoDesde = 22:00', /riesgoPredictNocturnoDesde:\s*'22:00'/.test(src));
ok('default riesgoPredictNocturnoHasta = 05:00', /riesgoPredictNocturnoHasta:\s*'05:00'/.test(src));
ok('default reglas.riesgoPredict = false', /riesgoPredict:\s*false/.test(src));
ok('funcion reglaRiesgoPredict existe', /async function reglaRiesgoPredict\(/.test(src));
ok('toggle c-r-riesgo-pre existe', /checkRow\('c-r-riesgo-pre'/.test(src));
ok('input c-riesgo-pre-min existe', /numRow\('c-riesgo-pre-min'/.test(src));
ok('input c-riesgo-pre-buffer existe', /numRow\('c-riesgo-pre-buffer'/.test(src));
ok('input c-riesgo-pre-vel existe', /numRow\('c-riesgo-pre-vel'/.test(src));
ok('input c-riesgo-pre-cooldown existe', /numRow\('c-riesgo-pre-cooldown'/.test(src));
ok('check c-riesgo-pre-noct existe', /checkRow\('c-riesgo-pre-noct'/.test(src));
ok('input c-riesgo-pre-desde existe', /id="c-riesgo-pre-desde"/.test(src));
ok('input c-riesgo-pre-hasta existe', /id="c-riesgo-pre-hasta"/.test(src));
ok('save handler recoge reglas.riesgoPredict', /cf\.reglas\.riesgoPredict = !!riesgoPreEl\.checked/.test(src));
ok('save handler recoge riesgoPredictMinScore', /cf\.riesgoPredictMinScore = clamp\(isoNum\(riesgoPreMinEl\.value/.test(src));
ok('save handler recoge riesgoPredictBufferM', /cf\.riesgoPredictBufferM = clamp\(isoNum\(riesgoPreBufferEl\.value/.test(src));
ok('save handler recoge riesgoPredictNocturno', /cf\.riesgoPredictNocturno = !!riesgoPreNoctEl\.checked/.test(src));
ok('reglaRiesgoPredict valida ventana nocturna', /if \(!d \|\| !h \|\| !enVentanaHoraria\(ahora, d, h\)\) return;/.test(src));
ok('helpers parseHora/ahoraMinutos/enVentanaHoraria', /function parseHora\(/.test(src) && /function ahoraMinutos\(/.test(src) && /function enVentanaHoraria\(/.test(src));
ok('regla predictiva llama a haversine con prev.lat/prev.lon', /haversine\(prev\.lat, prev\.lon, zObj\.centro/.test(src));
ok('regla predictiva usa cooldowns por unidad+zona', /info\.clave \+ '::riesgoPredict::' \+ candidata\.id/.test(src));
ok('evaluateUnit llama reglaRiesgoPredict', /await reglaRiesgoSinSenal\(st, prev, R, info, etq\)[\s\S]{0,80}await reglaRiesgoPredict\(st, prev, R, info, etq\)/.test(src));
ok('regla predictiva filtra por velocidad minima', /riesgoPredictVelMin \|\| 5/.test(src) && /st\.vel < velMin/.test(src));
ok('regla predictiva exige distancia previa mayor', /distPrev > candidata\.dist \+ 5/.test(src));
ok('prompt patrones lista parametros con cooldownMin/giroGrados (sin comillas)', /\bcooldownMin\b[\s\S]{0,500}\bgiroGrados\b/.test(src));

// Riesgo: superficie movida a Ajustes, con boton Configurar y status compacto.
ok('riesgo tiene boton Configurar', src.indexOf('id="rondo-riesgo-configurar"') >= 0);
ok('riesgo tiene container de drop', src.indexOf('id="rondo-riesgo-drop"') >= 0);
ok('riesgo ya no tiene toolbar de URL', src.indexOf('rondo-riesgo-toolbar-url') < 0);
ok('riesgo ya no tiene parametros inline', src.indexOf('id="rondo-riesgo-parametros"') < 0);
ok('riesgo usa rondo-usym', src.indexOf('rondo-usym') >= 0);

// Unidades en tarjetas (sin tabla) y con barra de orden.
ok('lista de unidades es contenedor .rondo-uni-list', src.indexOf('class="rondo-uni-list"') >= 0);
ok('hay plantilla de tarjeta rondo-uni-card', src.indexOf('rondo-uni-card') >= 0);
ok('selector de orden de unidades presente', src.indexOf('rondo-uni-orden') >= 0);
ok('sin thead en unidades', src.indexOf('<tbody id="rondo-body">') < 0);
// La delegacion de eventos usa .fila (no tr.fila).
ok('delegacion usa closest(".fila")', src.indexOf("closest('.fila')") >= 0 || src.indexOf('closest(".fila")') >= 0);

// v5.15: rutas multipunto, municipios OSM, busqueda difusa, geocercas ampliadas.
ok('default desvioMunicipio = true', /desvioMunicipio:\s*true/.test(src));
ok('default desvioMunicipioM = 3000', /desvioMunicipioM:\s*3000/.test(src));
ok('default paradaLlegadaM = 150', /paradaLlegadaM:\s*150/.test(src));
ok('OSRM multipunto existe', /async function osrmRouteMulti\(/.test(src));
ok('A* multipunto existe', /async function astarRouteMulti\(/.test(src));
ok('planearRuta usa plan multipunto', /function planearRuta\(eco, destino/.test(src) && /Array\.isArray\(destino\.paradas\)/.test(src));
ok('estadoRuta reporta paradas', /totalParadas: paradas\.length/.test(src));
ok('reglaDestino alerta parada intermedia', /LLEGO A PARADA /.test(src));
ok('reglaDestino detecta regreso a base', /REGRESO A BASE/.test(src));
ok('desvio con tolerancia de municipio', /municipioEn\(st\.lat, st\.lon\)/.test(src) && /municipioDeRuta\(ruta, mun\)/.test(src));
ok('editor de paradas: modal', /rondo-plan-modal/.test(src));
ok('editor de paradas: modo secuencial/optimo', /id="rpm-modo"/.test(src) && /value="optimo"/.test(src));
ok('editor de paradas: buscador con sugerencias', /id="rpm-buscar"/.test(src) && /function catalogoParadas\(/.test(src));
ok('editor de paradas: funciones', /function abrirEditorParadas\(/.test(src) && /function guardarEditorParadas\(/.test(src));
ok('boton editar paradas en modal lista', /rondo-plan-open/.test(src));
ok('boton editar paradas en pestana Rutas', /rondo-plan-edit/.test(src));
ok('municipios OSM: parser Nominatim', /function municipioDesdeNominatim\(/.test(src) && /function municipioEn\(/.test(src));
ok('municipios: derivados de riesgo', /function recalcularMunicipiosRiesgo\(/.test(src));
ok('busqueda difusa: fuzzyScore', /function fuzzyScore\(/.test(src) && /function levenshteinAcotado\(/.test(src));
ok('optimizador de paradas', /function ordenarParadasOptimo\(/.test(src) && /function ordenarSegmento\(/.test(src));
ok('geocercas: KPIs', /id="rondo-geo-kpis"/.test(src));
ok('geocercas: buscador/orden/rol', /id="rondo-geo-buscar"/.test(src) && /id="rondo-geo-orden"/.test(src) && /id="rondo-geo-rol"/.test(src));
ok('geocercas: export CSV/GeoJSON', /function exportarGeocercasCSV\(/.test(src) && /function exportarGeocercasGeoJSON\(/.test(src));
ok('geocercas: usar como parada', /function elegirUnidadParaGeocerca\(/.test(src));
ok('IA: analisis de flota', /function aiAnalizarFlota\(/.test(src) && /const IA_SYSTEM_FLOTA/.test(src));
ok('IA: boton Analizar flota', /id="rondo-ia-flota"/.test(src) && /function aiFlotaUI\(/.test(src));
ok('IA: contexto de flota con rutas/municipios/config', /rutasResumen/.test(src) && /configResumen/.test(src) && /municipioActual/.test(src));
ok('ajustes: desvio municipio', /checkRow\('c-desvio-municipio'/.test(src) && /numRow\('c-desvio-municipio-m'/.test(src));
// v5.15: se elimino el modo flotante.
ok('sin codigo de modo flotante', src.indexOf('placePanel') < 0 && src.indexOf('savePanelPos') < 0 && src.indexOf('panelMode') < 0);
ok('sin CSS .dragging del panel', src.indexOf('#rondo-panel.dragging') < 0);

// v6.0.0: lista de unidades sin parpadeo, menu contextual anclado y botones rapidos.
ok('render incremental de tarjetas', /function renderLista\(/.test(src) && /function unidCardNode\(/.test(src) && /function unidCardUpdate\(/.test(src) && /_rondoItems/.test(src));
ok('paintTabla usa renderLista', /renderLista\(body, lista,/.test(src));
ok('estado vacio memoizado (no parpadea)', /body\._rondoVacio/.test(src));
ok('tarjeta se actualiza en el sitio (sin reescribir innerHTML)', /r\.velNum\.textContent = velTxt/.test(src) && /r\.rutaFill\.style\.width = pct/.test(src));
ok('botones rapidos por unidad', /class="u-quick"/.test(src) && /u-open/.test(src) && /u-route/.test(src) && /u-map/.test(src) && /u-watch/.test(src));
ok('CSS de botones rapidos', /\.rondo-uni-card \.u-quick/.test(src));
ok('menu contextual anula el transform base', /ctxEl\.style\.transform = 'none'/.test(src));
ok('menu contextual se ancla a la tarjeta', /function showMenu\(x, y, options, anchor\)/.test(src) && /anchor\.getBoundingClientRect/.test(src));
ok('menu contextual recibe la tarjeta', /copy-coords', icon: UIS\.copy, label: 'Copiar coordenadas' \}\s*\]\s*, card\)/.test(src));
ok('menu contextual con scroll y altura maxima', /#rondo-contexto\{[^}]*max-height:calc\(100vh - 16px\)/.test(src));
ok('click de botones rapidos por closest(button)', /u-route[\s\S]{0,400}abrirEditorParadas\(eco\)/.test(src) && /cl\.contains\('u-watch'\)/.test(src));
ok('velocidad suavizada (EMA dependiente del tiempo)',
    /velSuave: \{\}/.test(src) && /velSuaveTs: \{\}/.test(src) && /function velSuavizada\(/.test(src) &&
    /function alphaEMA\(/.test(src) && /APP\.velSuave\[clave\] = pv \* \(1 - a\) \+ st\.vel \* a/.test(src));
ok('alertas: exceso sostenido con histeresis y rearme',
    /function reglaVelocidadSostenida\(/.test(src) && /vel < umbral - 5/.test(src) &&
    /regla: 'velocidadSostenida'/.test(src) && /R\.velSostDesde = Date\.now\(\) \/ 1000/.test(src));
ok('alertas: umbrales de exceso sostenido en Ajustes',
    /'c-r-vel-sost'/.test(src) && /'c-vel-sost-kmh'/.test(src) && /'c-vel-sost-min'/.test(src) &&
    /reglas\.velocidadSostenida/.test(src) && /cf\.velSostenidaKmh/.test(src) && /cf\.velSostenidaMin/.test(src));
ok('area de geocerca: detecta poligono antes que circulo', /function _zonaEsCirculo\(/.test(src) && src.indexOf('if (z.t === 3 || (z.b && z.b.cen_x != null))') < 0);
ok('area de geocerca: shoelace y linea', /formula del area \(shoelace\)/.test(src) && /longitud x ancho/.test(src));

// v6.0.0: menus unificados de unidades/destinos/multipuntos y lista sin parpadeo.
ok('modal de unidades unificado', /Unidades y rutas/.test(src) && /id="rondo-modal-add-plan"/.test(src) && /id="rondo-modal-count"/.test(src));
ok('sintaxis de multipunto en el modal', /rondo-modal-sintaxis/.test(src) && /Tipos: <code>geo:<\/code>/.test(src));
ok('resumen de paradas por fila (chips)', /function resumenPlanHTML\(/.test(src) && /rondo-dest-chip/.test(src) && /rondo-dest-modo/.test(src));
ok('editor con motor seleccionable', /id="rpm-engine"/.test(src) && /_planEdit\.engine/.test(src));
ok('editor con vaciar y contador de paradas', /id="rpm-vaciar"/.test(src) && /rpm-count/.test(src));
ok('editor detecta coordenadas lat,lon', /if \(cm\) \{ tipo = 'coord'; coords = \{ lat: parseFloat\(cm\[1\]\)/.test(src));
ok('sugerencias con iconos por tipo', /icoTipo = \(t\) =>/.test(src));
ok('boton Unidades y rutas en herramientas', /id="rondo-unidades-menu"/.test(src));
ok('menu contextual unificado (sin ruta-plan/ruta-astar sueltos)', src.indexOf("id: 'ruta-plan'") < 0 && src.indexOf("id: 'ruta-astar'") < 0 && src.indexOf("id: 'ruta-paradas'") >= 0);
ok('tarjeta de unidad se actualiza por campos', /function unidCardNode\(/.test(src) && /function unidCardUpdate\(/.test(src) && src.indexOf('function renderCards(') < 0);

ok('init es idempotente (evita doble UI en modo hibrido)', /if \(APP\._iniciado\) return;/.test(src) && /APP\._iniciado = true;/.test(src));

// v6.0.2: indice de geocercas, histeresis ENTER/EXIT y limpieza de Ajustes.
ok('default geocercaEstableSeg = 15', /geocercaEstableSeg:\s*15/.test(src));
ok('indice espacial de geocercas', /function construirIndiceZonas\(/.test(src) && /APP\.zonasIndex/.test(src));
ok('histeresis ENTER/EXIT en reglaGeocerca', /R\.zonaEst/.test(src) && /R\.zonaPend/.test(src) && /geocercaEstableSeg \|\| 15/.test(src));
ok('evaluateUnit inicializa zonaEst/zonaPend', /zonaEst: prev/.test(src) && /zonaPendDesde: prev/.test(src));
ok('Ajustes Ventanas ya no configura la barra de botones', src.indexOf("c-b-main") < 0 && src.indexOf("c-b-plegada") < 0 && src.indexOf("rondo-b-reset") < 0);
ok('sin ocultar botones por clic derecho', src.indexOf("APP.barra.botones[key] = false") < 0);
ok('CSS de la barra de IA', /\.rondo-ia-bar\{/.test(src) && /\.rondo-ia-action\{/.test(src));

// v6.0.3: carga rapida de rutas (embarque) por busqueda difusa.
ok('boton Carga rapida en herramientas', /id="rondo-carga-btn"/.test(src));
ok('modal de carga rapida', /rondo-carga-modal/.test(src) && /function abrirCarga\(/.test(src));
ok('parser de clientes y emparejamiento', /function rxCargaParsearFilas\(/.test(src) && /function rxCargaEmparejarCliente\(/.test(src));
ok('lector xlsx solo lectura', /function rxCargaLeerXlsx\(/.test(src) && /DecompressionStream/.test(src));
ok('CSS del modal de carga', /#rondo-carga-modal \.carga-card\{/.test(src));

// v6.0.4: municipios/ciudades en el buscador y ruta en el mapa de la plataforma.
ok('sugerencias en linea de OSM', /async function sugerenciasOSM\(/.test(src) && /nominatim\.openstreetmap\.org\/search\?format=jsonv2/.test(src));
ok('editor de paradas usa sugerencias OSM (debounce)', /_rpmOsmTimer/.test(src) && /sugerenciasOSM\(q\)/.test(src));
ok('carga rapida compara tambien municipios', /function cargaCatalogo\(/.test(src) && /municipiosRiesgo/.test(src));
ok('mini-mapa propio de OSM (sin depender del mapa de la plataforma)', /function rxMiniMapa\(/.test(src) && /function rxRutaMiniMapa\(/.test(src) && /tile\.openstreetmap\.org/.test(src) && /rondo-mm-tiles/.test(src));
ok('mini-mapa: encuadre, tiles y marcadores', /function rxMMFit\(/.test(src) && /function rxMMTiles\(/.test(src) && /function rxMMMarcasHTML\(/.test(src) && /function rxMMDibujar\(/.test(src));
ok('ruta en Google Maps y OSM (fallback)', /function rxRutaGoogleMaps\(/.test(src) && /google\.com\/maps\/dir\//.test(src) && /function rxRutaOSM\(/.test(src));
ok('botones de mapa por ruta', /rondo-ruta-mapa/.test(src) && /rondo-ruta-gmaps/.test(src));

ok('detector de modulos desfasados (stale)', /APP\.update\.stale = \{/.test(src) && /estado === 'stale'/.test(src) && /data-estado=\\?"stale\\?"/.test(src));

ok('autofill del navegador desactivado en la UI', /function rxMarcarInputAutofill\(/.test(src) && /setAttribute\('autocomplete'/.test(src) && /data-lpignore/.test(src) && /new-password/.test(src) && /rxBarridoAutofill/.test(src));

// v6.0.6: autodeteccion de tipo de parada y reintentos de trazado.
ok('municipio: clasificacion OSM', /function esMunicipioOSM\(/.test(src) && /soloMunicipio/.test(src) && /tipoOSM/.test(src));
ok('resolucion municipio -> geocerca -> lugar', /_rxCacheResolucion/.test(src) && /resolucionCache/.test(src) && /1\) Municipio\/ciudad/.test(src) && /2\) Geocerca por nombre/.test(src));
ok('trazado: 2 intentos automaticos + manual', /rutaIntentos/.test(src) && /intentos >= 2/.test(src) && /function trazarRutasAhora\(/.test(src));
ok('rutas pendientes visibles y boton', /rondo-rutas-trazar/.test(src) && /rondo-ruta-trazar/.test(src) && /SIN TRAZAR/.test(src));

// v6.0.7: pais/cercania en OSM y tarjeta de rutas rediseñada.
ok('busqueda OSM restringida por pais', /function rxGeoParams\(/.test(src) && /countrycodes=/.test(src) && /geoPais:\s*'mx'/.test(src));
ok('sesgo por cercania a la unidad', /geoBiasKm/.test(src) && /viewbox=/.test(src) && /APP\.geoRef/.test(src));
ok('tarjeta de rutas rediseñada', /class="rondo-ruta-card/.test(src) && /rr-head/.test(src) && /rr-chip/.test(src) && /rr-progress/.test(src) && /function rxFmtDist\(/.test(src));

ok('se elimino el overlay del mapa de la plataforma', !/function rxMapaDibujarRuta\(/.test(src) && !/function rxMapaCandidatos\(/.test(src) && !/function rxMapaVentanasToggle\(/.test(src) && !/rondo-rutas-ventanas/.test(src) && !/rxMapaDiagnostico/.test(src));

// v6.0.11: replay del dia.
ok('replay del dia con mini-mapa propio', /function rxReplayMapaCrear\(/.test(src) && /function rxReplayAnalizar\(/.test(src) && /function rxReplayTick\(/.test(src) && /rondo-replay-eco/.test(src) && /rondo-replay-centrar/.test(src));
ok('replay: paradas, resumen y exportacion', /function rxReplayParadasHTML\(/.test(src) && /function rxReplayResumenHTML\(/.test(src) && /rondo-replay-paradas/.test(src) && /function rxReplayExportarGeoJSON\(/.test(src) && /function rxReplayExportarParadasCSV\(/.test(src));
ok('mini-mapa por tarjeta de ruta (resaltado)', /function rxRutasMiniSync\(/.test(src) && /rondo-ru-mini-/.test(src) && /function rxRutaLineasMarcas\(/.test(src) && /glow: true/.test(src));

// v6.0.12: replay con buscador, rango por horas y perfil de velocidad.
ok('replay: buscador de unidades', /function rxReplayUnidades\(/.test(src) && /function rxReplayFiltrar\(/.test(src) && /id="rondo-replay-buscar"/.test(src) && /id="rondo-replay-sug"/.test(src));
ok('replay: rango por dia y horas', /id="rondo-replay-desde"/.test(src) && /id="rondo-replay-hasta"/.test(src) && /function rxReplayRango\(/.test(src) && /function rxReplayRangoRapido\(/.test(src) && /data-rango="noche"/.test(src));
ok('replay: perfil de velocidad', /function rxReplayChartHTML\(/.test(src) && /function rxReplayChartCursor\(/.test(src) && /id="rondo-replay-chart"/.test(src) && /rondo-replay-chart-cur/.test(src));

// v6.0.13: lugares OSM en las paradas y reporte PDF.
ok('paradas con lugar de OpenStreetMap', /function rxReplayLugarOSM\(/.test(src) && /function rxReplayReversa\(/.test(src) && /nominatim\.openstreetmap\.org\/reverse/.test(src) && /function rxReplayPoiCerca\(/.test(src) && /function rxReplayUbicarParadas\(/.test(src));
ok('mini-mapa: actualizar marcas sin reencuadrar', /inst\.setMarcas = /.test(src));
ok('reporte PDF completo y profesional', /function exportReportePDF\(/.test(src) && /function rxInformeHTML\(/.test(src) && /function rxImprimirHTML\(/.test(src) && /function rxInfEstilo\(/.test(src) && /size:A4/.test(src) && /rondo-print-frame/.test(src) && /id="rondo-informe-md"/.test(src));
ok('reporte PDF del recorrido junto a GeoJSON/CSV', /function rxReplayInformeHTML\(/.test(src) && /function exportReplayPDF\(/.test(src) && /id="rondo-replay-pdf"/.test(src) && /rondo-replay-acciones/.test(src));
ok('mini-mapa: version imprimible y capa fija (sin parpadeo)', /function rxMiniMapaHTML\(/.test(src) && /function rxMMTilesHTML\(/.test(src) && /rr-mini-abs/.test(src) && /rondo-lista-rutas\{position:relative\}/.test(src));
ok('reporte del recorrido incluye el mapa', /rondo-mm-print/.test(src) && /mapa-leyenda/.test(src) && /rxMiniMapaHTML\(\{/.test(src));

ok('alerta de cordura de ruta (destino/origen dudosos)', /Ruta inusualmente larga/.test(src) && /Origen lejano/.test(src));

// v6.0.9: editor multipunto movible/redimensionable, reordenar y teclado.
ok('editor multipunto movible y redimensionable', /function rpmBindWin\(/.test(src) && /function rpmClampWin\(/.test(src) && /class="rpm-resize"/.test(src) && /RPM_WIN_KEY/.test(src));
ok('editor multipunto: reordenar paradas arrastrando', /function rpmBindReorden\(/.test(src) && /drop-target/.test(src));
ok('editor multipunto: sugerencias con flechas y Enter', /function rpmSeleccionarSug\(/.test(src) && /function rpmResaltarSug\(/.test(src) && /ArrowDown/.test(src) && /_rpmSugList/.test(src));

// v6.0.9: el boton Ocultar oculta/muestra las ventanas abiertas.
ok('boton Ocultar muestra y oculta ventanas', /function alternarVentanas\(/.test(src) && /function ocultarVentanas\(/.test(src) && /function mostrarVentanas\(/.test(src) && /function rxVentanasSync\(/.test(src) && /pintarBotonVentanas/.test(src) && /'rondo-sb-panel'\)\.addEventListener\('click', alternarVentanas\)/.test(src));

// v6.0.9: la IA amplia contexto por la API (historial, propiedades, reporte, catalogo).
ok('IA: contexto ampliado por API', /function iaContextoAmpliado\(/.test(src) && /function iaDatosUnidad\(/.test(src) && /function iaEcosEnTexto\(/.test(src));
ok('IA: historial y propiedades de la unidad', /function iaFetchUnidadHistorial\(/.test(src) && /function iaFetchUnidadProps\(/.test(src) && /_rxResumenHistorial/.test(src));
ok('IA: reporte del dia opcional del servidor', /function iaFetchReporteDia\(/.test(src) && /function iaFetchReportTemplates\(/.test(src) && /report\/exec_report/.test(src) && /iaReporteServidor/.test(src));
ok('IA: catalogo de municipios y geocercas completas', /municipiosCatalogo/.test(src) && /municipiosRiesgoCatalogo/.test(src) && /iaContextoAPI/.test(src));

// v6.0.10: editor mas grande dimensionado por contenido; dialogos de IA
// acotados a la pantalla; botones +/- para redimensionar ventanas.
ok('editor multipunto mas grande y ajustado a la pantalla', /width:min\(1120px,96vw\)/.test(src) && /max-height:92vh/.test(src) && /rpmWin\.v2/.test(src));
ok('dialogo acotado a la pantalla con cuerpo desplazable', /#rondo-dialog\{[^}]*max-height:90vh/.test(src) && /\.dlg-body\{[^}]*overflow-y:auto/.test(src) && /el\.style\.width = 'min\('/.test(src));
ok('resultados de IA con ancho propio', /ancho: 760/.test(src) && /ancho: 780/.test(src));
ok('botones +/- para redimensionar ventanas (verticales, sin texto)', /id="rondo-sb-mas"/.test(src) && /id="rondo-sb-menos"/.test(src) && /rondo-tile-escala/.test(src) && /rondo-tile mini/.test(src) && !/id="rondo-sb-mas"[^\n]*tile-lbl/.test(src) && !/id="rondo-sb-menos"[^\n]*tile-lbl/.test(src) && /function rxAjustarVentanas\(/.test(src) && /RX_VENTANA_PASO/.test(src) && /mas: \[/.test(src) && /menos: \[/.test(src));

// Accesibilidad de las pestañas: roles ARIA, tabindex y navegacion con flechas.
ok('tabs: aplica role=tablist al contenedor', /setAttribute\('role', 'tablist'\)/.test(src));
ok('tabs: cada pestaña es role=tab con aria-controls',
    /setAttribute\('role', 'tab'\)/.test(src) && /setAttribute\('aria-controls', 'rondo-wrap-' \+ name\)/.test(src));
ok('tabs: el panel es role=tabpanel con aria-labelledby',
    /setAttribute\('role', 'tabpanel'\)/.test(src) && /aria-labelledby/.test(src));
ok('tabs: navegacion con flechas y Home/End',
    /ArrowRight/.test(src) && /ArrowLeft/.test(src) && /e\.key === 'Home'/.test(src) && /e\.key === 'End'/.test(src));
ok('tabs: el tabindex sigue a la pestaña activa en setTab',
    /t\.setAttribute\('tabindex', act \? '0' : '-1'\)/.test(src));

// v6.0.11: usabilidad de Ajustes y memoria de la pestaña activa.
ok('Ajustes: buscador de ajustes presente', /id="rondo-cfg-buscar"/.test(src) && /id="rondo-cfg-buscar-count"/.test(src));
ok('Ajustes: el buscador filtra filas y cuenta resultados',
    /function cfgBuscarAplicar|const cfgBuscarAplicar/.test(src) && /classList\.toggle\('oculto', !hay\)/.test(src) &&
    /' ajuste\(s\)'/.test(src) && /'Sin resultados'/.test(src));
ok('Ajustes: el buscador muestra el titulo de la seccion con coincidencias',
    /prev\.tagName !== 'H4'/.test(src) && /grid\.classList\.toggle\('oculto', !hay\)/.test(src));
ok('Ajustes: Escape limpia la busqueda',
    /e\.key === 'Escape'\) \{ cfgBuscar\.value = ''; cfgBuscarAplicar\(\); \}/.test(src));
ok('Ajustes: boton Restaurar valores por defecto',
    /id="rondo-cfg-reset"/.test(src) && /APP\.config = deepMerge\(\{\}, DEFAULTS\)/.test(src) &&
    /No se borran tus datos/.test(src));
ok('Ajustes: estilos del buscador y filas ocultas',
    /\.rondo-cfg-buscar\{/.test(src) && /label\.oculto,#rondo-config h4\.oculto,#rondo-config \.row-grid\.oculto\{display:none\}/.test(src));
ok('panel: recuerda la ultima pestaña',
    /tab: 'rondo\.api\.s\.tab'/.test(src) && /writeSession\(SS\.tab, name\)/.test(src) &&
    /readSession\(SS\.tab, 'dash'\)/.test(src));
ok('Ajustes: recuerda la ultima seccion abierta',
    /cfgTab: 'rondo\.api\.s\.cfgTab'/.test(src) && /writeSession\(SS\.cfgTab, sel\)/.test(src) &&
    /rxCfgTab\(readSession\(SS\.cfgTab, 'general'\)\)/.test(src));

// v6.0.13: UI de ventanas y pestanas ampliada.
ok('modal: buscador de la lista de unidades',
    /id="rondo-modal-buscar"/.test(src) && /\.rondo-modal-buscar\{/.test(src) &&
    /addEventListener\('input', \(\) => pintarModalLista\(\)\)/.test(src));
ok('modal: filtra por eco/placa/destino y cuenta resultados',
    /const ecos = q \? todos\.filter/.test(src) && /ecos\.length \+ ' de ' \+ todos\.length/.test(src));
ok('modal: el arrastre no reordena la lista con el filtro activo',
    /ecos\.length && ecos\.length === APP\.orden\.length/.test(src));
ok('modal: estados vacios con icono', /class="lista-empty"><span class="rondo-usym"/.test(src));
ok('ayuda: describe la pestana Replay', /<li><b>Replay<\/b>/.test(src));
ok('ayuda: describe el dashboard ampliado',
    /<li><b>Dashboard<\/b>: resumen general de la flota/.test(src) && /9 KPIs/.test(src));
ok('caravana: resumen de unidades cerca y estado vacio con icono',
    /id="rondo-caravana-resumen"/.test(src) && /resEl\.textContent = miembros\.length/.test(src) &&
    /class="rondo-cv-empty"><span class="rondo-usym"/.test(src));
ok('rutas: estado vacio con accion a Unidades',
    /Sin rutas planificadas/.test(src) && /data-acc="tab-unidades"/.test(src));

// v6.0.14: integracion con la plataforma (skin/acento/idioma) y atajos al dia.
ok('Ajustes: opcion de tema de la plataforma',
    /'c-tema-plat'/.test(src) && /id="rondo-plat-info"/.test(src) &&
    /Usar el color de acento de la plataforma/.test(src));
ok('Ajustes: guarda temaPlataforma',
    /cf\.temaPlataforma = !!\(cTemaPlat2 && cTemaPlat2\.checked\)/.test(src));
ok('Ajustes: muestra la plataforma detectada', /Plataforma detectada: /.test(src));
ok('Ajustes: opciones de estilo de pagina e idioma de la plataforma',
    /'c-estilo-pag'/.test(src) && /'c-idioma-plat'/.test(src) &&
    /Aplicar el estilo de Rondo a la pagina/.test(src) && /Usar el idioma de la plataforma para la voz/.test(src));
ok('Ajustes: guarda estiloPagina/idiomaPlataforma y ajusta la voz',
    /cf\.estiloPagina = !!\(cEstiloPag2 && cEstiloPag2\.checked\)/.test(src) &&
    /cf\.idiomaPlataforma = !!\(cIdiomaPlat2/.test(src) && /if \(vl\) cf\.voiceLang = vl;/.test(src));
ok('Ajustes: el atajo Alt+1..8 esta al dia', /Atajos: <b>Alt\+1\.\.8<\/b>/.test(src));
ok('cabecera: el titulo es el logo RONDO (Ndot)',
    /class="rondo-nlogo"/.test(src) && /rondoLogoSVG\('currentColor'\)/.test(src));
ok('diagnostico: incluye la identidad de la plataforma',
    /plataforma: \{/.test(src) && /Plataforma: ' \+ \(plat\.nombre/.test(src));
// Rendimiento: el repintado de 1 s ya no reconstruye la pestaña si los datos
// no cambiaron (antes era el mayor generador de basura del script).
ok('rendimiento: el refresco marca APP.rev', /APP\.rev = \(APP\.rev \|\| 0\) \+ 1/.test(src));
ok('rendimiento: el intervalo de 1 s repinta por cambio de datos',
    /RX_PAINT_EDAD_MS/.test(src) && /APP\._paintRev === rev/.test(src) && /document\.hidden/.test(src));
ok('rendimiento: no se pinta la pestaña si el panel esta oculto',
    /!panelEl \|\| APP\.panelHidden \|\| document\.hidden/.test(src));

// Apertura de ventanas: la automatizacion prueba TODOS los buscadores
// visibles y cae a filas genericas, para sobrevivir a un cambio de la
// plataforma (otro campo "Buscar", ids de fila renombrados, shadow DOM).
ok('ventanas: prueba varios buscadores hasta que uno filtra la lista',
    /function rxCandidatosBuscador/.test(src) && /for \(let c = 0; c < campos\.length; c\+\+\)/.test(src) &&
    /const espera = c < 2 \? 2000 : 1200/.test(src));
ok('ventanas: descarta la UI propia tambien por prefijo rondo-',
    /\[id\^="rondo-"\]/.test(src));
ok('ventanas: fila con respaldo generico y shadow roots',
    /function rxFilasDeLista/.test(src) && /querySelectorAll\('tr,\[role="row"\],\.wui2-list_row,\.wui-list_item'\)/.test(src) &&
    /rxEnSombras\(document, 'tr,\[role="row"\],\.wui2-list_row'/.test(src));
ok('ventanas: doble clic simula PointerEvent y dblclick',
    /function rxPointer/.test(src) && /rxPointer\('pointerdown', x, y, \{ buttons: 1 \}\)/.test(src) &&
    /rxMouse\('dblclick', x, y, \{ buttons: 0, detail: 2 \}\)/.test(src));
ok('ventanas: el doble clic cae sobre el eco de la fila',
    /function rxPuntoEco/.test(src) && /function rxNodosTexto/.test(src) &&
    /elementFromPoint\(punto\.x, punto\.y\)/.test(src) &&
    /doubleClick\(objetivo\.el, objetivo\.x, objetivo\.y\)/.test(src));
ok('ventanas: un doble clic sobre la tarjeta no lanza dos aperturas',
    /const _rxAbriendo = new Set\(\)/.test(src) && /if \(_rxAbriendo\.has\(clave\)\) return Promise\.resolve\(true\)/.test(src));
ok('ventanas: avisa cuando no encuentra el buscador o la ventana',
    /function rxAvisoNoAbrio/.test(src) && /No encontre el buscador/.test(src) && /No se abrio la ventana/.test(src));

// Verificacion: una ventana solo se cierra si se sabe que es ajena. El eco,
// la placa y el texto completo cuentan; sin identificacion fiable no se toca.
const codeSel =
    'function escRegex(s){return String(s||"");}\n' +
    'function normEco(s){return String(s||"").replace(/^0+/,"")||String(s||"");}\n' +
    bloque('function rxClaveSel', 'function windowFromEcoGeneric') + '\n' +
    bloque('function rxVentanaSeleccionada', 'async function verifyWindows') + '\nreturn {rxVentanaSeleccionada};';
const modSel = new Function(codeSel)();
const sel4381 = new Set(['4381']);
const v4381 = { eco: '4381', placa: 'ABC123', texto: 'ABC123. 04381 - PLACA' };
ok('verificacion: conserva la ventana por eco',
    modSel.rxVentanaSeleccionada(v4381, sel4381) === true);
ok('verificacion: conserva la ventana por placa',
    modSel.rxVentanaSeleccionada({ eco: '4381', placa: 'ABC123', texto: 'ABC123. 04381 - PLACA' },
        new Set(['ABC123'])) === true);
ok('verificacion: cierra una ventana de otra unidad',
    modSel.rxVentanaSeleccionada({ eco: '9999', placa: 'ZZZ999', texto: 'ZZZ999. 09999 - OTRA' }, sel4381) === false);
ok('verificacion: sin identificacion fiable no cierra',
    modSel.rxVentanaSeleccionada({ eco: '', placa: '', texto: 'ventana rara' }, sel4381) === true);
ok('verificacion: reconoce el eco dentro del titulo completo',
    modSel.rxVentanaSeleccionada({ eco: '', placa: '', texto: 'ABC. 04381 - PLACA' }, sel4381) === true);
ok('ventanas: el contenedor prefiere la ventana con cierre y un solo titulo',
    /titulos <= 1 && cierre/.test(src) && /conCierre \|\| primero/.test(src));
ok('ventanas: la rejilla espera a que la ventana tenga tamano',
    /intento < 8/.test(src) && /visibles\+\+/.test(src));

console.log(fallos ? ('\n' + fallos + ' fallo(s)') : '\nTodos los tests pasaron');
process.exit(fallos ? 1 : 0);
