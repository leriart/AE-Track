/*
 * Pruebas de las alertas por correo (fragmento 62).
 *
 * Se extrae el bloque delimitado por BEGIN/END y se evalua con stubs de APP y
 * httpRequest. Cubre parseo de destinatarios, filtros por regla y severidad,
 * asunto/cuerpo, payloads de Brevo y FormSubmit, envio, cola y tope por hora.
 */
'use strict';

const { ARCHIVO, src } = require('./_source.js');
const ini = src.indexOf('/* === BEGIN: correo === */');
const fin = src.indexOf('/* === END: correo === */');
if (ini < 0 || fin < 0) {
    console.error('No se encontro el bloque "correo" en ' + ARCHIVO);
    process.exit(1);
}

const H = {
    APP: { config: { correo: {} }, correo: null },
    peticiones: [],
    respuestas: []
};
const stubs = [
    'const APP = H.APP;',
    'function httpRequest(o){ H.peticiones.push(o); const r = H.respuestas.shift(); return Promise.resolve(r || { ok: true, status: 201, texto: "" }); }'
].join('\n');
const code = stubs + '\n' + src.slice(ini, fin) +
    '\nreturn {CORREO_SEV,CORREO_SEV_TXT,correoSevRank,correoDestinatarios,correoReglaOk,' +
    'correoDebe,correoFecha,correoAsunto,correoMapa,correoTexto,correoHtml,correoConfig,' +
    'correoPayloadBrevo,correoPayloadFormSubmit,correoEstado,correoEnvia,correoProcesa,' +
    'correoAlerta,correoPrueba};';
const mod = new Function('H', code)(H);

let fallos = 0;
function ok(nombre, cond, extra) {
    if (cond) console.log('ok    - ' + nombre);
    else { fallos++; console.log('FALLO - ' + nombre + (extra ? ' (' + extra + ')' : '')); }
}
function base(extra) {
    return Object.assign({
        on: true, proveedor: 'brevo', apiKey: 'xkeysib-abc', remitente: 'alertas@empresa.com',
        nombreRemitente: 'Rondo', destinatarios: 'operaciones@empresa.com, jefe@empresa.com',
        reglas: 'combustible', sevMin: 'alto', maxHora: 20, asuntoPrefijo: '[Rondo]'
    }, extra || {});
}
const ALERTA = {
    regla: 'combustible', sev: 'critico', titulo: 'Robo de combustible · 3277', eco: '3277',
    detalle: '115.2 L en 14 min; 824 -> 709 L; tanques: 57 L + 58 L; motor encendido; confianza 6/7',
    ts: 1795795326000, lat: 20.7499, lon: -102.9119, zona: 'PLANTA VALLE'
};

// ── Destinatarios ───────────────────────────────────────────────────────────
ok('destinatarios: separa por coma y espacio', mod.correoDestinatarios('a@b.com, c@d.mx; e@f.org').length === 3);
ok('destinatarios: deduplica sin distinguir mayusculas',
    mod.correoDestinatarios('A@B.com a@b.com').length === 1);
ok('destinatarios: descarta lo que no es correo',
    mod.correoDestinatarios('no-es-correo, a@b.com, x@y, @z.com, ok@dominio.mx').length === 2,
    JSON.stringify(mod.correoDestinatarios('no-es-correo, a@b.com, x@y, @z.com, ok@dominio.mx')));
ok('destinatarios: vacio devuelve lista vacia', mod.correoDestinatarios('  ').length === 0);
const muchos = [];
for (let i = 0; i < 20; i++) muchos.push('u' + i + '@empresa.com');
ok('destinatarios: tope de 10', mod.correoDestinatarios(muchos.join(',')).length === 10);

// ── Filtros ─────────────────────────────────────────────────────────────────
ok('debe: correo apagado no envia', mod.correoDebe(ALERTA, base({ on: false })) === false);
ok('debe: combustible con modo combustible', mod.correoDebe(ALERTA, base()) === true);
ok('debe: regla ajena no entra en modo combustible',
    mod.correoDebe({ regla: 'riesgo', sev: 'critico' }, base()) === false);
ok('debe: modo combustible+riesgo acepta riesgo',
    mod.correoDebe({ regla: 'riesgoPredict', sev: 'critico' }, base({ reglas: 'combustible+riesgo' })) === true);
ok('debe: modo todas acepta cualquier regla',
    mod.correoDebe({ regla: 'desconexion', sev: 'alto' }, base({ reglas: 'todas' })) === true);
ok('debe: severidad por debajo no envia',
    mod.correoDebe({ regla: 'combustible', sev: 'medio' }, base({ sevMin: 'alto' })) === false);
ok('debe: severidad critica con minimo alto', mod.correoDebe(ALERTA, base({ sevMin: 'alto' })) === true);
ok('debe: sin destinatarios validos no envia', mod.correoDebe(ALERTA, base({ destinatarios: 'mal' })) === false);

// ── Asunto y cuerpo ─────────────────────────────────────────────────────────
ok('asunto: prefijo y titulo', mod.correoAsunto(ALERTA, base()) === '[Rondo] Robo de combustible · 3277');
ok('asunto: agrega la unidad si el titulo no la trae',
    mod.correoAsunto({ titulo: 'Alerta', eco: '3277' }, base()).indexOf('· 3277') >= 0);
const txt = mod.correoTexto(ALERTA, base());
ok('texto: incluye detalle y unidad', txt.indexOf('3277') >= 0 && txt.indexOf('115.2') >= 0);
ok('texto: incluye coordenadas y mapa', txt.indexOf('20.74990') >= 0 && txt.indexOf('openstreetmap.org') >= 0);
const html = mod.correoHtml(ALERTA, base());
ok('html: escapa el detalle', html.indexOf('115.2 L') >= 0 && html.indexOf('<div') >= 0);
ok('html: enlaces de mapa', html.indexOf('google.com/maps') >= 0 && html.indexOf('openstreetmap.org') >= 0);
ok('mapa: null sin coordenadas', mod.correoMapa({}) === null);

// ── Payloads ────────────────────────────────────────────────────────────────
const pb = mod.correoPayloadBrevo(base(), ALERTA);
ok('brevo: url', pb.url === 'https://api.brevo.com/v3/smtp/email');
ok('brevo: api-key en cabecera', pb.headers['api-key'] === 'xkeysib-abc');
ok('brevo: un destinatario por entrada', pb.body.to.length === 2 && pb.body.to[0].email === 'operaciones@empresa.com');
ok('brevo: remitente y asunto', pb.body.sender.email === 'alertas@empresa.com' && pb.body.subject.indexOf('[Rondo]') === 0);
ok('brevo: cuerpo html y texto', pb.body.htmlContent.indexOf('3277') >= 0 && pb.body.textContent.indexOf('3277') >= 0);
const pf = mod.correoPayloadFormSubmit(base({ remitente: '' }), ALERTA, 'jefe@empresa.com');
ok('formsubmit: url con el correo', pf.url === 'https://formsubmit.co/ajax/jefe%40empresa.com');
ok('formsubmit: asunto y mensaje', pf.body._subject.indexOf('[Rondo]') === 0 && pf.body.message.indexOf('3277') >= 0);
ok('formsubmit: usa el destinatario como reply-to si no hay remitente', pf.body.email === 'jefe@empresa.com');

// ── Envio ───────────────────────────────────────────────────────────────────
(async () => {
    H.peticiones = []; H.respuestas = [];
    const r1 = await mod.correoEnvia(ALERTA, base());
    ok('envio brevo: ok con 201', r1.ok === true && H.peticiones.length === 1);
    ok('envio brevo: manda JSON', typeof H.peticiones[0].body === 'string' && H.peticiones[0].body.indexOf('"to"') >= 0);

    H.peticiones = []; H.respuestas = [];
    const r2 = await mod.correoEnvia(ALERTA, base({ apiKey: '' }));
    ok('envio brevo: sin key no llama a la API', r2.ok === false && H.peticiones.length === 0 && /API key/.test(r2.error));

    H.peticiones = []; H.respuestas = [{ ok: true, status: 200, texto: '' }, { ok: false, status: 500, texto: 'fallo del proveedor' }];
    const r3 = await mod.correoEnvia(ALERTA, base({ proveedor: 'formsubmit', remitente: '' }));
    ok('envio formsubmit: una peticion por destinatario', H.peticiones.length === 2);
    ok('envio formsubmit: informa el fallo', r3.ok === false && /fallo del proveedor/.test(r3.error));

    // Cola: una alerta se encola y se envia; el tope por hora la frena.
    H.APP.config.correo = base();
    H.APP.correo = null;
    H.peticiones = []; H.respuestas = [];
    const encolada = mod.correoAlerta(ALERTA);
    await new Promise((r) => setTimeout(r, 5));
    const st = mod.correoEstado();
    ok('cola: encola y envia', encolada === true && H.peticiones.length === 1 && st.ultimoOk > 0);
    ok('cola: no queda atascada', st.busy === false && st.cola.length === 0);

    H.APP.correo = null;
    const st2 = mod.correoEstado();
    st2.enviados = [Date.now(), Date.now()];
    H.APP.config.correo = base({ maxHora: 2 });
    const bloqueada = mod.correoAlerta(ALERTA);
    ok('tope: bloquea al llegar al maximo por hora', bloqueada === false && /tope/.test(st2.ultimoError));

    // Prueba: envia aunque el correo este apagado y no cuenta para el tope.
    H.peticiones = []; H.respuestas = [];
    const rp = await mod.correoPrueba(base({ on: false }));
    ok('prueba: envia con on=false', rp.ok === true && H.peticiones.length === 1);

    console.log(fallos ? ('\n' + fallos + ' fallo(s)') : '\nTodos los tests pasaron');
    process.exit(fallos ? 1 : 0);
})();
