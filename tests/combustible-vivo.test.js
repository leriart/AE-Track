/*
 * Pruebas de la vigilancia de combustible EN VIVO (fragmento 61).
 *
 * Se extraen los bloques puros de 56 (calibracion + deteccion) y el de 61, y se
 * evaluan con stubs de APP, sessionStorage, API de Wialon y pushAlert. Asi se
 * prueba el circuito completo: mensajes crudos -> litros -> escalon -> aviso,
 * sin red ni DOM.
 */
'use strict';

const { ARCHIVO, src } = require('./_source.js');

const i1 = src.indexOf('/* === BEGIN: combustible === */');
const f1 = src.indexOf('/* === END: combustible === */');
const i2 = src.indexOf('/* === BEGIN: combustible-vivo === */');
const f2 = src.indexOf('/* === END: combustible-vivo === */');
if (i1 < 0 || f1 < 0 || i2 < 0 || f2 < 0) {
    console.error('No se encontraron los bloques de combustible en ' + ARCHIVO);
    process.exit(1);
}

const H = {
    APP: {
        config: { combustible: {} },
        unidades: [],
        unlocked: false
    },
    sesion: {},
    consultas: 0,
    alertas: [],
    vigiladas: [],
    user: { id: 1 },
    hidden: false
};

const stubs = [
    'const APP = H.APP;',
    'const SS = { combVivo: "rondo.api.s.combvivo" };',
    'const DEFAULTS = { combustible: {} };',
    'function readSessionObject(k, def){ return (H.sesion[k] && typeof H.sesion[k] === "object") ? H.sesion[k] : def; }',
    'function writeSession(k, v){ H.sesion[k] = v; }',
    'function remoteCall(svc, p){ H.consultas++; return Promise.resolve({ messages: H.mensajes.filter(function (m) { return m.t >= p.timeFrom && m.t <= p.timeTo; }) }); }',
    'function parseUnitName(u){ return { clave: u.nm, eco: u.nm, placa: "" }; }',
    'function shouldWatch(u){ return H.vigiladas.indexOf(u.nm) >= 0; }',
    'function currentUser(){ return H.user; }',
    'function pushAlert(a){ H.alertas.push(a); }',
    'function rxFuelZona(){ return ""; }',
    'function rxGeoInfYield(){ return Promise.resolve(); }',
    'function paintCounters(){}',
    'const document = { hidden: false };',
    'function norm(s){ return String(s == null ? "" : s).toUpperCase().trim(); }',
    'function haversine(){ return null; }'
].join('\n');

const code = stubs + '\n' + src.slice(i1, f1) + '\n' + src.slice(i2, f2) +
    '\nreturn {combSensoresComb,combCalibra,combNivelMsg,combDetectaVivo,combVivoOpts,' +
    'combVivoCfg,combVivoActivo,combVivoEstado,combVivoObjetivos,combVivoUnidad,' +
    'combVivoAvisa,combVivoResumen,combVivoGuarda,combVivoCarga};';
const mod = new Function('H', code)(H);

let fallos = 0;
function ok(nombre, cond, extra) {
    if (cond) console.log('ok    - ' + nombre);
    else { fallos++; console.log('FALLO - ' + nombre + (extra ? ' (' + extra + ')' : '')); }
}

// Tabla lineal: crudo 0..4095 -> 0..409.5 L (0.1 L por cuenta).
const SENS = {
    '1': { id: 6, n: 'SENSOR COMBUSTIBLE IZQ', t: 'fuel level', p: 'io_270', m: 'l',
        tbl: [{ x: 0, a: 0.1, b: 0 }, { x: 4095, a: 0.1, b: 0 }] },
    '2': { id: 3, n: 'SENSOR DE IGNICION', t: 'engine operation', p: 'io_1', m: 'On/Off' }
};
const NOW = Math.floor(Date.now() / 1000);
const T0 = NOW - 139 * 60;
function nivelMin(i) { return (i < 60) ? 400 : ((i < 64) ? 400 - (i - 59) * 15 : 340); }
H.mensajes = [];
for (let i = 0; i < 140; i++) {
    const litros = nivelMin(i);
    H.mensajes.push({
        t: T0 + i * 60, pos: { y: 20.5, x: -102.5, s: 0 },
        p: { io_270: Math.round(litros / 0.1), io_1: 0 }
    });
}
const unidad = { id: 501, nm: 'CDCT.4243', sens: SENS, lmsg: { t: NOW - 60 } };

function reset() {
    H.APP.combVivo = null;
    H.APP.unidades = [];
    H.APP.config.combustible = Object.assign({}, {
        on: true, vivo: true, alcance: 'vigiladas', seg: 60, lote: 8,
        litrosVivo: 25, ruidoK: 6, antMin: 30, postMin: 15, estabL: 3, velMax: 3,
        recuperaMinVivo: 120, repostajeL: 15, capacidadVivo: 900, puntajeMin: 4,
        cooldownVivoMin: 180, recenciaMin: 180, arranqueMin: 240
    });
    H.sesion = {};
    H.consultas = 0;
    H.alertas = [];
    H.vigiladas = ['CDCT.4243'];
}

// ── Configuracion y alcance ──────────────────────────────────────────────────
reset();
ok('activo: requiere on + vivo', mod.combVivoActivo() === true);
H.APP.config.combustible.on = false;
ok('apagado: sin on no vigila', mod.combVivoActivo() === false);
H.APP.config.combustible.on = true;

H.APP.unidades = [
    unidad,
    { id: 502, nm: 'OTRA', sens: SENS, lmsg: { t: NOW - 60 } },
    { id: 503, nm: 'SIN SENSOR', sens: {}, lmsg: { t: NOW - 60 } },
    { id: 504, nm: 'APAGADA', sens: SENS, lmsg: { t: NOW - 20 * 3600 } }
];
const objVig = mod.combVivoObjetivos(H.APP.unidades);
ok('alcance vigiladas: solo la seleccionada', objVig.length === 1 && objVig[0].nm === 'CDCT.4243', JSON.stringify(objVig.map((u) => u.nm)));
H.APP.config.combustible.alcance = 'flota';
const objFlota = mod.combVivoObjetivos(H.APP.unidades);
ok('alcance flota: todas con sensor y reportando', objFlota.length === 2, JSON.stringify(objFlota.map((u) => u.nm)));
ok('alcance flota: excluye sin sensor y apagadas', objFlota.every((u) => u.nm !== 'SIN SENSOR' && u.nm !== 'APAGADA'));
H.APP.config.combustible.alcance = 'vigiladas';

// ── Circuito completo: mensajes -> litros -> escalon -> aviso ────────────────
reset();
(async () => {
    const cfg = mod.combVivoCfg();
    const items = await mod.combVivoUnidad(unidad, cfg, NOW);
    ok('vivo: una consulta a la API', H.consultas === 1, String(H.consultas));
    ok('vivo: detecta el robo de 60 L', items.length === 1 && Math.abs(items[0].ev.delta - 60) < 1,
        JSON.stringify(items.map((i) => i.ev && i.ev.delta)));
    ok('vivo: el evento es firme', items.length === 1 && items[0].ev.firme);
    if (items.length) mod.combVivoAvisa(items[0], cfg);
    ok('vivo: emite una alerta critica', H.alertas.length === 1 && H.alertas[0].sev === 'critico');
    ok('vivo: titulo con la unidad', H.alertas.length === 1 && /Robo de combustible/.test(H.alertas[0].titulo) && /CDCT.4243/.test(H.alertas[0].titulo));
    ok('vivo: detalle con litros', H.alertas.length === 1 && /60/.test(H.alertas[0].detalle));

    // Segunda pasada: el mismo evento no se repite.
    const again = await mod.combVivoUnidad(unidad, cfg, NOW + 30);
    ok('dedupe: no repite el mismo aviso', again.length === 0, JSON.stringify(again.map((i) => i.ev.t)));
    const st = mod.combVivoEstado();
    ok('estado: recuerda el evento visto', Object.keys(st.visto).length === 1);
    ok('estado: guarda la ultima marca leida', st.ultimo['CDCT.4243'] === NOW);

    // Una recarga de la pestana conserva el dedupe (sessionStorage).
    mod.combVivoGuarda();
    mod.combVivoGuarda();
    H.APP.combVivo = null;
    mod.combVivoEstado();
    H.APP.combVivo.buf = {};
    const again2 = await mod.combVivoUnidad(unidad, cfg, NOW + 60);
    ok('dedupe: sobrevive a una recarga', again2.length === 0);

    // Resumen para el panel.
    H.APP.unidades = [unidad];
    const rz = mod.combVivoResumen();
    ok('resumen: activo, alcance y unidad', rz.activo && rz.alcance === 'vigiladas' && rz.unidades === 1, JSON.stringify(rz.activo));
    ok('resumen: ultimo aviso', rz.ultimo && /CDCT/.test(rz.ultimo.eco));

    // Un evento viejo no se avisa al arrancar (evita alarmas de historial).
    reset();
    H.mensajes = H.mensajes.map((m) => Object.assign({}, m, { t: m.t - 10 * 3600 }));
    const viejos = await mod.combVivoUnidad(unidad, mod.combVivoCfg(), NOW);
    ok('recencia: no avisa eventos de hace 10 h', viejos.length === 0, JSON.stringify(viejos.map((i) => i.ev.t)));

    // Sensor que pierde senal: el nivel cae a 0 y NO se avisa.
    reset();
    H.mensajes = [];
    for (let i = 0; i < 140; i++) {
        const l = (i < 60) ? 400 : (i < 64 ? 400 - (i - 59) * 100 : 0);
        H.mensajes.push({ t: T0 + i * 60, pos: { y: 20.5, x: -102.5, s: 0 }, p: { io_270: Math.round(l / 0.1), io_1: 0 } });
    }
    const cero = await mod.combVivoUnidad(unidad, mod.combVivoCfg(), NOW);
    ok('sensor perdido: no genera aviso', cero.length === 0, JSON.stringify(cero.map((i) => i.ev.veredicto)));

    // Rebote: el nivel vuelve; tampoco se avisa.
    reset();
    H.mensajes = [];
    for (let i = 0; i < 140; i++) {
        const l = (i < 60) ? 400 : (i < 64 ? 400 - (i - 59) * 15 : (i < 80 ? 340 : 400));
        H.mensajes.push({ t: T0 + i * 60, pos: { y: 20.5, x: -102.5, s: 0 }, p: { io_270: Math.round(l / 0.1), io_1: 0 } });
    }
    const reb = await mod.combVivoUnidad(unidad, mod.combVivoCfg(), NOW);
    ok('rebote: no genera aviso', reb.length === 0, JSON.stringify(reb.map((i) => i.ev.veredicto)));

    console.log(fallos ? ('\n' + fallos + ' fallo(s)') : '\nTodos los tests pasaron');
    process.exit(fallos ? 1 : 0);
})();
