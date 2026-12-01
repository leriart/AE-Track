/* ====================== COMBUSTIBLE EN VIVO (V8.15) ======================
 * Alerta de robo/perdida de combustible EN VIVO, sobre la sesion que ya existe.
 *
 * Como funciona (y por que asi):
 *   - Cada unidad con sensor de nivel se consulta por su historial reciente
 *     (messages/load_interval) y se guarda una ventana corta en memoria.
 *   - La deteccion NO mira pares de muestras: busca un ESCALON de nivel con
 *     meseta estable antes y despues, la unidad parada y sin repostaje cercano
 *     (combPasos de 56). Asi el ruido del sensor (oscila ±15 L) y el consumo
 *     (baja despacio y en marcha) no disparan nada.
 *   - Se espera `postMin` (15 min por defecto) para confirmar que el nivel NO
 *     vuelve. Un pico del sensor se recupera en segundos; una descarga real se
 *     queda abajo. Esa espera es la que evita los falsos positivos.
 *   - El aviso es `firme`: sin salvedades (sensor perdido, tanque unico,
 *     repostaje, rebote, movimiento). Si hay duda, no se avisa: queda como
 *     candidato para el informe.
 *   - Alcance `vigiladas` (la lista seleccionada) o `flota` (todas las que
 *     tengan sensor). En flota se rota un lote por ciclo para no saturar la API.
 */
/* === BEGIN: combustible-vivo === */
const COMB_VIVO_MAX_MUESTRAS = 900;   // ~15 h con muestreo de 1 min
const COMB_VIVO_MAX_VISTO = 600;      // eventos recordados (dedupe entre recargas)

function combVivoCfg() {
    const c = (APP.config && APP.config.combustible) || {};
    return combVivoOpts({
        litrosMin: c.litrosVivo,
        ruidoK: c.ruidoK,
        antMin: c.antMin,
        postMin: c.postMin,
        estabL: c.estabL,
        velMax: c.velMax,
        recuperaMin: c.recuperaMinVivo,
        repostajeL: c.repostajeL,
        capacidadL: c.capacidadVivo,
        puntajeMin: c.puntajeMin
    });
}
function combVivoActivo() {
    const c = APP.config && APP.config.combustible;
    return !!(c && c.on && c.vivo !== false);
}
function combVivoEstado() {
    if (!APP.combVivo || typeof APP.combVivo !== 'object') {
        APP.combVivo = { buf: {}, visto: {}, ultimo: {}, ultimoAviso: {}, lote: 0, busy: false, timer: null, eventos: [] };
        combVivoCarga();
    }
    const s = APP.combVivo;
    if (!s.buf) s.buf = {};
    if (!s.visto) s.visto = {};
    if (!s.ultimo) s.ultimo = {};
    if (!s.ultimoAviso) s.ultimoAviso = {};
    if (!s.eventos) s.eventos = [];
    return s;
}
// Restaura el estado minimo (dedupe y ultima marca) de la pestana. Las muestras
// NO se persisten: son grandes y se vuelven a bajar al arrancar.
function combVivoCarga() {
    try {
        const raw = readSessionObject(SS.combVivo, {});
        const st = APP.combVivo;
        if (!st) return;
        if (raw.visto && typeof raw.visto === 'object') st.visto = raw.visto;
        if (raw.ultimo && typeof raw.ultimo === 'object') st.ultimo = raw.ultimo;
        if (Array.isArray(raw.eventos)) st.eventos = raw.eventos.slice(0, 30);
    } catch (_) { /* noop */ }
}
function combVivoGuarda() {
    const st = APP.combVivo;
    if (!st) return;
    try {
        const visto = {};
        const claves = Object.keys(st.visto || {}).sort((a, b) => st.visto[b] - st.visto[a]).slice(0, COMB_VIVO_MAX_VISTO);
        claves.forEach((k) => { visto[k] = st.visto[k]; });
        const ultimo = {};
        Object.keys(st.ultimo || {}).forEach((k) => { ultimo[k] = st.ultimo[k]; });
        writeSession(SS.combVivo, { visto: visto, ultimo: ultimo, eventos: (st.eventos || []).slice(0, 30) });
    } catch (_) { /* noop */ }
}
// Unidades candidatas: con sensor de combustible, reportando y, segun el
// alcance, solo las vigiladas o toda la flota.
function combVivoObjetivos(unidades) {
    const c = APP.config && APP.config.combustible || {};
    const alcance = (c.alcance === 'flota') ? 'flota' : 'vigiladas';
    const ahora = Math.floor(Date.now() / 1000);
    const out = [];
    for (const u of (unidades || [])) {
        if (!u || u.id == null) continue;
        let sens = u.sens;
        if (typeof sens === 'string') { try { sens = JSON.parse(sens); } catch (_) { sens = null; } }
        const sensores = combSensoresComb(sens);
        if (!Object.keys(sensores).length) continue;
        const lmsg = u.lmsg || {};
        if (lmsg.t && ahora - lmsg.t > 6 * 3600) continue;   // apagada / sin reportar
        if (alcance === 'vigiladas' && typeof shouldWatch === 'function' && !shouldWatch(u)) continue;
        out.push(u);
    }
    return out;
}
// Una unidad: baja lo nuevo, lo agrega al buffer y evalua. Devuelve los eventos
// confirmados que merecen aviso.
async function combVivoUnidad(u, cfg, ahora) {
    const st = combVivoEstado();
    const info = (typeof parseUnitName === 'function') ? parseUnitName(u) : { clave: String(u.id), eco: '' };
    const clave = info.clave || String(u.id);
    const c = APP.config.combustible || {};
    const arranque = (c.arranqueMin > 0 ? c.arranqueMin : 120) * 60;
    let desde = st.ultimo[clave] || (ahora - arranque);
    desde = Math.max(desde, ahora - arranque);
    // Reloj adelantado o ultima marca corrupta: no pedir un rango futuro.
    if (desde >= ahora) desde = ahora - 60;
    // El catalogo de sensores se normaliza UNA vez por unidad y ciclo: la tabla
    // de calibracion no se reconstruye para cada mensaje.
    const sensores = combSensoresComb(u.sens);
    let capTanques = 0;
    Object.keys(sensores).forEach((k) => { capTanques += Number(sensores[k].cap) || 0; });
    const cfgU = (capTanques > 0)
        ? Object.assign({}, cfg, { capacidadL: Math.max(120, capTanques * 1.15) })
        : cfg;
    let r = null;
    try {
        r = await remoteCall('messages/load_interval', {
            itemId: u.id, timeFrom: desde, timeTo: ahora,
            flags: 0, flagsMask: 0xFF00, loadCount: 2000
        });
    } catch (_) {
        return [];
    }
    const msgs = (r && r.messages) || [];
    const buf = st.buf[clave] || (st.buf[clave] = []);
    const vistos = {};
    buf.forEach((m) => { vistos[m.t] = 1; });
    let maxT = desde;
    for (const m of msgs) {
        const t = Number(m && m.t) || 0;
        if (t > maxT) maxT = t;
        if (!t || vistos[t]) continue;
        const x = combNivelMsg(m, u.sens, sensores);
        if (!x) continue;
        buf.push(x);
        vistos[t] = 1;
    }
    if (maxT > desde) st.ultimo[clave] = maxT;
    buf.sort((a, b) => a.t - b.t);
    const corte = ahora - Math.max(arranque, 6 * 3600);
    while (buf.length > COMB_VIVO_MAX_MUESTRAS || (buf.length && buf[0].t < corte)) buf.shift();
    if (buf.length < 20) return [];
    let evs = [];
    try { evs = combDetectaVivo(buf, cfgU); } catch (_) { return []; }
    const recencia = (c.recenciaMin > 0 ? c.recenciaMin : 180) * 60;
    const cd = (c.cooldownVivoMin > 0 ? c.cooldownVivoMin : 180) * 1000;
    const out = [];
    for (const e of evs) {
        if (!e.firme) continue;
        if (e.t < ahora - recencia) continue;
        if (e.t > ahora + 300) continue;
        const k = clave + '|' + Math.round(e.t / 900);
        if (st.visto[k]) continue;
        if (st.ultimoAviso[clave] && (ahora * 1000) - st.ultimoAviso[clave] < cd) continue;
        st.visto[k] = Date.now();
        st.ultimoAviso[clave] = ahora * 1000;
        out.push({ info: info, ev: e });
    }
    return out;
}
// Texto y emision del aviso. Se usa el historial/toast/voz/pitido de siempre.
function combVivoAvisa(item, cfg) {
    const info = item.info || {};
    const e = item.ev || {};
    const etq = info.eco || info.placa || info.nombre || String(info.clave || '');
    let zona = '';
    try { if (typeof rxFuelZona === 'function') zona = rxFuelZona(e.lat, e.lon) || ''; } catch (_) { zona = ''; }
    const litros = Math.round(combNum(e.delta) * 10) / 10;
    const detalle = (e.detalle || '') + (zona ? ' \u00b7 ' + zona : '');
    // v8.17: detalle de la incidencia para el correo (serie + traza + chofer).
    // El buffer ya esta en memoria: no hay peticion extra.
    let incidencia = null;
    try {
        const st0 = combVivoEstado();
        const bruto = st0.buf[info.clave] || [];
        if (bruto.length && typeof rxFuelDetalleMuestras === 'function') {
            const muestras = bruto.map((m) => ({ t: m.t, fuel: m.nivel, lat: m.lat, lon: m.lon, s: m.s, motor: m.motor }));
            incidencia = rxFuelDetalleMuestras(info.eco, info.id, e, muestras, {
                ubi: zona, placa: info.placa, fuente: 'sensor'
            });
        }
    } catch (_) { incidencia = null; }
    try {
        pushAlert({
            regla: 'combustible', sev: 'critico', clave: info.clave, eco: info.eco,
            titulo: 'Robo de combustible \u00b7 ' + etq,
            detalle: detalle,
            hablar: 'Posible robo de combustible en ' + etq + ': ' + litros + ' litros.',
            lat: e.lat, lon: e.lon, zona: zona, icono: 'riesgo',
            incidencia: incidencia
        });
    } catch (_) { /* noop */ }
    const st = combVivoEstado();
    st.eventos.unshift({
        clave: info.clave, eco: info.eco || '', t: e.t, litros: litros,
        puntaje: e.puntaje, detalle: detalle, lat: e.lat, lon: e.lon
    });
    if (st.eventos.length > 30) st.eventos.length = 30;
    return litros;
}
// Ciclo: evalua el lote que toca y se reprograma. Nunca se solapa consigo mismo.
async function combVivoTick() {
    const st = combVivoEstado();
    const c = APP.config && APP.config.combustible || {};
    const seg = Math.max(15, Math.round(combNum(c.seg, 60)));
    const plan = (ms) => {
        if (st.timer) clearTimeout(st.timer);
        st.timer = setTimeout(combVivoTick, Math.max(1000, ms));
    };
    if (!combVivoActivo()) { st.timer = null; return; }
    if (st.busy) return plan(seg * 1000);
    if (typeof currentUser === 'function' && !currentUser()) return plan(seg * 1000);
    if (APP.config.rendimientoPagina && document.hidden) return plan(seg * 1000);
    const unidades = APP.unidades || [];
    if (!unidades.length) return plan(seg * 1000);
    st.busy = true;
    let n = 0, avisos = 0;
    try {
        const cfg = combVivoCfg();
        const ahora = Math.floor(Date.now() / 1000);
        const objetivo = combVivoObjetivos(unidades);
        let lista = objetivo;
        if (c.alcance === 'flota' && objetivo.length > 1) {
            const lote = Math.max(1, Math.min(50, Math.round(combNum(c.lote, 8))));
            const ini = (st.lote || 0) % objetivo.length;
            lista = [];
            for (let i = 0; i < Math.min(lote, objetivo.length); i++) lista.push(objetivo[(ini + i) % objetivo.length]);
            st.lote = (ini + lote) % objetivo.length;
        }
        // Concurrencia acotada: la API de Wialon y el hilo principal comparten
        // presupuesto con el refresco normal.
        const CONC = 3;
        for (let i = 0; i < lista.length; i += CONC) {
            const grupo = lista.slice(i, i + CONC);
            const res = await Promise.all(grupo.map((u) => combVivoUnidad(u, cfg, ahora).catch(() => [])));
            for (const arr of res) {
                for (const item of (arr || [])) { combVivoAvisa(item, cfg); avisos++; }
            }
            n += grupo.length;
            await (typeof rxGeoInfYield === 'function' ? rxGeoInfYield() : new Promise((x) => setTimeout(x, 0)));
        }
        if (avisos && typeof paintCounters === 'function') paintCounters();
    } catch (e) {
        if (APP.unlocked) { try { console.warn('[Rondo] combVivo', e && e.message); } catch (_) { /* noop */ } }
    } finally {
        st.busy = false;
        try { combVivoGuarda(); } catch (_) { /* noop */ }
        st.timer = null;
        plan(seg * 1000);
    }
}
// Arranque/reinicio desde restartTimers (init y al guardar ajustes).
function combVivoArranca() {
    const st = combVivoEstado();
    if (st.timer) { clearTimeout(st.timer); st.timer = null; }
    if (!combVivoActivo()) return;
    // Pequeno retardo para no competir con el primer refresco.
    st.timer = setTimeout(combVivoTick, 4000);
}
// Diagnostico para el panel (cuantas unidades se vigilan y ultimo aviso).
function combVivoResumen() {
    const st = combVivoEstado();
    const c = APP.config && APP.config.combustible || {};
    let objetivo = 0;
    try { objetivo = combVivoObjetivos(APP.unidades || []).length; } catch (_) { objetivo = 0; }
    const ultimo = (st.eventos && st.eventos[0]) || null;
    return {
        activo: combVivoActivo(), alcance: c.alcance || 'vigiladas',
        unidades: objetivo, seg: combNum(c.seg, 60), ultimo: ultimo
    };
}
/* === END: combustible-vivo === */
