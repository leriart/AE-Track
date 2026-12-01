/* ====================== INFORMES POR PLANTILLA (API) ======================
 * La via que si funciona: las plantillas de informe que el operador ya tiene
 * definidas en la plataforma (con sus filtros y sus columnas), ejecutadas por
 * report/exec_report y POR TROZOS.
 *
 * Por que funciona donde el informe nativo no: la plataforma calcula un
 * informe de 714 unidades y meses de datos en una sola peticion y salta con
 * "El tiempo de ejecucion ha superado el limite". Aqui la misma plantilla se
 * pide por semanas (o por objeto) y se pegan los resultados: ninguna peticion
 * crece, asi que ninguna revienta. Los trozos ya hechos se guardan en este
 * navegador, de modo que una ejecucion interrumpida se continua sin volver a
 * empezar.
 *
 * La llamada es SINCRONA: exec_report sin remoteExec responde code 0 y trae el
 * resultado en la propia respuesta (reportResult). La via asincrona
 * (remoteExec + get_report_status + apply_report_result + select_result_rows)
 * no funciona en esta instalacion. Ademas la sincrona admite el intervalo
 * elegido, asi que el periodo lo manda el operador.
 *
 * El nucleo (troceado, ejecucion, resumen por unidad, filtro y salidas) es
 * puro y se prueba en tests/informes-plantilla.test.js.
 */
// Dias por trozo: el corte de una semana cabe de sobra en el limite de la
// plataforma y no multiplica las llamadas mas de lo necesario.
const RX_INF_DIAS_TROZO = 7;
// Tope de trozos (a ~2 anos). Pasada de ahi, el aviso explica que se pidio
// mas de lo que la plataforma guarda.
const RX_INF_MAX_TROZOS = 110;
// Llamadas simultaneas. La plataforma calcula UN informe a la vez por sesion
// y rechaza el segundo (code 1004), asi que aqui van de una en una: la espera
// se paga en segundos, no en errores.
const RX_INF_CONC = 1;
// Tope de filas acumuladas: evita que un informe enorme reviente la memoria
// del navegador.
const RX_INF_MAX_FILAS = 60000;
// Tope de objetos a ejecutar cuando no se ha marcado ninguna geocerca. Una
// plantilla de geocercas se ejecuta UNA VEZ POR ZONA: sin tope, 1700 zonas x
// varios trozos son miles de llamadas. Se acota y se avisa.
const RX_INF_MAX_OBJETOS = 40;
// Tope de tablas que se bajan de un resultado (la principal + consumo,
// resumenes, etc.). Evita traer tablas enormes que nadie va a mirar.
const RX_INF_MAX_TABLAS = 6;
// Techo (caracteres) de la cache de resultados en localStorage.
const RX_INF_CACHE_MAX = 3000000;
// Estado de la pantalla. Vive aqui, y no en el closure del dialogo, porque el
// dialogo se repinta entero y porque las salidas lo consultan.
const RX_INF = {
    tpl: null,           // {rid, id, nombre} plantilla elegida
    busca: '',           // filtro de texto de la lista de plantillas
    rango: '30d', desde: '', hasta: '',
    alcance: 'todas',    // 'todas' (toda la flota) | 'sel' (por unidades marcadas)
    vista: 'filas',      // 'filas' (crudo) | 'unidad' (resumen agregado)
    q: '',               // filtro de texto sobre las filas ya calculadas
    eco: '',             // filtro por unidad sobre las filas ya calculadas
    zonas: [],           // geocercas marcadas (plantilla de geocercas)
    zonaBusca: '',       // filtro de texto del selector de geocercas
    filtros: {},         // filtros de la plantilla elegidos a mano (units, geozones...)
    tablasSel: {},       // tablas de la plantilla a calcular (nombre interno -> 1); vacio = todas
    // V8.1: opciones del reporte extra "Perdida de combustible".
    fuel: {
        litros: 25,      // caida minima de robo (fijo, no editable)
        min: 2,          // ventana (min) en la que se produce la caida
        vel: 3,          // km/h: por debajo, la unidad esta detenida
        tasa: 3,         // L/min: ritmo minimo de una extraccion (fuente plataforma)
        recuperaMin: 120, // min: si el nivel vuelve antes, se descarta (fijo)
        recuperaPlat: true, // verificar la recuperacion leyendo el historial (plataforma)
        motor: 'todos',  // 'todos' | 'on' (encendido) | 'off' (apagado)
        marca: '(SC)',   // solo unidades cuyo nombre contenga esta marca
        sensor: '',      // clave/nombre exacto del parametro de nivel (override)
        km: 20,          // km recorridos para juzgar un sensor (calibracion)
        l100: 1,         // consumo minimo esperado (L/100 km); 0 = no revisar
        // 'plataforma' usa la deteccion de descargas del informe nativo de la
        // plataforma (su tabla de nivel de combustible); 'sensor' usa el
        // detector propio sobre el historial. UNDEFINED = todavia no buscada.
        fuente: 'plataforma', _desc: undefined
    },
    // Reporte "Convergencia con carnada" (fragmento 57).
    carn: { radio: 50, unir: 150, minCarnada: 2, maxUnid: 15, geoDescarta: true, llegadas: false, topPuntos: 10, ventanaH: 2 },
    fuelSinSensor: false, // la ultima corrida no encontro sensor de nivel
    fuelPlat: '',        // nombre de la plantilla de plataforma usada (o '')
    uniSel: {},          // unidades marcadas para filtrar las filas (vacio = todas)
    uniBusca: '',        // buscador del selector de unidades
    colsOcultas: {},     // columnas ocultas de la tabla (indice -> 1)
    conductor: null,     // mapa idUnidad -> conductor (dato extra, opt-in)
    tablas: [],          // todas las tablas del ultimo informe (pestanas)
    tablaSel: null,      // indice de la tabla activa
    orden: null,         // {col, dir} de la tabla de resultados
    // Resultado de la ultima ejecucion.
    cols: [], filas: [], meta: null,
    // Lo que la plantilla DECLARA (que trae y como viene guardada). Se lee con
    // report/get_report_data, sin ejecutar nada.
    decl: null, _declKey: '',
    // Progreso en pantalla, dentro del cuerpo (no solo en la barra de arriba:
    // si el dialogo esta desplazado, la de arriba no se ve).
    prog: { activo: false, hechas: 0, total: 0, filas: 0, txt: '', pct: 0 },
    // Ultimo intento (para el boton de diagnostico): que se mando y que
    // devolvio la plataforma.
    diag: null,
    _cargadas: false, _buscando: false, _token: null
};
// ── Descubrimiento de plantillas ────────────────────────────────────────
// Las plantillas cuelgan del recurso (rep{n: {id, n}}). Es la misma via que
// usa la IA para sus reportes de dia.
async function rxInfPlantillas() {
    const out = [];
    try {
        const r = await remoteCall('core/search_items', {
            spec: { itemsType: 'avl_resource', propName: 'sys_name', propValueMask: '*', sortType: 'sys_name' },
            force: 1, flags: 1 | 8192, from: 0, to: 0
        });
        (r.items || []).forEach((res) => {
            const rep = res && res.rep;
            if (!rep || typeof rep !== 'object') return;
            Object.keys(rep).forEach((k) => {
                const t = rep[k];
                if (!t || t.id == null || (res.id == null)) return;
                out.push({ rid: res.id, id: t.id, nombre: t.n || ('Plantilla ' + t.id) });
            });
        });
    } catch (_) { /* sin permiso para listar plantillas */ }
    out.sort((a, b) => String(a.nombre).localeCompare(String(b.nombre), 'es'));
    return out;
}
// Clave de plantilla para cache y selector.
function rxInfClave(tpl) { return (tpl && tpl.rid != null) ? (tpl.rid + ':' + tpl.id) : ''; }
function rxInfTplDeClave(v) {
    const p = String(v || '').split(':');
    return (p.length === 2) ? { rid: p[0], id: p[1], nombre: 'Plantilla ' + p[1] } : null;
}
// ── Lectura de la respuesta ─────────────────────────────────────────────
// exec_report devuelve reportResult con rows (arrays o objetos con {v,n}) y
// columns. Se normaliza a filas planas y se guardan los nombres de columna.
function rxInfNormFilas(rr) {
    if (!rr || typeof rr !== 'object') return { cols: [], filas: [] };
    let filas = Array.isArray(rr.rows) ? rr.rows : (Array.isArray(rr.stats) ? rr.stats : []);
    if (!filas.length) return { cols: [], filas: [] };
    const planas = filas.map((f) => (Array.isArray(f)
        ? f.map((x) => (x && typeof x === 'object' ? (x.v != null ? x.v : x.n) : x))
        : (f && typeof f === 'object' ? Object.keys(f).map((k) => {
            const v = f[k];
            return (v && typeof v === 'object') ? (v.v != null ? v.v : v.n) : v;
        }) : [f])));
    const cols = (Array.isArray(rr.columns) && rr.columns.length)
        ? rr.columns.map((c, i) => String((c && (c.n || c.t)) || ('Columna ' + (i + 1))))
        : (planas[0] || []).map((x, i) => 'Columna ' + (i + 1));
    return { cols: cols, filas: planas };
}
// Recorre lo que devuelve un servicio buscando la lista de filas y sus
// columnas: cada uno las anida de forma distinta (reportResult, reportLayer,
// rows, table...). Asi el nucleo no depende de la forma exacta.
function rxInfExtrae(r) {
    const cols = [];
    const mejor = { filas: [], cols: [], n: 0 };
    const vistos = new Set();
    const mirar = (x, prof) => {
        if (prof > 6 || x == null) return;
        if (typeof x === 'string') {
            // Algunas capas llegan como JSON serializado.
            const t = x.trim();
            if ((t[0] === '{' || t[0] === '[') && t.length > 2) {
                try { mirar(JSON.parse(t), prof + 1); } catch (_) { /* noop */ }
            }
            return;
        }
        if (typeof x !== 'object' || vistos.has(x)) return;
        vistos.add(x);
        if (Array.isArray(x)) {
            const filasArr = x.filter((f) => Array.isArray(f) && f.length);
            if (filasArr.length > mejor.n) { mejor.n = filasArr.length; mejor.filas = filasArr; }
            const objs = x.filter((f) => f && typeof f === 'object' && !Array.isArray(f));
            // OJO: un array de objetos con claves de definicion (n, name, l,
            // sl, t, f, v) es la lista de COLUMNAS, no filas. Si se cuela,
            // acaba pintando los nombres de campo como si fueran datos.
            const esMeta = objs.length && objs.every((f) => {
                const ks = Object.keys(f);
                return ks.length <= 2 && ks.every((k) => /^(n|name|l|sl|t|f|v|id)$/.test(k));
            });
            // Las filas de verdad tienen valores sueltos: un array de objetos
            // cuyos valores son a su vez arrays u objetos es un envoltorio
            // (bands -> rows), no una tabla.
            const escalares = objs.length && objs.every((f) => Object.keys(f).every((k) => {
                const v = f[k];
                return v == null || (typeof v !== 'object');
            }));
            if (objs.length > mejor.n && !esMeta && escalares) {
                const keys = [];
                objs.forEach((f) => Object.keys(f).forEach((k) => { if (keys.indexOf(k) < 0) keys.push(k); }));
                if (keys.length) {
                    mejor.n = objs.length;
                    mejor.filas = objs.map((f) => keys.map((k) => f[k]));
                    mejor.cols = keys;
                }
            }
            x.slice(0, 60).forEach((y) => mirar(y, prof + 1));
            return;
        }
        const c = x.columns || x.cols;
        if (Array.isArray(c) && c.length && !cols.length) {
            c.forEach((v) => cols.push(String((v && (v.n || v.name || v.sl || v.t)) || v)));
        }
        Object.keys(x).forEach((k) => mirar(x[k], prof + 1));
    };
    mirar(r, 0);
    return { cols: (mejor.cols.length ? mejor.cols : cols), filas: mejor.filas };
}
// Que columnas sirven para algo: la de unidad, la de fecha y las numericas
// (las que se suman en el resumen por unidad). Se detectan por nombre, porque
// el nombre lo pone la plataforma y es lo unico estable.
function rxInfCols(cols) {
    const n = (cols || []).map((c) => norm(c).replace(/[^A-Z0-9]+/g, ' ').trim());
    const out = { iUni: -1, iFec: -1, num: [], txt: [] };
    n.forEach((c, i) => {
        if (out.iUni < 0 && /^(UNIDAD|ECO|VEHICULO|VEHICLE|OBJECT|OBJETO|NAME|NOMBRE|IMM|HOSTNAME|DRIVER|UNITS?)$/.test(c)) out.iUni = i;
        if (out.iFec < 0 && /(FECHA|DATE|TIME|HORA|TIEMPO)/.test(c)) out.iFec = i;
        const esNum = /\b(KM|KILOMETRO|KILOMETROS|MILEAGE|DISTANCIA|MIN|MINUTOS|DURACION|PRECIO|COST|IMPORTE|CANTIDAD|CANT|UNIDADES|UNITS|NUMERO|CONSUMO|GALONES|LITROS|HORAS)\b/.test(' ' + c + ' ');
        if (esNum) out.num.push(i); else out.txt.push(i);
    });
    return out;
}
// Un valor de celda como numero (acepta "1.234,5", "12 km", "", "-").
// Tambien duraciones "H:MM:SS" o "MM:SS", que se pasan a segundos para poder
// sumarlas en el resumen (la columna "Duracion en" viene asi).
function rxInfNum(v) {
    if (v == null || v === '') return null;
    if (typeof v === 'number') return isFinite(v) ? v : null;
    // "1d 0:29:00": duracion de mas de un dia (Excel se come las horas >= 24 de
    // "24:29:00", asi que el informe de combustible las separa en dias).
    const dd = String(v).trim().match(/^(\d+)d\s+(\d+):(\d{1,2})(?::(\d{1,2}))?$/);
    if (dd) return Number(dd[1]) * 86400 + Number(dd[2]) * 3600 + Number(dd[3]) * 60 + Number(dd[4] || 0);
    const dur = String(v).trim().match(/^(\d+):(\d{1,2})(?::(\d{1,2}))?$/);
    if (dur) {
        const a = Number(dur[1]), b = Number(dur[2]), c = Number(dur[3] || 0);
        return (dur[3] != null) ? (a * 3600 + b * 60 + c) : (a * 60 + b);
    }
    let s = String(v).replace(/[^\d,.\-]/g, '');
    if (!s || s === '-') return null;
    // "1.234,56" (es) -> coma decimal; "1234.56" (en) -> punto decimal.
    if (s.indexOf(',') >= 0 && s.indexOf('.') >= 0) s = (s.lastIndexOf(',') > s.lastIndexOf('.'))
        ? s.replace(/\./g, '').replace(',', '.') : s.replace(/,/g, '');
    else if (s.indexOf(',') >= 0) s = s.replace(',', '.');
    const n = Number(s);
    return isFinite(n) ? n : null;
}
// Segundos como duracion "H:MM:SS" (para el resumen por unidad).
function rxInfFmtDur(seg) {
    const s = Math.max(0, Math.round(Number(seg) || 0));
    const p2 = (x) => (x < 10 ? '0' + x : String(x));
    return Math.floor(s / 3600) + ':' + p2(Math.floor((s % 3600) / 60)) + ':' + p2(s % 60);
}
// Un numero para pintar en espanol: miles con punto, decimal con coma y como
// mucho 2 decimales (los datos de la plataforma vienen asi).
function rxInfFmt(n) {
    if (n == null || !isFinite(n)) return '';
    const r = Math.round(n * 100) / 100;
    const neg = (r < 0) ? '-' : '';
    const s = String(Math.abs(r));
    const p = s.indexOf('.');
    const ent = (p < 0) ? s : s.slice(0, p);
    const dec = (p < 0) ? '' : s.slice(p + 1);
    return neg + ent.replace(/\B(?=(\d{3})+(?!\d))/g, '.') + (dec ? ',' + dec : '');
}
// Filtro de texto sobre las filas (busca en las primeras columnas, que es
// donde esta el eco, la fecha y las magnitudes que se buscan).
function rxInfFiltra(filas, q, maxCols) {
    const t = norm(q || '');
    if (!t) return filas || [];
    const lim = maxCols || 8;
    const out = [];
    for (const f of (filas || [])) {
        let hit = false;
        for (let i = 0; i < f.length && i < lim; i++) {
            if (norm(f[i]).indexOf(t) >= 0) { hit = true; break; }
        }
        if (hit) out.push(f);
    }
    return out;
}
// Resumen por unidad: una fila por unidad con el numero de filas y la suma de
// cada columna numerica. Es lo que hace util un informe de 40.000 filas.
function rxInfResumenUnidad(cols, filas, tipos) {
    const t = tipos || rxInfCols(cols);
    if (t.iUni < 0) return { cols: [], filas: [] };
    const por = new Map();
    const orden = [];
    for (const f of (filas || [])) {
        const eco = String(f[t.iUni] == null ? '' : f[t.iUni]).trim();
        const k = eco || '(sin unidad)';
        let g = por.get(k);
        if (!g) {
            g = { eco: k, n: 0, sumas: {} };
            por.set(k, g);
            orden.push(g);
        }
        g.n++;
        for (const i of t.num) {
            const v = rxInfNum(f[i]);
            if (v != null) g.sumas[i] = (g.sumas[i] || 0) + v;
        }
    }
    const outCols = ['Unidad', 'Filas'].concat(t.num.map((i) => String(cols[i] || ('Col ' + (i + 1)))));
    // Columnas de duracion ("0:08:01"): se suman en segundos pero se pintan
    // otra vez como duracion, que es como las lee el operador.
    const esDur = {};
    for (const i of t.num) {
        let vio = false, dur = true;
        for (const f of (filas || []).slice(0, 50)) {
            const s = String(f[i] == null ? '' : f[i]).trim();
            if (!s || s === '-') continue;
            vio = true;
            if (!/^(\d+d\s+)?\d+:\d{1,2}(:\d{1,2})?$/.test(s)) { dur = false; break; }
        }
        esDur[i] = vio && dur;
    }
    const outFilas = orden.map((g) => {
        const fila = [g.eco, g.n];
        for (const i of t.num) {
            const s = g.sumas[i] == null ? 0 : g.sumas[i];
            fila.push(esDur[i] ? rxInfFmtDur(s) : rxInfFmt(s));
        }
        return fila;
    });
    outFilas.sort((a, b) => (b[1] - a[1]) || String(a[0]).localeCompare(String(b[0]), 'es'));
    return { cols: outCols, filas: outFilas };
}
// ── Cache de resultados por trozo ───────────────────────────────────────
// Un informe de un ano son 53 trozos por objeto. Guardarlos hace que la
// segunda ejecucion sea inmediata y que una interrumpida se continue.
let _rxInfCache = null;
function rxInfCacheCargar() {
    if (_rxInfCache) return _rxInfCache;
    _rxInfCache = {};
    try {
        const g = (typeof readJSON === 'function') ? readJSON(LS.infplant, null) : null;
        if (g && typeof g === 'object') _rxInfCache = g;
    } catch (_) { /* storage bloqueado: solo en memoria */ }
    return _rxInfCache;
}
function rxInfCachePoner(k, filas) {
    const c = rxInfCacheCargar();
    c[k] = filas;
    rxInfCacheGuardar();
}
function rxInfCacheGuardar(forzar) {
    // Volcado agrupado (uno cada 5 s como mucho): escribir en localStorage en
    // cada trozo seria tan lento como la propia consulta. Al terminar el
    // informe se fuerza, o los ultimos trozos no quedarian guardados.
    const t = Date.now();
    if (!forzar && (t - (rxInfCacheGuardar.t || 0)) < 5000) return;
    rxInfCacheGuardar.t = t;
    try {
        if (typeof writeJSON !== 'function' || !LS || !LS.infplant) return;
        const c = rxInfCacheCargar();
        const claves = Object.keys(c);
        const o = {};
        let n = 0;
        for (let i = claves.length - 1; i >= 0; i--) {
            const s = JSON.stringify(c[claves[i]]);
            if (n + s.length > RX_INF_CACHE_MAX) break;
            o[claves[i]] = c[claves[i]];
            n += s.length;
        }
        writeJSON(LS.infplant, o);
    } catch (_) { /* cuota llena: sigue solo en memoria */ }
}
function rxInfCacheLimpiar() {
    _rxInfCache = {};
    try { if (typeof writeJSON === 'function' && LS && LS.infplant) writeJSON(LS.infplant, {}); } catch (_) { /* noop */ }
}
// Clave de un trozo: plantilla + recurso dueño + objeto + intervalo. El
// recurso dueño importa: dos geocercas de recursos distintos pueden compartir
// id y no ser la misma.
// Hash corto (djb2) de la definicion propia: filtros, tablas o ajustes
// distintos son resultados distintos. Sin esto, cambiar un filtro devolvia lo
// ya guardado de la ejecucion anterior (misma plantilla, mismo objeto).
function rxInfHash(o) {
    let t = '';
    try { t = (typeof o === 'string') ? o : JSON.stringify(o); } catch (_) { t = ''; }
    let h = 5381;
    for (let i = 0; i < t.length; i++) h = ((h << 5) + h + t.charCodeAt(i)) | 0;
    return (h >>> 0).toString(36);
}
function rxInfCacheKey(tpl, o, desde, hasta) {
    const id = (o && o.id != null) ? o.id : (o != null ? o : 0);
    const sec = (o && o.sec != null) ? o.sec : '0';
    return rxInfClave(tpl) + '|' + ((o && o.rid != null) ? o.rid : '') + '|' + id + '|' + sec + '|' + ((o && o.def) ? ('d' + rxInfHash(o.def) + '|') : '') + desde + '|' + hasta;
}
// ── Que declara la plantilla (report/get_report_data) ───────────────────
// La respuesta es una lista de plantillas con su estructura de tablas:
//   ct        tipo de objeto al que esta atada (avl_geozone, avl_unit...)
//   tbl[].cl  etiquetas de las columnas (lo que vera el operador)
//   tbl[].c   claves internas de esas columnas
//   tbl[].p   parametros con los que la plantilla esta guardada (sus FILTROS)
// Con esto la pantalla puede decir que datos ocupa la plantilla y sobre que
// objetos se puede ejecutar, sin ejecutarla.
async function rxInfDatosPlantilla(tpl) {
    try { return await remoteCall('report/get_report_data', { itemId: tpl.rid, col: [String(tpl.id)], flags: 0 }); }
    catch (_) { return null; }
}
// Normaliza una lista que la plataforma puede mandar como array, como JSON
// serializado o como texto separado por comas (los "filter_order" de las
// plantillas cambian de formato entre versiones). Se usa para sacar la lista
// de FILTROS que declara la plantilla, ademas de los que vienen guardados.
function rxInfLista(v) {
    if (v == null) return [];
    if (Array.isArray(v)) return v.map((x) => String(x)).filter(Boolean);
    const s = String(v).trim();
    if (!s) return [];
    if (s.charAt(0) === '[') {
        try { const a = JSON.parse(s); return Array.isArray(a) ? a.map((x) => String(x)).filter(Boolean) : []; }
        catch (_) { return []; }
    }
    return s.split(/[,;|]+/).map((x) => x.trim()).filter(Boolean);
}
function rxInfPlantillaInfo(datos, tplId) {
    const lista = Array.isArray(datos) ? datos : (datos && Array.isArray(datos.items) ? datos.items : []);
    const t = lista.filter((x) => x && String(x.id) === String(tplId))[0] || lista[0];
    if (!t) return null;
    const tablas = (t.tbl || []).map((tb) => {
        let claves = [], etiquetas = [], params = null;
        try { claves = JSON.parse(tb.c || '[]'); } catch (_) { claves = []; }
        try { etiquetas = JSON.parse(tb.cl || '[]'); } catch (_) { etiquetas = []; }
        try { params = JSON.parse(tb.p || 'null'); } catch (_) { params = null; }
        return {
            n: tb.n || '', l: tb.l || '',
            claves: Array.isArray(claves) ? claves : [],
            etiquetas: Array.isArray(etiquetas) ? etiquetas : [],
            params: (params && typeof params === 'object') ? params : null,
            // Filtros que ADMITE la tabla (filter_order): sin esto solo se
            // ofrecian los que ya venian guardados en la plantilla. Se
            // descartan valores que no parezcan una clave de filtro.
            filtros: rxInfLista(tb.filtros != null ? tb.filtros : (tb.f != null ? tb.f : tb.fl))
                .filter((k) => /^[a-zA-Z_][a-zA-Z0-9_]*$/.test(k))
        };
    });
    const ct = String(t.ct || '');
    return {
        nombre: t.n || '', tipoObj: ct,
        esGeo: /geozone|geofence/i.test(ct), esUnidad: /unit/i.test(ct),
        tablas: tablas,
        // Columnas que el operador vera: union de las de todas las tablas.
        columnas: (function () {
            const out = [];
            for (const tb of tablas) {
                for (let i = 0; i < tb.etiquetas.length; i++) {
                    const c = tb.etiquetas[i] || tb.claves[i];
                    if (c && out.indexOf(c) < 0) out.push(c);
                }
            }
            return out;
        })(),
        // Filtros con los que la plantilla viene guardada.
        params: (function () {
            const out = [];
            for (const tb of tablas) {
                if (!tb.params) continue;
                for (const k of Object.keys(tb.params)) out.push({ tabla: tb.l || tb.n, k: k, v: tb.params[k] });
            }
            return out;
        })(),
        actualizado: (t.bsfl && t.bsfl.mt) ? t.bsfl.mt : 0
    };
}
// ── De que trata la plantilla ───────────────────────────────────────────
function rxInfNombreCol(c) {
    return norm(c).replace(/[^A-Z0-9]+/g, ' ').trim();
}
function rxInfClasifica(cols, filas) {
    const n = (cols || []).map(rxInfNombreCol);
    const zona = [], uni = [], fecha = [], otro = [];
    n.forEach((c, i) => {
        if (/(GEOCERCA|GEOFENCE|^ZONA|^ZONE|^ZONAS|UBICACION|ADDRESS|DIRECCION|SITIO|PREDIO)/.test(c)) zona.push(i);
        else if (/(^UNIDAD|^UNIDADES|^ECO$|VEHICULO|VEHICLE|^IMM|PLACA|MATRICULA|CONDUCTOR|DRIVER|PILOTO|OPERADOR)/.test(c)) uni.push(i);
        else if (/(FECHA|DATE|^HORA|^TIME|TIEMPO|FECHAHORA)/.test(c)) fecha.push(i);
        else otro.push(i);
    });
    // Si el nombre no lo dice, se mira el contenido: una columna de texto
    // cuyos valores coinciden con nombres de geocercas es de geocercas.
    if (!zona.length) {
        const nombres = {};
        for (const z of (APP.zonas || [])) { const nm = rxGeoInfNombre(z); if (nm) nombres[norm(nm)] = 1; }
        if (Object.keys(nombres).length) {
            for (let i = 0; i < (filas || []).length && i < 30 && !zona.length; i++) {
                for (let j = 0; j < (filas[i] || []).length; j++) {
                    const v = norm((filas[i] || [])[j]);
                    if (v && nombres[v]) { zona.push(j); break; }
                }
            }
        }
    }
    const tieneZ = zona.length > 0, tieneU = uni.length > 0;
    const tipo = (tieneZ && tieneU) ? 'mixto' : (tieneZ ? 'geocercas' : (tieneU ? 'vehiculos' : 'otro'));
    const ETIQUETA = { mixto: 'Veh\u00edculos y geocercas', geocercas: 'Geocercas', vehiculos: 'Veh\u00edculos', otro: 'Datos generales' };
    const campos = [];
    for (let i = 0; i < n.length; i++) {
        const esNum = (filas || []).slice(0, 20).some((f) => rxInfNum((f || [])[i]) != null);
        let t = 'texto';
        if (fecha.indexOf(i) >= 0) t = 'fecha';
        else if (esNum) t = 'numero';
        campos.push({ i: i, n: cols[i], t: t });
    }
    return {
        tipo: tipo, etiqueta: ETIQUETA[tipo],
        iZona: zona[0] == null ? -1 : zona[0], iUni: uni[0] == null ? -1 : uni[0],
        campos: campos
    };
}
// Pista por el NOMBRE de la plantilla: sirve para ensenar la pantalla antes de
// leer lo que declara (o si get_report_data no devuelve nada).
function rxInfPista(tpl) {
    const n = norm((tpl && tpl.nombre) || '');
    if (!n) return '';
    if (/(GEOCERCA|GEOFENCE|^ZONA|ZONAS|PREDIO|MUELLE|ANDEN|NAVE|PATIO|CEDIS|BODEGA|TALLER|PORTA)/.test(n)) return 'geocercas';
    if (/(COMBUSTIBLE|CONSUMO|LITROS|GALONES|KILOMETR|RECORRIDO|VELOCIDAD|EXCESO|MENSAJE|USUARIO|ENTRADA|SALIDA|PRODUCTIVIDAD)/.test(n)) return 'vehiculos';
    return '';
}
// Aplica a la vista que la plantilla es de geocercas (por lo que declara o,
// si no, por el nombre de la plantilla).
function rxInfEsDeGeocercas() {
    if (RX_INF.decl && RX_INF.decl.esGeo) return true;
    if (rxInfPista(RX_INF.tpl) === 'geocercas') return true;
    return false;
}
// ── Objetos sobre los que se ejecuta ────────────────────────────────────
// Geocercas de la plataforma. Cada una lleva su recurso dueño (`_rid`): el
// informe de una geocerca se pide con ESE recurso como reportObjectId, que no
// tiene por que ser el mismo que el de la plantilla. Las geocercas dibujadas
// en Rondo no existen en la plataforma y se quedan fuera.
function rxInfZonasPlataforma() {
    const out = [];
    for (const z of (APP.zonas || [])) {
        if (!z || z.id == null) continue;
        const nm = rxGeoInfNombre(z);
        if (!nm) continue;
        let org = null;
        try { org = (typeof glocOrigen === 'function') ? glocOrigen(z) : null; } catch (_) { org = null; }
        if (org && org.id === 'app') continue;
        out.push({ id: String(z.id), eco: nm, rid: (z._rid != null ? z._rid : null), esZona: true });
    }
    return out;
}
function rxInfUnidades(rangoDesde) {
    const out = [];
    for (const u of (APP.unidades || [])) {
        if (!u || u.id == null) continue;
        let info = null;
        try { info = parseUnitName(u); } catch (_) { info = null; }
        let t = 0;
        try { t = (typeof unitState === 'function' ? (unitState(u).t || 0) : 0); } catch (_) { t = 0; }
        if (t > 0 && rangoDesde > 0 && t < rangoDesde) continue;
        out.push({ id: String(u.id), eco: (info && (info.eco || info.clave)) || String(u.id), t: t });
    }
    // Mas recientes primero: si hay que parar por tiempo, ya se han visto las
    // unidades que mas filas pueden traer.
    out.sort((a, b) => (b.t || 0) - (a.t || 0));
    return out;
}
// Tipos de objeto que puede pedir una plantilla que NO son unidades ni
// geocercas (grupos de unidades, conductores, remolques). La plataforma los
// expone como items de recurso y el informe se ejecuta con su id. Se cachean
// (nombre -> id) porque resolver un filtro por nombre los necesita.
const _rxInfItems = {};   // itemsType -> { NOMBRE: id }
const _RX_INF_TIPOS = {
    AVL_UNIT_GROUP: 'avl_unit_group', AVL_UNITGROUPS: 'avl_unit_group', UNIT_GROUP: 'avl_unit_group',
    AVL_DRIVER: 'avl_driver', DRIVER: 'avl_driver',
    AVL_TRAILER: 'avl_trailer', TRAILER: 'avl_trailer',
    // Informes de recurso (notificaciones, geocercas...), de ruta y de
    // retranslador: se ejecutan sobre sus propios items.
    AVL_RESOURCE: 'avl_resource', RESOURCE: 'avl_resource',
    AVL_ROUTE: 'avl_route', ROUTE: 'avl_route',
    AVL_RETRANSLATOR: 'avl_retranslator', RETRANSLATOR: 'avl_retranslator'
};
// Lee (y cachea) los items de un tipo. `conDetalle` devuelve ademas la lista
// con recurso dueño; sin el, solo el mapa nombre -> id.
async function rxInfItemsTipo(itemsType, conDetalle) {
    const out = {};
    const lista = [];
    try {
        const r = await remoteCall('core/search_items', {
            spec: { itemsType: itemsType, propName: 'sys_name', propValueMask: '*', sortType: 'sys_name' },
            force: 1, flags: (conDetalle ? (1 | 2) : 1), from: 0, to: 0
        });
        (r.items || []).forEach((it) => {
            if (!it || it.id == null) return;
            const nm = it.nm || it.name || String(it.id);
            out[norm(nm)] = String(it.id);
            if (conDetalle) lista.push({ id: String(it.id), eco: it.nm || it.name || String(it.id) });
        });
    } catch (_) { /* sin permiso para listar ese tipo */ }
    _rxInfItems[itemsType] = out;
    return conDetalle ? lista : out;
}
// Objetos de una plantilla de grupo/conductor/remolque, listos para ejecutar
// (rid = recurso dueño si se conoce, si no el de la plantilla). Null si el
// tipo no es especial.
async function rxInfObjetosTipo(tipoObj, ridPlantilla) {
    const itemsType = _RX_INF_TIPOS[norm(tipoObj)];
    if (!itemsType) return null;
    const lista = await rxInfItemsTipo(itemsType, true);
    // Un informe de recurso se ejecuta sobre el propio recurso: si la lista no
    // se pudo leer, el recurso dueño de la plantilla es el objeto.
    if (!lista.length && itemsType === 'avl_resource' && ridPlantilla != null) {
        return [{ id: String(ridPlantilla), eco: 'Recurso', rid: ridPlantilla }];
    }
    return lista.map((it) => ({ id: it.id, eco: it.eco, rid: ridPlantilla }));
}
// ── Ejecucion (sincrona, con particion adaptativa) ──────────────────────
function rxInfEspera(ms) {
    return new Promise((r) => { try { setTimeout(r, ms); } catch (_) { r(); } });
}
// Traza de la ultima peticion: en consola queda que se envio y que contesto
// la plataforma. Sin esto, un "no sale nada" es imposible de diagnosticar.
function rxInfLog(tipo, enviado, err) {
    try {
        console.warn('[Rondo informe] ' + tipo, {
            objeto: enviado && enviado.reportObjectId,
            secundario: enviado && enviado.reportObjectSecId,
            plantilla: enviado && enviado.reportTemplateId,
            desde: enviado && enviado.interval && enviado.interval.from,
            hasta: enviado && enviado.interval && enviado.interval.to,
            error: err || ''
        });
    } catch (_) { /* noop */ }
}
// Lista de intentos de la ultima ejecucion (modelo, objeto, resultado). Es lo
// que copia el boton "ver detalle" y lo que deja claro que modelo acepta la
// plataforma y cual no.
function rxInfIntento(enviado, err, filas) {
    if (!RX_INF.intentos) RX_INF.intentos = [];
    if (RX_INF.intentos.length > 40) return;
    RX_INF.intentos.push({
        objeto: enviado && enviado.reportObjectId,
        secundario: enviado && enviado.reportObjectSecId,
        error: err || '',
        filas: (filas || []).length
    });
}
function rxInfLimpiarInforme() {
    // El informe ejecutado queda guardado en la sesion; sin liberarlo, la
    // siguiente ejecucion responde "code 4".
    try { return remoteCall('report/cleanup_result', {}).then(() => true).catch(() => false); } catch (_) { return false; }
}
// Traduce los codigos de error de la plataforma ("code 7"), que son cripticos.
function rxInfExplicaError(msg) {
    const m = String(msg || '');
    const code = (m.match(/code (\d+)/i) || [])[1];
    if (!code) return m;
    const c = String(code);
    const T = {
        '2': 'el servicio no existe en esta version de la plataforma (code 2)',
        '4': 'parametros u objeto no validos (code 4): suele ser que la plantilla no admite ese objeto (p. ej. se ejecuto por geocerca una plantilla de unidad) o que el periodo es demasiado pesado',
        '5': 'la plataforma niega el acceso (code 5): la sesion no puede ejecutar ese informe',
        '7': 'parametros invalidos (code 7): la plantilla pide un filtro que no se le esta mandando',
        '8': 'objeto o recurso no encontrado (code 8): la plantilla puede haberse borrado',
        '10': 'sin acceso a los datos (code 10)',
        '1001': 'el objeto no existe para esta plantilla (code 1001)',
        '1002': 'la plantilla no admite ese objeto (code 1002)',
        '1003': 'ya hay un informe en marcha en esta sesion (code 1003): espera a que termine',
        '1004': 'la plataforma rechaza la ejecucion (code 1004): normalmente el intervalo trae demasiados mensajes o el objeto no vale para esa plantilla',
        '1005': 'la ejecucion supera el limite de tiempo de la plataforma (code 1005)'
    };
    return (T[c] || ('error de la plataforma (code ' + c + ')')) + ' \u2014 ' + m;
}
// ── Lectura de las filas tras exec_report ───────────────────────────────
// OJO: exec_report NO devuelve las filas. Devuelve reportResult con una lista
// de TABLAS (name, label, rows = numero de filas, header = columnas). El
// contenido se pide aparte con report/get_result_rows, que responde un array
// de filas { n, i1, i2, t1, t2, d, c:[ {t:texto, v:numero, y:lat, x:lon} ] }.
// Esto es lo que hacia que un informe lleno se viera como "sin filas".
// Una celda de fila. OJO: la plataforma mezcla formas en la MISMA fila:
//   "CDOS.4286 - JY21236"                          -> texto plano (Unidad)
//   { t:"14.09.2026 15:13:41", v:..., y:..., x:... } -> objeto (fechas, numeros)
//   "0:08:01"                                      -> texto plano (duracion)
// Asi que una celda que no sea objeto se devuelve tal cual; las de objeto
// prefieren el texto NO vacio (las de item traen t:"" y el id en v).
function rxInfCelda(cel) {
    if (cel == null) return '';
    if (typeof cel !== 'object') return cel;
    if (cel.t != null && String(cel.t) !== '') return cel.t;
    if (cel.v != null) return cel.v;
    if (cel.y != null && cel.x != null) return cel.y + ',' + cel.x;
    if (cel.t != null) return cel.t;
    return '';
}
async function rxInfFilasDeTabla(idx, total, token) {
    const filas = [];
    const coords = [];   // por fila: [{i: columna, lat, lon}] de las celdas con y/x
    const vals = [];     // por fila: [[columna, epoch s]] de las celdas de hora (v exacto)
    const tope = Math.min(Number(total) || 0, RX_INF_MAX_FILAS);
    const paso = 1000;
    for (let i = 0; i < tope; i += paso) {
        if (token && token.cancelado) break;
        const j = Math.min(tope, i + paso) - 1;
        let r;
        try { r = await remoteCall('report/get_result_rows', { tableIndex: idx, indexFrom: i, indexTo: j }); }
        catch (e) { return { filas: filas, coords: coords, vals: vals, error: (e && e.message) || String(e) }; }
        const arr = Array.isArray(r) ? r
            : ((r && Array.isArray(r.rows)) ? r.rows
                : ((r && r.reportResult && Array.isArray(r.reportResult.rows)) ? r.reportResult.rows : []));
        if (!arr.length) break;
        for (const o of arr) {
            if (!o) continue;
            const c = Array.isArray(o.c) ? o.c : [];
            const fila = [], cr = [], vr = [];
            for (let k = 0; k < c.length; k++) {
                fila.push(rxInfCelda(c[k]));
                const cel = c[k];
                // El texto de una hora llega sin segundos segun el formato del
                // usuario ("10/10/2026 18:20"); `v` trae el instante exacto.
                // Solo se guardan las horas (epoch plausible): mantiene la fila
                // y la cache pequenas.
                if (cel && typeof cel === 'object' && cel.v != null && isFinite(+cel.v) && +cel.v > 1e9 && +cel.v < 4e9) vr.push([k, +cel.v]);
                // La celda de ubicacion trae el texto y, ademas, las
                // coordenadas en y/x: se guardan aparte (rxInfCelda las
                // descartaba al preferir el texto).
                if (cel && typeof cel === 'object' && cel.y != null && cel.x != null &&
                    isFinite(+cel.y) && isFinite(+cel.x)) {
                    cr.push({ i: k, lat: +cel.y, lon: +cel.x });
                }
            }
            filas.push(fila); coords.push(cr); vals.push(vr);
        }
        if (arr.length < (j - i + 1)) break;
    }
    return { filas: filas, coords: coords, vals: vals, error: '' };
}
// Coge las filas del resultado ya ejecutado. Se leen TODAS las tablas con
// filas (no solo la mas grande): asi el operador puede cambiar de tabla
// (p.ej. la de consumo de combustible) sin volver a ejecutar.
async function rxInfLeeResultado(r, token) {
    const rr = (r && r.reportResult) ? r.reportResult : r;
    const meta = (rr && Array.isArray(rr.tables)) ? rr.tables : [];
    if (!meta.length) return null;
    const salida = [];
    for (let i = 0; i < meta.length && salida.length < RX_INF_MAX_TABLAS; i++) {
        const t = meta[i] || {};
        const n = Number(t.rows || 0);
        if (!n) continue;
        const leidas = await rxInfFilasDeTabla(i, n, token);
        if (leidas.error) {
            // Si la plataforma no deja leer el contenido, se deja en la traza.
            rxInfLog('get_result_rows fallo (tabla ' + i + ', ' + n + ' filas)',
                (RX_INF.diag && RX_INF.diag.enviado) || {}, leidas.error);
            RX_INF.diag = Object.assign({}, RX_INF.diag, { filasError: leidas.error, tabla: i, tablaFilas: n });
            continue;
        }
        const cols = ((t && t.header) || []).map((c) => String(c == null ? '' : c));
        rxInfCorrigeUnidades(cols, leidas.filas);
        salida.push({ idx: i, name: t.name || '', label: t.label || '', cols: cols, filas: leidas.filas, coords: leidas.coords || [], vals: leidas.vals || [] });
    }
    if (!salida.length) return null;
    // La tabla elegida por defecto es la que mas filas tiene (suele ser el
    // detalle); el resto quedan como pestañas.
    let el = 0, max = -1;
    salida.forEach((t, k) => { if (t.filas.length > max) { max = t.filas.length; el = k; } });
    RX_INF.diag = Object.assign({}, RX_INF.diag, { tablas: salida.length, tabla: salida[el].idx, tablaFilas: salida[el].filas.length });
    return { tablas: salida, filas: salida[el].filas, cols: salida[el].cols };
}
// Las columnas de item (Unidad) a veces llegan como id numerico: se traduce al
// eco de la flota para que la tabla se lea.
function rxInfCorrigeUnidades(cols, filas) {
    let iUni = -1;
    for (let k = 0; k < (cols || []).length; k++) {
        if (/^(UNIDAD|UNIDADES|ECO|VEHICULO|VEHICLE|IMM|NAME|NOMBRE|OBJECT|OBJETO)/.test(rxInfNombreCol(cols[k]))) { iUni = k; break; }
    }
    if (iUni < 0) return;
    const id2eco = {};
    (APP.unidades || []).forEach((u) => {
        if (!u || u.id == null) return;
        let info = null;
        try { info = parseUnitName(u); } catch (_) { info = null; }
        id2eco[String(u.id)] = (info && (info.eco || info.clave)) || u.nm || String(u.id);
    });
    (filas || []).forEach((f) => {
        const v = String(f[iUni] == null ? '' : f[iUni]);
        if (id2eco[v]) f[iUni] = id2eco[v];
    });
}
// Una llamada a exec_report. La lectura es SINCRONA: el resultado viene en la
// propia respuesta. Si la plataforma esta ocupada (1003) o rechaza el trozo
// por pesado (1004), se limpia y se reintenta; si aun asi falla, y el trozo
// abarca mas de un dia, se PARTE por la mitad y se pegan las dos mitades. Asi
// un intervalo grande nunca tira el informe entero.
async function rxInfEjecuta(tpl, o, desde, hasta, token, prof, def) {
    if (token && token.cancelado) return { filas: [], error: 'cancelado' };
    // Wialon: reportObjectId = item (unidad/geocerca) y reportObjectSecId =
    // subitem (conductor/remolque; 0 si no hay). El objeto trae `id` (item) y
    // `sec` (subitem).
    const objId = (o && o.id != null) ? o.id : tpl.rid;
    const secId = (o && o.sec != null) ? String(o.sec) : '0';
    let d = def || (o && o.def) || null;
    const enviado = {
        // La geocerca puede pertenecer a otro recurso; si se conoce, se usa.
        reportResourceId: (o && o.rid != null) ? o.rid : tpl.rid,
        reportTemplateId: d ? 0 : tpl.id,
        reportTemplate: d || null,
        reportObjectId: objId, reportObjectSecId: secId,
        interval: { from: desde, to: hasta, flags: 0 }
    };
    let err = '', probo7 = false;
    for (let i = 0; i < 3; i++) {
        if (token && token.cancelado) return { filas: [], error: 'cancelado' };
        try {
            await rxInfLimpiarInforme();
            const r = await remoteCall('report/exec_report', enviado);
            RX_INF.diag = { enviado: enviado, error: '', ok: true, cuando: Date.now() };
            // Las filas se piden aparte (ver rxInfLeeResultado).
            const leido = await rxInfLeeResultado(r, token);
            if (leido) {
                rxInfIntento(enviado, '', leido.filas);
                if (!leido.filas.length) rxInfLog('ejecutado sin filas', enviado);
                return { filas: leido.filas, cols: leido.cols, tablas: leido.tablas };
            }
            // Sin tablas: puede que la plataforma traiga las filas en linea.
            const n = rxInfExtrae(r);
            rxInfIntento(enviado, '', n.filas);
            if (!n.filas.length) rxInfLog('ejecutado sin filas', enviado);
            return {
                filas: n.filas, cols: n.cols,
                tablas: n.filas.length ? [{ idx: 0, name: '', label: '', cols: n.cols, filas: n.filas }] : []
            };
        } catch (e) {
            err = (e && e.message) || String(e);
            // code 7 = la plantilla pide un filtro que no se le manda (tipico de
            // una plantilla guardada sin el filtro de objeto): se reintenta con
            // una definicion propia que lo rellena con el objeto que se ejecuta.
            if (/code 7/.test(err) && !probo7 && typeof rxInfDefConObjeto === 'function' && RX_INF._datos) {
                probo7 = true;
                const def7 = rxInfDefConObjeto(RX_INF._datos, tpl.id, { id: objId, esZona: !!(o && o.esZona) }, null, d);
                if (def7) {
                    d = def7;
                    enviado.reportTemplateId = 0;
                    enviado.reportTemplate = def7;
                    await rxInfEspera(300);
                    continue;
                }
            }
            if (!/code (1003|1004|4)\b/.test(err) || i === 1) break;
            await rxInfEspera(700 * (i + 1));
        }
    }
    rxInfLog('error', enviado, err);
    rxInfIntento(enviado, err, 0);
    RX_INF.diag = { enviado: enviado, error: err, ok: false, cuando: Date.now() };
    // Particion adaptativa: el trozo abarcaba de mas, se parte en dos.
    if (/1004/.test(err) && (hasta - desde) > 86400 && (prof || 0) < 4) {
        const medio = desde + Math.floor((hasta - desde) / 2);
        const a = await rxInfEjecuta(tpl, o, desde, medio, token, (prof || 0) + 1, d);
        if (token && token.cancelado) return { filas: (a.filas || []), cols: a.cols, error: 'cancelado' };
        const b = await rxInfEjecuta(tpl, o, medio + 1, hasta, token, (prof || 0) + 1, d);
        const filas = (a.filas || []).concat(b.filas || []);
        const errores = [a.error, b.error].filter(Boolean);
        return { filas: filas, cols: (a.cols && a.cols.length ? a.cols : b.cols), error: errores.length ? errores[0] : '' };
    }
    return { filas: [], error: err };
}
// Modelos de objeto que puede esperar la plantilla. La plataforma no siempre
// dice sobre que item se ejecuta, asi que se listan los candidatos y se prueba
// cual ACEPTA la plataforma (code 0). OJO: code 0 con cero filas es un modelo
// VALIDO sin datos; code 4/7 es un modelo invalido. No hay que confundirlos.
//   1) las geocercas marcadas (recurso dueño + id de zona)
//   2) el recurso de la plantilla sin secundario
//   3) los items guardados en los filtros de la plantilla (units)
//   4) una geocerca de la plataforma (para detectar el modelo por geocerca)
//   5) la primera unidad de la flota
// ── Filtros de la plantilla ─────────────────────────────────────────────
// De los parametros guardados, unos son FILTROS (units, geozones, drivers...)
// y otros son solo FORMATO/CALCULO de la plataforma (address_format,
// time_format, us_units, averaging...). Los segundos no se ensenan: no filtran
// nada y solo confunden.
const RX_INF_AJUSTE = /^(address_format|time_format|date_format|us_units|units_format|measure_units|volume_units|distance_units|fuel_units|speed_format|currency|language|locale|time_zone|timezone|averaging|geofence_exit_msg|geofence_enter_msg|speed_limit|parking|motionless)$/i;
// Claves que se ofrecen como filtros: las que admite la tabla (filter_order)
// mas las que ya vienen guardadas y no son ajuste.
function rxInfFiltrosDe(info) {
    const out = [], vistos = {};
    const meter = (k) => {
        const s = String(k == null ? '' : k).trim();
        if (!s || vistos[s] || RX_INF_AJUSTE.test(s)) return;
        vistos[s] = 1;
        out.push(s);
    };
    (info && info.tablas ? info.tablas : []).forEach((tb) => (tb.filtros || []).forEach(meter));
    (info && info.params ? info.params : []).forEach((p) => meter(p && p.k));
    return out;
}
// Ajustes de formato y calculo que la plantilla trae guardados (address_format,
// time_format, us_units, averaging...). No filtran, pero cambian lo que se ve
// (direcciones, horas, unidades de medida): son "variables" de la plantilla y
// el operador las puede cambiar sin tocar la plataforma.
function rxInfAjustesDe(info) {
    const out = [], vistos = {};
    (info && info.params ? info.params : []).forEach((p) => {
        const k = String((p && p.k) || '').trim();
        if (!k || vistos[k] || !RX_INF_AJUSTE.test(k)) return;
        vistos[k] = 1;
        out.push(k);
    });
    return out;
}
// Nombres internos de las tablas de la plantilla (las que se pueden elegir).
function rxInfTablasDe(info) {
    return ((info && info.tablas) ? info.tablas : []).filter((t) => t && t.n)
        .map((t) => ({ n: t.n, l: t.l || t.n }));
}
// Definicion propia con SOLO las tablas elegidas (por nombre interno). Si no
// hay seleccion, o se elige todo, devuelve la misma definicion (o null).
function rxInfDefTablasSel(def, datos, tplId, nombres) {
    const sel = Object.keys(nombres || {}).filter((k) => nombres[k]);
    if (!sel.length) return def || null;
    try {
        let base = def;
        if (!base) {
            const lista = Array.isArray(datos) ? datos : (datos && Array.isArray(datos.items) ? datos.items : []);
            const t = lista.filter((x) => x && String(x.id) === String(tplId))[0] || lista[0];
            if (!t || !Array.isArray(t.tbl) || !t.tbl.length) return null;
            base = JSON.parse(JSON.stringify(t));
            base.id = 0;
            rxInfDefSinBind(base);
        } else {
            base = JSON.parse(JSON.stringify(base));
        }
        const todas = (base.tbl || []).length;
        base.tbl = (base.tbl || []).filter((tb) => sel.indexOf(tb.n) >= 0);
        if (!base.tbl.length || (base.tbl.length === todas && !def)) return def || null;
        return base;
    } catch (_) { return def || null; }
}
// Precarga los items que necesitan los filtros de la plantilla (grupos,
// conductores, remolques) para poder resolver sus NOMBRES a id. Se llama una
// vez al leer la declaracion; sin esto, esos filtros solo admitirian ids.
async function rxInfPrecargaItems(info) {
    const keys = rxInfFiltrosDe(info);
    const want = {};
    keys.forEach((k) => {
        const n = norm(k);
        if (/GROUP|GRUPO/.test(n)) want.avl_unit_group = 1;
        else if (/DRIVER|CONDUCTOR|PILOTO|OPERADOR/.test(n)) want.avl_driver = 1;
        else if (/TRAILER|REMOLQUE/.test(n)) want.avl_trailer = 1;
    });
    for (const t of Object.keys(want)) {
        if (!_rxInfItems[t] || !Object.keys(_rxInfItems[t]).length) {
            try { await rxInfItemsTipo(t, false); } catch (_) { /* noop */ }
        }
    }
}
// Valor actual de un filtro: lo que tecleo el operador o lo que trae guardado
// la plantilla.
function rxInfFiltroValor(info, k) {
    if (RX_INF.filtros && RX_INF.filtros[k] != null) return String(RX_INF.filtros[k]);
    const p = (info && info.params ? info.params : []).filter((x) => x && x.k === k)[0];
    return p ? String(p.v == null ? '' : p.v) : '';
}
// Acepta ids o NOMBRES (el operador escribe "CDOS.4286" o "105" y se resuelve
// al id). Los ecos pueden ser numericos, asi que se prueba primero el nombre y
// solo despues se toma como id.
function rxInfFiltroResuelve(k, v) {
    // Los ajustes (us_units, address_format...) son valores, no items.
    if (RX_INF_AJUSTE.test(String(k || ''))) return String(v == null ? '' : v).trim();
    const partes = String(v == null ? '' : v).split(/[,;]+/).map((x) => x.trim()).filter(Boolean);
    const ids = partes.map((x) => {
        const n = norm(x);
        if (/unit|unidad/i.test(k) && !/group|grupo/i.test(k)) {
            for (const u of (APP.unidades || [])) {
                let i = null;
                try { i = parseUnitName(u); } catch (_) { i = null; }
                const eco = (i && (i.eco || i.clave)) || u.nm || '';
                if (eco && norm(eco) === n) return String(u.id);
            }
        }
        if (/geozon|geofence|zona/i.test(k)) {
            for (const z of (APP.zonas || [])) {
                if (norm(rxGeoInfNombre(z)) === n) return String(z.id);
            }
        }
        if (/group|grupo/i.test(k)) {
            const c = _rxInfItems['avl_unit_group'];
            if (c && c[n]) return c[n];
        }
        if (/driver|conductor|piloto|operador/i.test(k)) {
            const c = _rxInfItems['avl_driver'];
            if (c && c[n]) return c[n];
        }
        if (/trailer|remolque/i.test(k)) {
            const c = _rxInfItems['avl_trailer'];
            if (c && c[n]) return c[n];
        }
        return x;
    }).filter(Boolean);
    return ids.join(',');
}
// Filtros efectivos (resueltos a ids) de la pantalla.
function rxInfFiltrosEfectivos() {
    const out = {};
    Object.keys(RX_INF.filtros || {}).forEach((k) => {
        const v = String(RX_INF.filtros[k] == null ? '' : RX_INF.filtros[k]).trim();
        if (!v) return;
        out[k] = rxInfFiltroResuelve(k, v);
    });
    return out;
}
// Pista para el campo de un filtro: que se puede escribir.
function rxInfFiltroPista(k) {
    const n = norm(k);
    if (/UNIT|UNIDAD/.test(n) && !/GROUP|GRUPO/.test(n)) return 'eco o id de unidad';
    if (/GEOZON|GEOFENCE|ZONA/.test(n)) return 'nombre o id de geocerca';
    if (/DRIVER|CONDUCTOR|PILOTO|OPERADOR/.test(n)) return 'nombre o id de conductor';
    if (/TRAILER|REMOLQUE/.test(n)) return 'id o nombre de remolque';
    if (/GROUP|GRUPO/.test(n)) return 'nombre o id de grupo';
    if (/ROUTE|RUTA/.test(n)) return 'id de ruta';
    if (/FECHA|DATE|TIME|HORA/.test(n)) return 'fecha (AAAA-MM-DD)';
    if (/MIN|DURACION|HORA/.test(n)) return 'minutos';
    return 'id o valor';
}
// Filtros por plantilla, persistidos: el operador no tiene que volver a
// teclearlos cada vez que abre el informe.
function rxInfFiltrosGuardados() {
    try {
        if (typeof readJSON !== 'function' || !LS || !LS.infplantfilt) return {};
        const g = readJSON(LS.infplantfilt, {});
        return (g && typeof g === 'object') ? g : {};
    } catch (_) { return {}; }
}
function rxInfFiltrosGuardar() {
    try {
        if (typeof writeJSON !== 'function' || !LS || !LS.infplantfilt) return;
        const k = rxInfClave(RX_INF.tpl);
        if (!k) return;
        const g = rxInfFiltrosGuardados();
        const limpio = {};
        Object.keys(RX_INF.filtros || {}).forEach((x) => {
            if (String((RX_INF.filtros || {})[x] || '').trim()) limpio[x] = RX_INF.filtros[x];
        });
        if (Object.keys(limpio).length) g[k] = limpio; else delete g[k];
        writeJSON(LS.infplantfilt, g);
    } catch (_) { /* sin storage */ }
}
function rxInfFiltrosCargar() {
    const g = rxInfFiltrosGuardados();
    const k = rxInfClave(RX_INF.tpl);
    RX_INF.filtros = (k && g[k] && typeof g[k] === 'object') ? Object.assign({}, g[k]) : {};
}
// Las plantillas de Wialon pueden venir ATADAS a unidades concretas en su
// parametro de nivel (`p.bind.avl_unit`). Al construir una definicion propia
// para ejecutarla por OTRA unidad, ese bind hace que la plataforma responda
// "code 4": se quita de la copia.
function rxInfDefSinBind(def) {
    try {
        const p = JSON.parse(def.p || '{}') || {};
        delete p.bind;
        def.p = JSON.stringify(p);
    } catch (_) { def.p = '{}'; }
    return def;
}
// Definicion propia de la plantilla (reportTemplateId 0 + reportTemplate) con
// los filtros elegidos aplicados. Null si no hay filtros: entonces se usa la
// plantilla tal cual (con la definicion "sin filtros" como ultimo recurso).
function rxInfDefFiltros(datos, tplId, filtros) {
    if (!filtros || !Object.keys(filtros).length) return null;
    try {
        const lista = Array.isArray(datos) ? datos : (datos && Array.isArray(datos.items) ? datos.items : []);
        const t = lista.filter((x) => x && String(x.id) === String(tplId))[0] || lista[0];
        if (!t || !Array.isArray(t.tbl) || !t.tbl.length) return null;
        const def = JSON.parse(JSON.stringify(t));
        def.id = 0;
        rxInfDefSinBind(def);
        def.tbl.forEach((tb) => {
            let p = {};
            try { p = JSON.parse(tb.p || '{}') || {}; } catch (_) { p = {}; }
            Object.keys(filtros).forEach((k) => {
                const v = filtros[k];
                if (v == null || v === '') delete p[k];
                else p[k] = v;
            });
            tb.p = JSON.stringify(p);
        });
        return rxInfDefSana(def);
    } catch (_) { return null; }
}
// Definicion propia de la plantilla (reportTemplateId 0 + reportTemplate) con
// los filtros de unidad/objeto quitados. Es lo que hace el operador en la
// plataforma cuando el informe guardado viene atado a una unidad concreta que
// no tiene datos: la plantilla se ejecuta "para todo". Devuelve null si no se
// puede construir.
function rxInfDefSinUnidades(datos, tplId) {
    try {
        const lista = Array.isArray(datos) ? datos : (datos && Array.isArray(datos.items) ? datos.items : []);
        const t = lista.filter((x) => x && String(x.id) === String(tplId))[0] || lista[0];
        if (!t || !Array.isArray(t.tbl) || !t.tbl.length) return null;
        const def = JSON.parse(JSON.stringify(t));
        def.id = 0;
        rxInfDefSinBind(def);
        def.tbl.forEach((tb) => {
            let p = {};
            try { p = JSON.parse(tb.p || '{}') || {}; } catch (_) { p = {}; }
            Object.keys(p).forEach((k) => {
                if (/^(units?|unidades|objects?|objetos|unit_groups?|groups?)$/i.test(k)) delete p[k];
            });
            tb.p = JSON.stringify(p);
        });
        return rxInfDefSana(def);
    } catch (_) { return null; }
}
// Un ajuste guardado con un numero grande (un id de objeto) suele ser un error
// de guardado de la plantilla -- p. ej. geofence_exit_msg:"1820" -- y hace que
// la plataforma rechace la ejecucion con code 7. Se quita al construir la
// definicion propia.
function rxInfDefSana(def) {
    if (!def || !Array.isArray(def.tbl)) return def;
    def.tbl.forEach((tb) => {
        // report/get_report_data devuelve c/cl/cp como "" en las tablas sin
        // columnas (geofences, stats...); al reenviarlas la plataforma espera
        // JSON valido, no texto vacio.
        ['c', 'cl', 'cp', 's', 'sl', 'sp'].forEach((f) => { if (tb[f] === '') tb[f] = '[]'; });
        let p = {};
        try { p = JSON.parse(tb.p || '{}') || {}; } catch (_) { p = {}; }
        Object.keys(p).forEach((k) => {
            // Solo los ajustes de tipo mensaje de geocerca guardan a veces un
            // id de objeto por error (address_format, time_format... no).
            if (/geofence_(exit|enter)_msg/i.test(k) && /^\d+$/.test(String(p[k])) && Number(p[k]) > 1) delete p[k];
        });
        tb.p = JSON.stringify(p);
    });
    return def;
}
// Definicion propia que RELLENA el filtro de objeto que la plantilla declara
// (units, geozones, unit_groups, drivers, trailers, routes...) con el objeto
// que se esta ejecutando. Es el remedio del "code 7": una plantilla guardada
// sin ese filtro lo exige y no se le estaba mandando.
function rxInfDefConObjeto(datos, tplId, o, extra, base) {
    try {
        let def;
        if (base && Array.isArray(base.tbl) && base.tbl.length) {
            // Sobre la definicion que ya venia (p. ej. la de "sin filtros"):
            // reconstruirla desde cero perdia esos ajustes y volvia a meter
            // el id equivocado.
            def = JSON.parse(JSON.stringify(base));
        } else {
            const lista = Array.isArray(datos) ? datos : (datos && Array.isArray(datos.items) ? datos.items : []);
            const t = lista.filter((x) => x && String(x.id) === String(tplId))[0] || lista[0];
            if (!t || !Array.isArray(t.tbl) || !t.tbl.length) return null;
            def = JSON.parse(JSON.stringify(t));
            def.id = 0;
            rxInfDefSinBind(def);
        }
        const id = String((o && o.id != null) ? o.id : '');
        const esZona = !!(o && o.esZona);
        def.tbl.forEach((tb) => {
            let p = {};
            try { p = JSON.parse(tb.p || '{}') || {}; } catch (_) { p = {}; }
            Object.keys(p).forEach((k) => {
                // Los ajustes NO son filtros: geofence_exit_msg no es un filtro
                // de geocerca aunque su nombre lleve "geofence".
                if (RX_INF_AJUSTE.test(k)) {
                    // Un ajuste que guarda el id del objeto es un error de
                    // guardado (geofence_exit_msg:"1820"); los formatos
                    // numericos legitimas (address_format:"1255") se conservan.
                    if (String(p[k]) === id || (/geofence_(exit|enter)_msg/i.test(k) && /^\d+$/.test(String(p[k])) && Number(p[k]) > 1)) { delete p[k]; }
                    return;
                }
                const n = norm(k);
                if (!id) return;
                const esUnidad = /^(UNITS?|UNIDADES?)$/.test(n);
                const esZonaKey = /(GEOZON|GEOFENCE|^ZONAS?|^ZONES?)/.test(n);
                // El objeto decide: una geocerca rellena su filtro y NO el de
                // unidades (meter el id de la geocerca en "units" es justo el
                // "code 7"), y una unidad al reves.
                if (esZonaKey) { if (esZona) p[k] = id; else delete p[k]; }
                else if (esUnidad) { if (esZona) delete p[k]; else p[k] = id; }
            });
            if (extra) Object.keys(extra).forEach((k) => { if (extra[k] == null || extra[k] === '') delete p[k]; else p[k] = extra[k]; });
            tb.p = JSON.stringify(p);
        });
        return def;
    } catch (_) { return null; }
}
// Definicion propia con SOLO las tablas pedidas (por nombre interno). Sirve
// para ejecutar una plantilla pesada (viajes + paradas + chart + stats) con
// unicamente la tabla que interesa: en combustible, `unit_thefts` (Descargas).
// Sin esto la plataforma calcula todo el informe por unidad (lento) y la tabla
// activa acababa siendo la de consumo por viajes.
function rxInfDefSoloTablas(datos, tplId, nombres) {
    try {
        const lista = Array.isArray(datos) ? datos : (datos && Array.isArray(datos.items) ? datos.items : []);
        const t = lista.filter((x) => x && String(x.id) === String(tplId))[0] || lista[0];
        if (!t || !Array.isArray(t.tbl) || !t.tbl.length) return null;
        const keep = (nombres && nombres.length) ? nombres : ['unit_thefts'];
        const def = JSON.parse(JSON.stringify(t));
        def.id = 0;
        rxInfDefSinBind(def);
        def.tbl = def.tbl.filter((tb) => keep.indexOf(tb.n) >= 0);
        // La tabla de descargas queda con el filtro de sensor en TODOS los
        // sensores de combustible de la unidad (una fila por sensor), no en el
        // grupo "*TOTAL*" que traia la plantilla guardada. Asi una unidad con 3
        // sensores los mide los 3.
        def.tbl.forEach((tb) => {
            if (!/theft|descarg/i.test(String(tb.n || '') + ' ' + String(tb.l || ''))) return;
            let p = {};
            try { p = JSON.parse(tb.p || '{}') || {}; } catch (_) { p = {}; }
            delete p.custom_sensor_name;
            p.sensor_name = '*';
            tb.p = JSON.stringify(p);
        });
        return def.tbl.length ? rxInfDefSana(def) : null;
    } catch (_) { return null; }
}
function rxInfCandidatos(tpl, info, datos, defBase) {
    const out = [];
    const visto = {};
    // `item` es el reportObjectId (unidad/geocerca) y `sec` el reportObjectSecId
    // (conductor/remolque; '0' si no hay).
    const meter = (item, sec, eco, esZona, def, rid) => {
        if (item == null) return;
        const k = String(item) + '|' + String(sec) + (def ? '|d' : '') + '|' + (rid == null ? '' : rid);
        if (visto[k]) return;
        visto[k] = 1;
        out.push({ id: String(item), sec: String(sec == null ? '0' : sec), eco: eco || '', esZona: !!esZona, def: def || null, rid: (rid == null ? null : rid) });
    };
    const zs = rxInfZonasPlataforma();
    const mkZona = (z, def) => meter(z.id, '0', z.eco + (def ? ' (sin filtro)' : ''), true, def);
    const marcadas = (RX_INF.zonas || []);
    // Un informe de geocercas solo vale con geocercas que el recurso de la
    // plantilla tenga: usar la de otro recurso da code 4/7. Si el recurso
    // tiene propias, se usan esas.
    const propiasZ = zs.filter((z) => z.rid != null && String(z.rid) === String(tpl.rid));
    let usar = propiasZ.length ? propiasZ : zs;
    if (zs.length && marcadas.length) {
        const set = {};
        marcadas.forEach((z) => { set[norm(z)] = 1; });
        const f = zs.filter((o) => set[norm(o.eco)]);
        if (f.length) usar = f;
    }
    const prueba = usar.slice(0, marcadas.length ? 2 : 1);
    // 1) Las geocercas a ejecutar (marcadas o las primeras de la plataforma).
    prueba.forEach((z) => mkZona(z, null));
    // 2) El recurso de la plantilla sin secundario: el informe entero.
    meter(tpl.rid, '0', 'informe');
    // 3) Los items guardados en los filtros de la plantilla (lo normal:
    //    "units" con el id de una unidad).
    const items = [];
    (info && info.params ? info.params : []).forEach((p) => {
        if (!/unit|unidad|object|obj|group|grupo/i.test(String((p && p.k) || ''))) return;
        String(p && p.v != null ? p.v : '').split(/[,;\s]+/).forEach((v) => {
            if (/^\d+$/.test(v) && v !== '0' && items.indexOf(v) < 0) items.push(v);
        });
    });
    items.slice(0, 2).forEach((v) => meter(v, '0', 'plantilla units'));
    // 4) La primera unidad de la flota.
    const us = rxInfUnidades(0);
    if (us.length) meter(us[0].id, '0', us[0].eco);
    // 5) Item + geocerca: la unidad que pisa la zona (unidad con remolque/zona).
    const unidadesPrueba = items.slice(0, 1).concat(us.length ? [us[0].id] : []);
    unidadesPrueba.slice(0, 2).forEach((uid) => prueba.forEach((z) => meter(uid, z.id, z.eco + ' + u' + uid)));
    // 6) La plantilla SIN sus filtros guardados (definicion propia). Es la
    //    carta que hace que un informe atado a una unidad sin datos vuelva a
    //    traer lo de todas.
    const def = defBase || rxInfDefSinUnidades(datos, tpl.id);
    if (def) {
        prueba.forEach((z) => mkZona(z, def));
        meter(tpl.rid, '0', 'informe (sin filtro)', false, def);
    }
    // Un informe de geocercas se puede direccionar de varias formas y no todas
    // valen en todas las versiones: la geocerca como objeto (lo normal), el
    // recurso como objeto con la geocerca de secundario, o 0 + geocerca. Se
    // prueban todas y gana la que la plataforma acepte.
    if (info && info.esGeo) {
        const zz = (usar.length ? usar : zs).slice(0, 3);
        zz.forEach((z) => {
            meter(tpl.rid, z.id, 'recurso + ' + z.eco, false);
            meter('0', z.id, 'geocerca secundaria ' + z.eco, true);
            // Si la geocerca es de OTRO recurso, se ejecuta con ESE recurso y
            // la plantilla propia (inline).
            if (z.rid != null && String(z.rid) !== String(tpl.rid) && def) {
                meter(z.id, '0', z.eco + ' (recurso ' + z.rid + ')', true, def, z.rid);
            }
        });
    }
    // El tipo que DECLARA la plantilla manda: probar primero geocercas en un
    // informe de unidades (o al reves) gasta peticiones y llena la traza de
    // "code 4/7" que despistan. Solo se reordena: no se quita ninguno.
    if (info && !info.esGeo) {
        const resto = [], zonas = [];
        out.forEach((c) => (c.esZona ? zonas : resto).push(c));
        return resto.concat(zonas);
    }
    return out;
}
// Devuelve la lista de objetos con la que ejecutar el informe. Prueba los
// candidatos con una ventana corta y se queda con el MODELO que trae filas
// (y, si ninguno trae, con el primero ACEPTADO por la plataforma: code 0 con
// cero filas es valido; code 4/7 es un modelo invalido).
async function rxInfModelo(tpl, info, datos, desde, hasta, token, defBase) {
    RX_INF._datos = datos;
    const cands = rxInfCandidatos(tpl, info, datos, defBase);
    const h = hasta, d = Math.max(desde, hasta - (RX_INF_DIAS_TROZO * 86400));
    let primeroOk = null, conFilas = null;
    for (const c of cands) {
        if (token && token.cancelado) break;
        const r = await rxInfEjecuta(tpl, c, d, h, token, 0, c.def);
        const n = (r.filas || []).length;
        rxInfLog('modelo ' + (c.eco || (c.rid + '/' + c.id)) + ' -> ' +
            (r.error ? rxInfExplicaError(r.error) : (n + ' fila(s)')),
            { reportObjectId: c.rid, reportObjectSecId: c.id, reportTemplateId: c.def ? 0 : tpl.id }, r.error || '');
        if (!r.error) {
            if (!primeroOk) primeroOk = c;
            if (n && !conFilas) conFilas = c;
        }
    }
    const elegido = conFilas || primeroOk || cands[0];
    if (!elegido) return [{ rid: tpl.rid, id: '0', eco: '' }];
    // Modelo por geocerca: se ejecuta por TODAS las geocercas a usar.
    if (elegido.esZona) {
        let zs = rxInfZonasPlataforma();
        const propiasZ = zs.filter((z) => z.rid != null && String(z.rid) === String(tpl.rid));
        if (propiasZ.length) zs = propiasZ;
        const marcadas = (RX_INF.zonas || []);
        if (marcadas.length) {
            const set = {};
            marcadas.forEach((z) => { set[norm(z)] = 1; });
            const f = zs.filter((o) => set[norm(o.eco)]);
            if (f.length) zs = f;
        }
        if (zs.length > RX_INF_MAX_OBJETOS) zs = zs.slice(0, RX_INF_MAX_OBJETOS);
        if (!zs.length) zs = [elegido];
        zs.forEach((z) => { z.def = elegido.def || null; });
        rxInfLog('modelo por geocerca: ' + zs.length + ' geocerca(s)', { reportObjectId: tpl.rid, reportObjectSecId: 'varias' }, '');
        return zs;
    }
    if (elegido.def) elegido.eco = (elegido.eco || 'informe') + ' (sin filtro)';
    rxInfLog('modelo por item: ' + (elegido.eco || (elegido.rid + '/' + elegido.id)),
        { reportObjectId: elegido.rid, reportObjectSecId: elegido.id }, '');
    return [elegido];
}
// Pega las tablas de un trozo en el acumulado del informe (por indice).
function rxInfAcumulaTablas(acum, tablas) {
    (tablas || []).forEach((t) => {
        if (!t) return;
        let g = null;
        for (const x of acum) if (x.idx === t.idx) { g = x; break; }
        if (!g) { g = { idx: t.idx, name: t.name || '', label: t.label || '', cols: t.cols || [], filas: [] }; acum.push(g); }
        if ((!g.cols || !g.cols.length) && t.cols && t.cols.length) g.cols = t.cols;
        for (const f of (t.filas || [])) g.filas.push(f);
    });
}
// ── Ejecucion por trozos ────────────────────────────────────────────────
// Ejecuta la plantilla por objeto y por trozos de periodo, y pega los
// resultados. Objeto x trozo, de uno en uno y cacheado: ninguna peticion crece
// (de ahi que ninguna reviente con el limite de tiempo) y repetir el informe
// no vuelve a preguntar lo mismo.
//   onProg(hechos, total, filas, eco)
async function rxInfCorre(tpl, desde, hasta, unidades, onProg, token, forzar, defFijo) {
    const t0 = Date.now();
    RX_INF.intentos = [];
    rxInfCacheCargar();
    const trozos = rxGeoInfTrozos(desde, hasta, RX_INF_DIAS_TROZO * 86400).slice(0, RX_INF_MAX_TROZOS);
    let objs, modo, recortado = false;
    if (unidades && unidades.length) {
        objs = unidades.map((u) => ({ id: String(u.id), sec: '0', eco: u.eco }));
        modo = 'seleccion';
        // Antes la seleccion ignoraba los filtros y las tablas elegidas: solo
        // se respetaba la definicion fija del combustible.
        let defSel = defFijo || null;
        const fe = rxInfFiltrosEfectivos();
        const hayTablas = Object.keys(RX_INF.tablasSel || {}).some((k) => RX_INF.tablasSel[k]);
        if (!defSel && tpl && tpl.id != null && !rxFuelEsTpl(tpl)) {
            // Los datos de la plantilla se leen siempre (barato): ademas de los
            // filtros/tablas, son lo que necesita el reintento del "code 7".
            const datosSel = await rxInfDatosPlantilla(tpl);
            RX_INF._datos = datosSel;
            if (Object.keys(fe).length || hayTablas) {
                defSel = rxInfDefFiltros(datosSel, tpl.id, fe);
                defSel = rxInfDefTablasSel(defSel, datosSel, tpl.id, RX_INF.tablasSel);
            }
        }
        if (defSel) objs.forEach((o) => { o.def = defSel; });
    } else {
        const datos = await rxInfDatosPlantilla(tpl);
        RX_INF._datos = datos;
        const info = rxInfPlantillaInfo(datos, tpl.id);
        // `forzar` = 'flota' obliga el modelo por unidad. Es lo correcto para
        // las plantillas de combustible (su tabla de nivel es por unidad), que
        // a veces se confundian con geocercas solo por el nombre.
        const esGeo = (forzar === 'flota') ? false : (info ? info.esGeo : (rxInfPista(tpl) === 'geocercas'));
        // Filtros elegidos por el operador (units, geozones...): van como
        // definicion propia para TODOS los objetos.
        let defBase = defFijo || rxInfDefFiltros(datos, tpl.id, rxInfFiltrosEfectivos());
        // Al forzar flota se quitan los filtros de unidad/objeto guardados: el
        // informe se ejecuta unidad por unidad y un filtro atado a otra unidad
        // solo provoca errores.
        if (!defBase && forzar === 'flota') defBase = rxInfDefSinUnidades(datos, tpl.id);
        // Tablas elegidas por el operador: la plataforma solo calcula esas.
        if (!defFijo && !rxFuelEsTpl(tpl)) defBase = rxInfDefTablasSel(defBase, datos, tpl.id, RX_INF.tablasSel);
        if (esGeo) {
            objs = await rxInfModelo(tpl, info, datos, desde, hasta, token, defBase);
            modo = 'geocercas';
        } else {
            // Plantillas atadas a un tipo que NO es unidad (grupos, conductores,
            // remolques): se ejecutan por sus objetos; si el recurso no los
            // expone, se cae a la flota para no quedarse sin datos.
            const tipo = (info && info.tipoObj) || '';
            const especiales = await rxInfObjetosTipo(tipo, tpl.rid);
            if (especiales && especiales.length) {
                objs = especiales.slice(0, RX_INF_MAX_OBJETOS).map((o) => ({ id: o.id, sec: '0', eco: o.eco }));
                modo = 'tipo';
            } else {
                objs = rxInfUnidades(desde).map((u) => ({ id: u.id, sec: '0', eco: u.eco }));
                if (!objs.length) objs = [{ id: tpl.rid, sec: '0', eco: '' }];
                modo = 'flota';
            }
        }
        if (defBase) objs.forEach((o) => { o.def = defBase; });
    }
    const trabajos = [];
    for (const o of objs) {
        for (const t of trozos) trabajos.push({ obj: o, desde: t[0], hasta: t[1] });
    }
    const total = trabajos.length;
    const filas = [];
    const errores = [];
    const acumTablas = [];   // una entrada por tabla de la plantilla
    let cols = [];
    let hechos = 0, fallos = 0, cacheados = 0, lleno = false, idx = 0;
    let bloqueado = false;   // la plataforma rechaza en bloque
    // Si la plataforma rechaza el mismo error varios trozos seguidos, no se
    // sigue arrastrando el mismo fallo 40 veces: se para y se explica.
    let seguidos = 0, ultimoErr = '';
    const MAX_SEGUIDOS = 3;
    const obrero = async () => {
        while (true) {
            if (lleno || (token && token.cancelado)) return;
            const w = trabajos[idx++];
            if (!w) return;
            const k = rxInfCacheKey(tpl, w.obj, w.desde, w.hasta);
            const enCache = _rxInfCache[k];
            if (enCache) {
                cacheados++;
                if (enCache.c) cols = enCache.c;
                rxInfAcumulaTablas(acumTablas, enCache.t || [{ idx: 0, name: '', label: '', cols: enCache.c || cols, filas: enCache.f || [] }]);
                for (const f of enCache.f) filas.push(f);
            } else {
                const r = await rxInfEjecuta(tpl, w.obj, w.desde, w.hasta, token, 0, w.obj.def);
                if (r.error && r.error !== 'cancelado') {
                    fallos++;
                    if (errores.length < 5) errores.push((w.obj.eco ? (w.obj.eco + ': ') : '') + rxInfExplicaError(r.error));
                    if (r.error === ultimoErr) seguidos++; else { seguidos = 1; ultimoErr = r.error; }
                    if (seguidos >= MAX_SEGUIDOS) { bloqueado = true; return; }
                } else {
                    seguidos = 0;
                    if (r.cols && r.cols.length && !cols.length) cols = r.cols;
                    const n = r.filas || [];
                    rxInfAcumulaTablas(acumTablas, r.tablas);
                    for (const f of n) filas.push(f);
                    if (filas.length < RX_INF_MAX_FILAS) rxInfCachePoner(k, { c: cols, f: n, t: r.tablas || [] });
                    else lleno = true;
                }
            }
            hechos++;
            if (filas.length > RX_INF_MAX_FILAS) lleno = true;
            if (onProg) onProg(hechos, total, filas.length, w.obj.eco);
            await (typeof rxGeoInfYield === 'function' ? rxGeoInfYield() : new Promise((x) => setTimeout(x, 0)));
        }
    };
    const n = Math.max(1, Math.min(RX_INF_CONC, total || 1));
    const tareas = [];
    for (let i = 0; i < n; i++) tareas.push(obrero());
    await Promise.all(tareas);
    rxInfCacheGuardar(true);
    // La tabla activa es la que mas filas tiene (suele ser el detalle); las
    // demas quedan como pestanas.
    let activa = null;
    acumTablas.forEach((t) => { if (!activa || t.filas.length > activa.filas.length) activa = t; });
    return {
        cols: (activa && activa.cols.length) ? activa.cols : cols,
        filas: activa ? activa.filas : filas,
        tablas: acumTablas,
        trozos: trozos.length, hechos: hechos,
        objetos: objs.length, asked: total, alcance: modo, recortado: recortado,
        fallos: fallos, errores: errores, cacheados: cacheados, lleno: lleno,
        bloqueado: bloqueado,
        cancelado: !!(token && token.cancelado), ms: Date.now() - t0
    };
}
// ── Dato extra: conductor de cada unidad ────────────────────────────────
// La plantilla no siempre trae el conductor. Cuando no lo trae, se puede
// anadir preguntando a la plataforma por las asignaciones unidad-conductor.
// Es un dato de HOY (el ultimo asignado), no historico: sirve como contexto.
let _rxInfCond = null, _rxInfCondRid = null;
function rxInfEcoAId() {
    const m = {};
    (APP.unidades || []).forEach((u) => {
        if (!u || u.id == null) return;
        let i = null;
        try { i = parseUnitName(u); } catch (_) { i = null; }
        const eco = (i && (i.eco || i.clave)) || u.nm;
        if (eco) m[norm(eco)] = String(u.id);
    });
    return m;
}
async function rxInfCargaConductores(rid) {
    if (_rxInfCond && _rxInfCondRid === rid) return _rxInfCond;
    const out = {};
    try {
        const r = await remoteCall('resource/get_unit_drivers', { itemId: rid, flags: 0 });
        const arr = Array.isArray(r) ? r : ((r && (r.items || r.drivers || r.uds)) || []);
        const lista = Array.isArray(arr) ? arr : Object.keys(arr || {}).map((k) => arr[k]);
        lista.forEach((x) => {
            if (!x) return;
            const u = (x.u != null) ? x.u : ((x.unitId != null) ? x.unitId : x.uid);
            const nm = x.n || x.nm || x.name || (x.d && (x.d.n || x.d.nm)) || '';
            if (u != null && nm) out[String(u)] = String(nm);
        });
    } catch (_) { /* servicio distinto o sin permiso: se queda vacio */ }
    _rxInfCond = out;
    _rxInfCondRid = rid;
    return out;
}
// ── Filtro por geocerca sobre las filas ─────────────────────────────────
// Geocerca de una fila: la columna que se dedujo o, si no la hay, cualquier
// celda cuyo texto coincide con una geocerca conocida.
function rxInfZonaDeFila(f, iZona) {
    if (iZona >= 0) {
        const v = f[iZona];
        return (v == null) ? '' : String(v).trim();
    }
    if (!f) return '';
    for (let i = 0; i < f.length; i++) {
        const v = f[i];
        if (v == null) continue;
        const t = norm(v);
        if (!t || t.length < 3) continue;
        for (const z of (APP.zonas || [])) {
            const nm = rxGeoInfNombre(z);
            if (nm && norm(nm) === t) return String(nm);
        }
    }
    return '';
}
// Geocercas ofrecidas para filtrar: primero las que aparecen en los
// resultados, despues las de la plataforma (las de Rondo no valen: no existen
// alli). Se filtran por texto, asi que nunca se pintan cientos de golpe.
function rxInfZonasDisponibles() {
    const out = [], vistas = {};
    const meter = (nm) => { if (nm && !vistas[norm(nm)]) { vistas[norm(nm)] = 1; out.push(nm); } };
    try {
        const cl = rxInfClasifica(RX_INF.cols || [], (RX_INF.filas || []).slice(0, 40));
        if (cl.iZona >= 0) {
            const vistos = {};
            for (const f of (RX_INF.filas || []).slice(0, 200)) {
                const v = String(f[cl.iZona] == null ? '' : f[cl.iZona]).trim();
                if (v && !vistos[v]) { vistos[v] = 1; meter(v); }
                if (out.length >= 20) break;
            }
        }
    } catch (_) { /* noop */ }
    const q = norm(RX_INF.zonaBusca || '');
    for (const z of (APP.zonas || [])) {
        const nm = rxGeoInfNombre(z);
        if (!nm) continue;
        let org = null;
        try { org = (typeof glocOrigen === 'function') ? glocOrigen(z) : null; } catch (_) { org = null; }
        if (org && org.id === 'app') continue;
        if (q && norm(nm).indexOf(q) < 0) continue;
        meter(nm);
        if (out.length >= 60) break;
    }
    return out;
}
// Columnas que la plantilla trae pero sin datos: normalmente es que le falta
// un filtro, y avisa de que el informe sale incompleto.
function rxInfColumnasVacias(cols, filas) {
    const out = [];
    for (let i = 0; i < (cols || []).length && i < 14; i++) {
        const conDatos = (filas || []).some((f) => f[i] != null && String(f[i]).trim() !== '' && String(f[i]).trim() !== '-');
        if (!conDatos) out.push(cols[i]);
    }
    return out;
}
// ── Mini-mapa del informe ───────────────────────────────────────────────
// Solo aparece si los datos se pueden situar: coordenadas en la propia
// plantilla (columnas de lat/lon) o una columna de geocerca que coincida con
// alguna de la plataforma (entonces se dibuja su contorno).
function rxInfCoords(cols) {
    const n = (cols || []).map(rxInfNombreCol);
    let iLat = -1, iLon = -1;
    n.forEach((c, i) => {
        if (iLat < 0 && /^(LAT|LATITUD|LATITUDE|LATIT)$/.test(c)) iLat = i;
        else if (iLon < 0 && /^(LON|LONG|LONGITUD|LONGITUDE|LNG)$/.test(c)) iLon = i;
    });
    return { iLat: iLat, iLon: iLon };
}
function rxInfZonaDeNombre(nombre) {
    const n = norm(nombre || '');
    if (!n) return null;
    for (const z of (APP.zonas || [])) {
        const nm = rxGeoInfNombre(z);
        if (nm && norm(nm) === n) return z;
    }
    return null;
}
// Datos para pintar: contornos de las geocercas que salen y puntos de las
// filas con coordenadas. Null si no hay nada que dibujar.
function rxInfMapaDatos(v) {
    // Convergencia con carnada: puntos con su radio real y su sospecha.
    if (RX_INF.tpl && RX_INF.tpl.carnada && typeof carnMapaDatos === 'function') return carnMapaDatos();
    const c = rxInfCoords(v.cols);
    const lineas = [];
    const marcas = [];
    if (v.iZona >= 0) {
        const vistas = {};
        for (const f of (v.filas || [])) {
            const nm = String(f[v.iZona] == null ? '' : f[v.iZona]).trim();
            if (!nm || vistas[nm]) continue;
            const z = rxInfZonaDeNombre(nm);
            if (!z) continue;
            vistas[nm] = 1;
            const an = rxGeoInfAnillo(z);
            if (an.length > 2) lineas.push({ pts: an, color: '#1565c0', width: 3, opacity: 0.9, glow: true });
            if (lineas.length >= 8) break;
        }
    }
    if (c.iLat >= 0 && c.iLon >= 0) {
        for (const f of (v.filas || [])) {
            if (marcas.length >= 400) break;
            const la = Number(f[c.iLat]), lo = Number(f[c.iLon]);
            if (!isFinite(la) || !isFinite(lo) || Math.abs(la) > 90 || Math.abs(lo) > 180) continue;
            marcas.push({
                lat: la, lon: lo, color: (v.iUni >= 0 && f[v.iUni]) ? '#e65100' : '#1565c0',
                radio: 4, txt: (v.iUni >= 0 ? String(f[v.iUni]) : '')
            });
        }
    }
    // Columna "Coordenadas" con el texto "lat, lon" (informes de combustible):
    // sin lat/lon sueltas tampoco se podia situar nada.
    if (!(c.iLat >= 0 && c.iLon >= 0)) {
        let iC = -1;
        const rxLL = /^\s*(-?\d{1,2}\.\d+)\s*,\s*(-?\d{1,3}\.\d+)\s*$/;
        for (let i = 0; i < (v.cols || []).length && iC < 0; i++) {
            if ((v.filas || []).slice(0, 20).some((f) => rxLL.test(String((f || [])[i] == null ? '' : f[i])))) iC = i;
        }
        if (iC >= 0) {
            for (const f of (v.filas || [])) {
                if (marcas.length >= 400) break;
                const m = String(f[iC] == null ? '' : f[iC]).match(rxLL);
                if (!m) continue;
                const la = +m[1], lo = +m[2];
                if (Math.abs(la) > 90 || Math.abs(lo) > 180) continue;
                marcas.push({ lat: la, lon: lo, color: (v.iUni >= 0 && f[v.iUni]) ? '#e65100' : '#1565c0', radio: 4, txt: (v.iUni >= 0 ? String(f[v.iUni]) : '') });
            }
        }
    }
    if (!lineas.length && !marcas.length) return null;
    return { lineas: lineas, marcas: marcas };
}
// El mapa del dialogo: se crea, se actualiza o se destruye segun haya datos.
let _rxInfMapa = null;
function rxInfPintaMapa(v) {
    const cont = byId('rgi-mapa');
    if (!cont) return;
    const d = rxInfMapaDatos(v);
    if (!d) {
        if (_rxInfMapa) { try { _rxInfMapa.destruir(); } catch (_) { /* noop */ } _rxInfMapa = null; }
        cont.style.display = 'none';
        cont.innerHTML = '';
        return;
    }
    cont.style.display = 'block';
    const leyenda = '<div class="rgi-mapa-ley">' + (d.leyenda ||
        ((d.lineas.length ? '<span><i style="background:#1565c0"></i>Geocerca</span>' : '') +
        (d.marcas.length ? '<span><i style="background:#e65100"></i>Unidad</span>' : ''))) +
        '<span class="muted">Mapa: OpenStreetMap</span></div>';
    if (d.lineas.length && d.marcas.length) {
        try {
            if (!_rxInfMapa) _rxInfMapa = rxMiniMapa(cont, d);
            else { _rxInfMapa.lineas = d.lineas; _rxInfMapa.marcas = d.marcas; }
            _rxInfMapa.encuadrar();
            // La leyenda va dentro del contenedor del mapa y se rehace cada vez.
            const vieja = cont.querySelector('.rgi-mapa-ley');
            if (vieja && vieja.parentNode) vieja.parentNode.removeChild(vieja);
            if (d.leyenda) cont.insertAdjacentHTML('beforeend', leyenda);
        } catch (e) {
            if (APP.unlocked) console.warn('[Rondo] mapa informes', e && e.message);
        }
    } else {
        if (_rxInfMapa) { try { _rxInfMapa.destruir(); } catch (_) { /* noop */ } _rxInfMapa = null; }
        cont.innerHTML = rxMiniMapaHTML(d, 680, 190) + leyenda;
    }
}
// Texto del mapa para el PDF (vacio si no hay nada que dibujar).
function rxInfMapaHTML(v, W, H) {
    const d = rxInfMapaDatos(v);
    if (!d) return '';
    return rxMiniMapaHTML(d, W || 660, H || 240);
}
// ── Orden, salidas y vista ──────────────────────────────────────────────
function rxInfOrdena(filas, orden, cols) {
    if (!orden || orden.col == null || orden.col < 0) return filas;
    const c = orden.col, dir = (orden.dir < 0) ? -1 : 1;
    return (filas || []).slice().sort((a, b) => {
        const va = a[c], vb = b[c];
        const na = rxInfNum(va), nb = rxInfNum(vb);
        if (na != null && nb != null) return (na - nb) * dir;
        const ta = norm(va), tb = norm(vb);
        if (ta === tb) return 0;
        return (ta < tb ? -1 : 1) * dir;
    });
}
// Un informe a la vez: la lectura y la ejecucion comparten hueco.
function rxInfIsBusy() { return !!RX_INF._buscando; }
function setRXInfBusy(v) { RX_INF._buscando = !!v; }
// CSV: se respeta el separador de la plataforma (coma) y se escapan las
// celdas, igual que el resto de exportaciones de Rondo.
function rxInfCSVTexto(cols, filas, extra) {
    const L = [];
    if (extra && extra.length) L.push(extra.map((x) => rxCsvCelda(x)).join(','));
    L.push((cols || []).map((c) => rxCsvCelda(c)).join(','));
    for (const f of (filas || [])) L.push((f || []).map((c) => rxCsvCelda(c)).join(','));
    return L.join('\n');
}
function rxInfNombreArchivo(tpl, vista, ext) {
    const nm = String((tpl && tpl.nombre) || 'informe').replace(/[^\w\-]+/g, '_').slice(0, 40);
    return 'rondo_' + nm + '_' + (vista === 'unidad' ? 'por_unidad' : 'filas') +
        '_' + new Date().toISOString().slice(0, 10) + ext;
}
function rxInfDescarga(txt, nombre, mime) {
    const a = makeEl('a', { href: URL.createObjectURL(new Blob(['\uFEFF' + txt], { type: mime })) });
    a.download = nombre;
    document.body.appendChild(a); a.click(); document.body.removeChild(a);
    try { URL.revokeObjectURL(a.href); } catch (_) { /* noop */ }
}
// Documento imprimible: cabecera, KPIs, tabla y minimapa. Reusa el maquetado
// del informe general para que el PDF salga igual de bonito.
function rxInfHTML(t) {
    // rxInfTabla (50-informe.js) espera las columnas y las filas como arrays y
    // YA monta <thead>/<tr>/<td>: aqui se le pasa el valor ya escapado.
    // El PDF lleva TODAS las columnas visibles: la vista previa muestra 14
    // por comodidad, pero recortar el documento ocultaba datos sin avisar.
    const cab = (t.cols || []).map((c) => esc(c));
    const filas = (t.filas || []).slice(0, 400).map((f) => {
        const out = [];
        for (let i = 0; i < cab.length; i++) {
            const v = f[i];
            out.push(esc(v == null ? '-' : String(v)));
        }
        return out;
    });
    const m = t.meta || {};
    const kpi = (n, s) => '<div class="kpi"><b>' + esc(String(n)) + '</b><span>' + esc(s) + '</span></div>';
    const mas = ((t.filas || []).length > 400)
        ? '<div class="callout">Se listan las primeras 400 filas; el CSV lleva todas.</div>' : '';
    // Muchas columnas: A4 horizontal y texto que pueda partirse. Sin esto la
    // tabla se sale del ancho del papel y el lado derecho se pierde al imprimir.
    const nCols = cab.length;
    const extra = nCols > 8
        ? '@page{size:A4 landscape;margin:9mm 7mm 11mm}' +
          'table{font-size:' + (nCols > 18 ? '7.2px' : (nCols > 12 ? '7.9px' : '8.6px')) + '}' +
          'th,td{padding:2.5px 3px;word-break:break-word;overflow-wrap:anywhere}' +
          'thead th{white-space:normal}'
        : '';
    return '<!doctype html><html lang="es"><head><meta charset="utf-8"><title>' +
        esc(t.titulo || 'Informe') + '</title><style>' + rxInfEstilo() + extra + '</style></head><body>' +
        rxInfCabecera('Rondo', t.titulo || 'Informe de la plataforma',
            esc(t.subtitulo || '') + '<br>Documento de solo lectura') +
        '<div class="kpis">' +
        kpi(m.filas, t.esFuel ? 'Perdidas' : 'Filas') + kpi(m.unidades, 'Unidades') +
        (t.esFuel ? '' : kpi(m.trozos, 'Trozos de 7 dias')) + kpi(m.objetos, 'Objetos') +
        kpi(Math.round((m.ms || 0) / 1000) + ' s', 'Calculo') +
        (m.fallos ? kpi(m.fallos, t.esFuel ? 'Con error' : 'Trozos con error') : '') +
        '</div>' +
        '<p class="resumen">' + esc(t.resumen || '') + '</p>' +
        (t.mapa ? '<h2 class="seccion">1. Mapa</h2>' + t.mapa : '') +
        '<h2 class="seccion">' + (t.mapa ? '2' : '1') + '. Tabla</h2>' + mas +
        rxInfTabla(cab, filas) +
        (t.incidenciasHtml ? '<div class="rx-inc-combined">' + t.incidenciasHtml + '</div>' : '') +
        rxInfPie() + '</body></html>';
}
// Datos ya calculados: todo lo que se pinta sale de aqui, y las salidas usan
// EXACTAMENTE lo mismo (mismo subconjunto de filas).
function rxInfVista() {
    const tipos = rxInfCols(RX_INF.cols);
    let cols = RX_INF.cols || [];
    let filas = RX_INF.filas || [];
    // Columna de geocerca y de unidad: por nombre de columna.
    const cl = rxInfClasifica(cols, filas.slice(0, 40));
    const iZona = cl.iZona;
    const iUni = (cl.iUni >= 0) ? cl.iUni : tipos.iUni;
    let pre = filas;
    // Filtro por geocerca. Solo si hay columna de geocerca; cuando las
    // geocercas se marcaron, la ejecucion ya se limito a ellas y filtrar por
    // nombre podria borrar filas legitimas.
    const setZ = {};
    if (RX_INF.zonas && RX_INF.zonas.length && iZona >= 0) {
        RX_INF.zonas.forEach((z) => { setZ[norm(z)] = 1; });
        pre = pre.filter((f) => setZ[norm(rxInfZonaDeFila(f, iZona))]);
    }
    // Filtro por unidad (texto).
    if (iUni >= 0 && RX_INF.eco) {
        const q = norm(RX_INF.eco);
        pre = pre.filter((f) => norm(f[iUni]).indexOf(q) >= 0);
    }
    // Filtro por unidades marcadas (lista tipo Excel). Vacio = todas.
    const uniMarcadas = Object.keys(RX_INF.uniSel || {}).filter((k) => RX_INF.uniSel[k]);
    if (iUni >= 0 && uniMarcadas.length) {
        const setU = {};
        uniMarcadas.forEach((m) => { setU[norm(m)] = 1; });
        pre = pre.filter((f) => setU[norm(f[iUni])]);
    }
    // Resumen por unidad: sobre lo ya filtrado.
    if (RX_INF.vista === 'unidad') {
        const r = rxInfResumenUnidad(RX_INF.cols, pre, { iUni: iUni, iFec: tipos.iFec, num: tipos.num, txt: tipos.txt });
        cols = r.cols;
        pre = r.filas;
    }
    // Columna extra de conductor (si se pidio y la plantilla no la trae).
    if (RX_INF.conductor && iUni >= 0) {
        const nombres = cols.map(rxInfNombreCol).join(' ');
        if (!/CONDUCTOR|DRIVER|PILOTO|OPERADOR/.test(nombres)) {
            const eco2id = rxInfEcoAId();
            const mapa = RX_INF.conductor;
            const ya = {};
            let hay = false;
            const iC = cols.length;
            for (const f of pre) {
                const id = eco2id[norm(f[iUni])];
                const c = (id && mapa[id]) ? mapa[id] : '';
                if (c) hay = true;
                f.push(c);
            }
            if (hay) { cols = cols.concat(['Conductor']); }
            else { for (const f of pre) f.pop(); }
        }
    }
    const total = pre.length;
    pre = rxInfFiltra(pre, RX_INF.q, 8);
    pre = rxInfOrdena(pre, RX_INF.orden, cols);
    const unidades = {};
    if (iUni >= 0) pre.forEach((f) => { unidades[String(f[iUni] == null ? '' : f[iUni])] = 1; });
    const zonas = {};
    if (iZona >= 0) pre.forEach((f) => { zonas[String(f[iZona] == null ? '' : f[iZona])] = 1; });
    return {
        cols: cols, filas: pre, total: total, tipos: tipos,
        iZona: iZona, iUni: iUni,
        unidades: Object.keys(unidades).length, zonas: Object.keys(zonas).length,
        meta: RX_INF.meta || { filas: 0, unidades: 0, trozos: 0, objetos: 0, ms: 0, fallos: 0 }
    };
}
// Linea de resumen del informe (la que va en el PDF y bajo los KPIs).
function rxInfResumenLinea(v) {
    const m = v.meta;
    const rango = (RX_INF.desde || '') + ' \u2192 ' + (RX_INF.hasta || '');
    return (RX_INF.tpl ? RX_INF.tpl.nombre : 'Sin plantilla') + ' \u00b7 ' + rango + ' \u00b7 ' +
        v.total + ' fila(s)' +
        (v.iUni >= 0 ? ', ' + v.unidades + ' unidad(es)' : '') +
        (v.iZona >= 0 ? ', ' + v.zonas + ' geocerca(s)' : '') + ' \u00b7 ' +
        (m.trozos ? (m.trozos + ' trozos \u00b7 ') : '') + Math.round(m.ms / 1000) + ' s' +
        (m.cacheados ? ' \u00b7 ' + m.cacheados + ' ya estaban en cache' : '') +
        (m.fallos ? ' \u00b7 ' + m.fallos + ' trozo(s) con error' : '');
}
// Indices de columna que se ven (la tabla es como un Excel: se pueden
// ocultar columnas para la vista y para las salidas).
function rxInfVisibles(cols) {
    const out = [];
    for (let i = 0; i < (cols || []).length; i++) if (!RX_INF.colsOcultas[i]) out.push(i);
    return out.length ? out : (cols || []).map((c, i) => i);
}
// Recorta columnas y filas a las visibles (para CSV/PDF/Markdown).
function rxInfRecortaVisible(cols, filas) {
    const vis = rxInfVisibles(cols);
    if (vis.length === (cols || []).length) return { cols: cols, filas: filas, vis: vis };
    return {
        cols: vis.map((i) => cols[i]),
        filas: (filas || []).map((f) => vis.map((i) => f[i])),
        vis: vis
    };
}
// Tabla de la vista previa: celdas escapadas, numeros alineados y cabecera
// pulsable para ordenar (lo que se ve es lo que se exporta).
function rxInfTablaHTML(cols, filas, max) {
    const orden = RX_INF.orden;
    const vis = rxInfVisibles(cols);
    const colsV = vis.map((i) => cols[i]);
    const filasV = (filas || []).map((f) => vis.map((i) => f[i]));
    const cab = colsV.slice(0, 14).map((c, k) => {
        const i = vis[k];
        const act = orden && orden.col === i;
        const flecha = act ? (orden.dir < 0 ? ' \u25be' : ' \u25b4') : '';
        return '<th class="ord' + (act ? ' on' : '') + '" data-col="' + i + '" title="Ordenar por esta columna">' +
            esc(c) + flecha + '</th>';
    }).join('');
    const cuerpo = filasV.slice(0, max || 60).map((f) => {
        let out = '';
        for (let i = 0; i < Math.min(colsV.length, 14); i++) {
            const v = f[i];
            const txt = (v == null || v === '') ? '-' : String(v);
            const num = rxInfNum(v) != null;
            out += '<td' + (num ? ' class="num"' : '') + '>' + esc(txt) + '</td>';
        }
        return '<tr>' + out + '</tr>';
    }).join('');
    return '<table><thead><tr>' + cab + '</tr></thead><tbody>' + cuerpo + '</tbody></table>';
}
/* ====================== PERDIDA DE COMBUSTIBLE (V8.1) ======================
 * Reporte extra dentro de "Informes de la plataforma". Lee el historial de la
 * plataforma (messages/load_interval) y busca CAIDAS del nivel de combustible
 * con la unidad TOTALMENTE DETENIDA (velocidad <= umbral). El motor puede
 * estar encendido o apagado: da igual, lo que importa es que la unidad no se
 * mueva (asi se descartan las oscilaciones por movimiento del tanque).
 *
 * Una perdida cuenta cuando el nivel cae al menos 10 litros dentro de una
 * ventana de 2 minutos (lo que se pidio; umbral y ventana son configurables
 * en la pantalla).
 *
 * Si una unidad no publica sensor de nivel de combustible NO se inventa nada:
 * se avisa y se ofrece ejecutar una plantilla de combustible de la plataforma
 * (el fallback acordado). El nucleo de deteccion es puro y se prueba aparte.
 */
const RX_FUEL_MAX_U = 3000;     // tope de unidades por barrido
const RX_FUEL_MSGS = 5000;      // mensajes por peticion (load_interval)
const RX_FUEL_PAGS = 30;        // paginas por unidad
const RX_FUEL_MAX_EV = 5000;    // tope de eventos acumulados
// Nombres tipicos del sensor de nivel de combustible (se busca tambien en el
// catalogo de sensores de la unidad cuando el parametro llega como id).
const RX_FUEL_RE = /(COMBUSTIBLE|FUEL|DIESEL|GASOLINA|GASOLINE|NIVEL|TANQUE|TANK|LEVEL|LITROS?|LITERS?|LITRES?|FSC|LLS|FLS|VOLUMEN|CAPACIDAD|FLEETVIEW|CANBUS|SENSOR\s*DE\s*COMBUSTIBLE)/;
// Nombres de sensor de motor (una copia local: la de Replay vive en otro
// fragmento y este nucleo debe poder probarse aislado).
const RX_FUEL_MOTOR_KEYS = ['engine', 'ignition', 'acc', 'motor', 'encendido', 'engineoperation', 'ignicion'];
const RX_FUEL_COLS = ['Unidad', 'Fecha y hora', 'Litros', 'Minutos', 'Velocidad', 'Motor', 'Coordenadas', 'Zona', 'Veredicto'];
// v8.18: criterios FIJOS del informe de robo. No se editan desde la pantalla:
// un descenso de 10 L en un tanque de 800 L es ruido, y un tanque que cae a 0
// es un sensor roto, no un robo. Solo pasa lo que tiene evidencia completa.
const RX_FUEL_ROBO = Object.freeze({
    litros: 25,        // caida minima real
    antMin: 30,        // meseta estable antes
    postMin: 15,       // meseta estable despues (confirmacion)
    estabL: 3,         // desviacion maxima dentro de una meseta
    vel: 3,            // km/h: la unidad debe estar parada
    recuperaMin: 120,  // si el nivel vuelve antes, no es una perdida
    puntajeMin: 5      // confianza 5/7 o mas (escala del detector de pasos)
});
// Tabla de diagnostico: una fila por unidad con el veredicto del sensor.
const RX_FUEL_SENS_COLS = ['Unidad', 'Distancia km', 'Litros', 'L/100km', 'Muestras', 'Estado', 'Detalle'];
// ── Lectura del mensaje ─────────────────────────────────────────────────
function rxFuelNum(v) {
    if (v == null || v === '') return null;
    if (typeof v === 'object') {
        if (v.v != null) return rxFuelNum(v.v);
        if (v.n != null) return rxFuelNum(v.n);
        return null;
    }
    const n = Number(String(v).replace(',', '.'));
    return isFinite(n) ? n : null;
}
// Quita picos del nivel (datos incoherentes). El nivel de combustible sufre
// picos de 1 o 2 muestras (recarga mal reportada, glitch del flotador): un
// 343 aislado en una serie estable de 100. El anti-picos de vecino inmediato
// fallaba con picos de 2 muestras; aqui se compara cada dato con la MEDIANA de
// sus 4 vecinos (+/-2). Un pico corto tiene mediana en el nivel real y se
// descarta; una caida real (escalon con meseta) tiene la mediana a su propio
// nivel en los bordes y NO se toca. Nunca se sustituye el valor: solo se quita
// el dato atipico.
function rxFuelLimpia(muestras) {
    const arr = (muestras || []).filter((m) => m && m.fuel != null);
    if (arr.length < 5) return arr.slice();
    const out = [];
    for (let i = 0; i < arr.length; i++) {
        const a = arr[i];
        if (i >= 2 && i <= arr.length - 3) {
            const v = [arr[i - 2].fuel, arr[i - 1].fuel, a.fuel, arr[i + 1].fuel, arr[i + 2].fuel]
                .sort((x, y) => x - y);
            const med = v[2];
            const desv = Math.abs(a.fuel - med);
            // Tolerancia: 15% del nivel o 5 L, lo que sea mayor. Un volumen
            // grande (tanque lleno) admite mas ruido del flotador sin que sea
            // un pico.
            const tol = Math.max(5, Math.abs(med) * 0.15);
            if (desv > tol) continue;
        }
        out.push(a);
    }
    return out;
}
// Catalogo de sensores de una unidad. Wialon lo publica en `sens` (flag
// 0x1000) y puede llegar como objeto o como JSON serializado. Se normaliza a
// mapa id -> nombre para poder traducir las claves de los parametros.
function rxFuelSensores(u) {
    const out = {};
    let sens = u && (u.sens || u.sensors);
    if (typeof sens === 'string') { try { sens = JSON.parse(sens); } catch (_) { sens = null; } }
    if (sens && typeof sens === 'object') {
        Object.keys(sens).forEach((k) => {
            const s = sens[k];
            const n = (s && (s.n || s.name)) || '';
            if (n) out[String(k)] = String(n);
        });
    }
    return out;
}
// Catalogo de sensores de TODA la flota (id de unidad -> sens). Se pide una
// sola vez por sesion; es la via para identificar el sensor de combustible
// cuando el parametro del mensaje llega con una clave que no es el nombre.
let _rxFuelCat = null;
async function rxFuelCatalogo() {
    if (_rxFuelCat) return _rxFuelCat;
    const out = {};
    try {
        const r = await remoteCall('core/search_items', {
            spec: { itemsType: 'avl_unit', propName: 'sys_name', propValueMask: '*', sortType: 'sys_name' },
            force: 1, flags: 1 | 4096, from: 0, to: 0
        });
        (r.items || []).forEach((it) => {
            if (!it || it.id == null) return;
            let sens = it.sens;
            if (typeof sens === 'string') { try { sens = JSON.parse(sens); } catch (_) { sens = null; } }
            if (sens && typeof sens === 'object' && Object.keys(sens).length) out[String(it.id)] = sens;
        });
    } catch (_) { /* sin permiso o servicio distinto: se seguira por nombre */ }
    _rxFuelCat = out;
    return out;
}
// Claves posibles del parametro de combustible segun el catalogo de sensores:
// el numero de secuencia, el id del sensor, su nombre y su parametro. Asi una
// clave numerica ("7") o rara ("FSC") se reconoce como nivel de combustible.
function rxFuelClaves(sens) {
    const claves = {};
    if (!sens || typeof sens !== 'object') return claves;
    Object.keys(sens).forEach((seq) => {
        const s = sens[seq];
        if (!s || typeof s !== 'object') return;
        const texto = norm([s.n, s.name, s.d, s.p, s.t].filter(Boolean).join(' '));
        if (!RX_FUEL_RE.test(texto)) return;
        [seq, s.id, s.n, s.name, s.p].forEach((k) => {
            const t = String(k == null ? '' : k).trim();
            if (t) claves[t] = 1;
        });
    });
    return claves;
}
// Nombre del parametro: se busca en el catalogo por secuencia, id o parametro
// para poder aplicar el patron de nombres al sensor real.
function rxFuelNombre(k, sens) {
    const s = String(k == null ? '' : k);
    if (!sens || typeof sens !== 'object') return s;
    const directo = sens[s];
    if (directo != null) {
        if (typeof directo === 'string') return directo;
        return String((directo.n || directo.name || directo.d) || s);
    }
    for (const seq of Object.keys(sens)) {
        const x = sens[seq];
        if (!x) continue;
        if (typeof x === 'string') { if (seq === s) return x; continue; }
        if (String(x.id) === s || String(x.p) === s || String(x.n) === s) {
            return String((x.n || x.name || x.d) || s);
        }
    }
    return s;
}
// Nivel de combustible de un mensaje (null si no trae sensor de nivel). Se
// prueba primero por las claves exactas del catalogo (sensor de combustible)
// y despues por el nombre del parametro.
function rxFuelNivel(m, sens, claves) {
    const p = (m && (m.params || m.p)) || null;
    if (!p || typeof p !== 'object') return null;
    if (claves) {
        for (const k of Object.keys(p)) {
            if (!claves[k]) continue;
            const v = rxFuelNum(p[k]);
            if (v != null) return v;
        }
    }
    for (const k of Object.keys(p)) {
        if (!RX_FUEL_RE.test(norm(rxFuelNombre(k, sens)))) continue;
        const v = rxFuelNum(p[k]);
        if (v != null) return v;
    }
    return null;
}
// Estado del motor (true encendido / false apagado / null sin dato).
function rxFuelMotor(m, sens) {
    if (!m) return null;
    if (m.eng === true || m.eng === false) return m.eng;
    const p = m.params || m.p;
    if (!p || typeof p !== 'object') return null;
    for (const k of Object.keys(p)) {
        const kk = norm(rxFuelNombre(k, sens)).replace(/[^A-Z0-9]/g, '').toLowerCase();
        if (RX_FUEL_MOTOR_KEYS.indexOf(kk) < 0) continue;
        const v = p[k];
        if (v === true || v === 1) return true;
        if (v === false || v === 0) return false;
        const s = String(v).trim().toLowerCase();
        if (s === '1' || s === 'on' || s === 'true' || s === 'encendido') return true;
        if (s === '0' || s === 'off' || s === 'false' || s === 'apagado') return false;
    }
    return null;
}
// Nivel principal y su clave: se prueba primero el catalogo y despues el
// nombre del parametro (misma prioridad que rxFuelNivel).
function rxFuelNivelDe(m, sens, claves) {
    const p = (m && (m.params || m.p)) || null;
    if (!p || typeof p !== 'object') return null;
    if (claves) {
        for (const k of Object.keys(p)) {
            if (!claves[k]) continue;
            const v = rxFuelNum(p[k]);
            if (v != null) return { v: v, k: k };
        }
    }
    for (const k of Object.keys(p)) {
        if (!RX_FUEL_RE.test(norm(rxFuelNombre(k, sens)))) continue;
        const v = rxFuelNum(p[k]);
        if (v != null) return { v: v, k: k };
    }
    return null;
}
// TODOS los niveles de combustible del mensaje (clave de parametro -> nivel).
// Sirve para ver si, mientras un tanque baja, otro sube (trasvase).
function rxFuelNiveles(m, sens, claves) {
    const p = (m && (m.params || m.p)) || null;
    const out = {};
    if (!p || typeof p !== 'object') return out;
    for (const k of Object.keys(p)) {
        if (!(claves && claves[k]) && !RX_FUEL_RE.test(norm(rxFuelNombre(k, sens)))) continue;
        const v = rxFuelNum(p[k]);
        if (v != null) out[k] = v;
    }
    return out;
}
// Una muestra del historial: tiempo, posicion, velocidad, nivel(es) y motor.
// v8.15: si el catalogo del sensor trae tabla de calibracion, el crudo del
// mensaje se convierte a LITROS y los tanques se SUMAN (el total que muestra la
// plataforma como *TOTAL*). Antes se comparaba el crudo del ADC contra umbrales
// en litros: cualquier ruido de 10 cuentas parecia una descarga.
function rxFuelMsg(m, sens, claves) {
    if (!m || !m.pos) return null;
    const t = Number(m.t) || 0;
    if (!t) return null;
    const params = (m.params || m.p) || null;
    let niv = {};
    let total = null;
    let sensores = null;
    try { if (typeof combSensoresComb === 'function') sensores = combSensoresComb(sens); } catch (_) { sensores = null; }
    if (params && sensores && Object.keys(sensores).length) {
        Object.keys(sensores).forEach((k) => {
            if (params[k] == null) return;
            const v = (typeof combCalibra === 'function')
                ? combCalibra(params[k], sensores[k].tabla)
                : rxFuelNum(params[k]);
            if (v == null) return;
            niv[k] = v;
            total = (total == null ? 0 : total) + v;
        });
    }
    let nd = null;
    if (total == null) {
        nd = rxFuelNivelDe(m, sens, claves);
        if (nd) { total = nd.v; niv = rxFuelNiveles(m, sens, claves); }
    }
    const clavesNiv = Object.keys(niv);
    // v8.16: el motor se resuelve con el catalogo completo (tipo "engine
    // operation" y su parametro), que es mas fiable que buscar por nombre; si
    // no hay dato, se cae al detector clasico.
    let motor = null;
    try { if (typeof combMotorMsg === 'function') motor = combMotorMsg(m, sens); } catch (_) { motor = null; }
    if (motor == null) motor = rxFuelMotor(m, sens);
    return {
        t: t, lat: (m.pos.y != null && isFinite(+m.pos.y)) ? +m.pos.y : null,
        lon: (m.pos.x != null && isFinite(+m.pos.x)) ? +m.pos.x : null,
        s: Number(m.pos.s) || 0,
        fuel: total, fuelKey: (total != null && clavesNiv.length === 1) ? clavesNiv[0] : (nd ? nd.k : null),
        niv: niv, motor: motor
    };
}
// Claves de parametro vistas en los mensajes (para el diagnostico cuando no
// se reconoce el sensor de combustible).
function rxFuelParamsVistos(msgs, max) {
    const out = [];
    (msgs || []).forEach((m) => {
        const p = (m && (m.params || m.p)) || null;
        if (!p || typeof p !== 'object') return;
        Object.keys(p).forEach((k) => { if (out.indexOf(k) < 0 && out.length < (max || 8)) out.push(k); });
    });
    return out;
}
// Agrupa perdidas contiguas en una sola: una fuga sostenida (varias caidas
// seguidas, sin recuperar el nivel) es UN evento con su total y su duracion,
// no diez avisos de una linea. Solo se pegan eventos separados por <= la
// ventana y sin una subida de por medio (ya garantizado por la referencia).
function rxFuelAgrupa(eventos, opts) {
    const win = ((Number((opts || {}).min) > 0) ? Number((opts || {}).min) : 2) * 60;
    const out = [];
    for (const e of eventos) {
        const last = out[out.length - 1];
        const gap = last ? (e.desde - last.hasta) : -1;
        if (last && last.motor === e.motor && gap >= 0 && gap <= win) {
            last.hasta = e.hasta;
            last.litros += e.litros;
            last.min = Math.round((last.hasta - last.desde) / 60);
            last.lat = e.lat; last.lon = e.lon;
        } else {
            out.push(Object.assign({}, e));
        }
    }
    return out;
}
// ── Deteccion (pura) ────────────────────────────────────────────────────
// Algoritmo de REFERENCIA + anti-rebote (mejor que "ventana fija por pares"):
// se mantiene una muestra de referencia (el ultimo nivel alto con la unidad
// parada) y, cuando el nivel cae `litros` o mas dentro de `min` minutos SIN
// que la unidad se mueva, se marca la perdida y la referencia pasa a ser el
// nuevo nivel bajo. Asi:
//   - una caida escalonada (10 L + 10 L) se detecta como dos perdidas y no se
//     solapan ni se cuentan dos veces;
//   - un pico momentaneo del sensor (baja y vuelve a subir en la ventana) se
//     descarta como ruido (rebote), que es la causa tipica de falsos eventos;
//   - una caida mas lenta que la ventana reinicia la referencia y no cuenta.
function rxFuelDetecta(msgs, opts) {
    const o = opts || {};
    const th = (Number(o.litros) > 0) ? Number(o.litros) : 10;
    const win = ((Number(o.min) > 0) ? Number(o.min) : 2) * 60;
    const vel = (o.vel == null) ? 3 : Number(o.vel);
    const motor = o.motor || 'todos';
    const out = [];
    const arr = rxFuelLimpia(msgs).sort((a, b) => a.t - b.t);
    // v8.16: en series largas (informes de horas o dias) se usa el MISMO
    // detector de escalones que la alerta en vivo: mesetas estables, umbral
    // adaptado al ruido, recuperacion, repostaje y tanques. Las series cortas
    // (pruebas y ventanas de minutos) siguen por el camino clasico.
    if (arr.length >= 40 && typeof combDetectaVivo === 'function') {
        let vivo = [];
        let nuevoOk = false;
        try {
            vivo = combDetectaVivo(arr.map((m) => ({
                t: m.t, nivel: m.fuel, tanques: m.niv || null,
                s: m.s, motor: m.motor, lat: m.lat, lon: m.lon
            })), {
                litrosMin: RX_FUEL_ROBO.litros,
                antMin: RX_FUEL_ROBO.antMin,
                postMin: RX_FUEL_ROBO.postMin,
                estabL: RX_FUEL_ROBO.estabL,
                velMax: RX_FUEL_ROBO.vel,
                recuperaMin: RX_FUEL_ROBO.recuperaMin,
                capacidadL: Number(o.capacidadL) || 900,
                puntajeMin: RX_FUEL_ROBO.puntajeMin
            });
            nuevoOk = true;
        } catch (_) { nuevoOk = false; }
        if (nuevoOk && (vivo.length || arr.length >= 120)) {
            return vivo.filter((e) => {
                if (motor === 'on' && e.motor !== true) return false;
                if (motor === 'off' && e.motor !== false) return false;
                // Solo robos con evidencia completa: firme, >=25 L y confianza
                // 5/7. Los candidatos (tanque unico, sensor perdido, rebote,
                // movimiento, 10 L) no entran al informe ni a las hojas.
                if (!e.firme) return false;
                if (Number(e.delta) < RX_FUEL_ROBO.litros) return false;
                if (e.puntaje != null && Number(e.puntaje) < RX_FUEL_ROBO.puntajeMin) return false;
                return true;
            }).map((e) => ({
                desde: e.tAlto, hasta: e.tFin != null ? e.tFin : e.tBajo,
                litros: e.delta, min: Math.max(1, Math.round(e.durSeg / 60)),
                vel: e.velMax, motor: e.motor, lat: e.lat, lon: e.lon,
                firme: e.firme, candidato: e.candidato, veredicto: e.veredicto,
                puntaje: e.puntaje, salvedades: e.salvedades, tanques: e.tanques,
                nivelIni: e.nivelAntes, nivelFin: e.nivelDespues
            })).sort((a, b) => a.desde - b.desde);
        }
    }
    // v8.15: tope de cordura de la serie. Un sensor que pierde senal deja el
    // nivel en 0 y la plataforma lo reporta como una descarga de cientos de
    // litros; una caida mayor que la capacidad tampoco es una extraccion.
    let maxNiv = 0;
    arr.forEach((m) => { if (m.fuel != null) maxNiv = Math.max(maxNiv, m.fuel); });
    const capSerie = Math.max(Number(o.capacidadL) || 0, maxNiv * 1.05, 1);
    let ref = -1;
    for (let k = 0; k < arr.length; k++) {
        const cur = arr[k];
        if (ref < 0) { ref = k; continue; }
        const r = arr[ref];
        // Cualquier movimiento invalida la referencia: la perdida tiene que
        // producirse con la unidad TOTALMENTE detenida.
        if (cur.s > vel || r.s > vel) { ref = k; continue; }
        // El nivel sube o se mantiene: la referencia pasa a ser ESTA muestra
        // (la ultima estable), de modo que la ventana se mida desde el final
        // de la meseta y no desde su inicio (si no, una meseta larga hacia que
        // dt superase la ventana y la caida se perdiese).
        if (cur.fuel >= r.fuel) { ref = k; continue; }
        const caida = r.fuel - cur.fuel;
        const dt = cur.t - r.t;
        if (dt > win) { ref = k; continue; }   // caida demasiado lenta
        if (caida < th) continue;              // aun no llega al umbral
        // v8.15: nivel en cero = el sensor perdio senal (no se vacia un tanque)
        if (cur.fuel != null && cur.fuel <= 1) { ref = k; continue; }
        if (caida > capSerie) { ref = k; continue; }   // delta imposible
        // v8.15: con dos tanques, si solo cae uno y el otro esta clavado cerca
        // de cero, el sospechoso es el sensor (no el tanque). Un trasvase ya se
        // descarta mas abajo. Si el otro tanque tiene nivel sano, la caida se
        // mantiene: puede ser una extraccion de un solo tanque.
        if (r.niv && cur.niv && Object.keys(r.niv).length >= 2) {
            const claves = Object.keys(r.niv).filter((k2) => cur.niv[k2] != null);
            if (claves.length >= 2) {
                let suma = 0, mayor = 0, otroBajo = false;
                claves.forEach((k2) => {
                    const d = Math.abs(r.niv[k2] - cur.niv[k2]);
                    suma += d;
                    if (d > mayor) mayor = d;
                    if (d < 2 && r.niv[k2] <= 5) otroBajo = true;
                });
                if (otroBajo && suma > 0 && (mayor / suma) > 0.8) { ref = k; continue; }
            }
        }
        const mot = (cur.motor == null) ? r.motor : cur.motor;
        if (motor === 'on' && mot !== true) { ref = k; continue; }
        if (motor === 'off' && mot !== false) { ref = k; continue; }
        // Anti-rebote corto: un pico que vuelve en la misma ventana.
        const fKey = cur.fuelKey || r.fuelKey || null;
        let rebote = false;
        for (let j = k + 1; j < arr.length; j++) {
            if (arr[j].t - cur.t > win) break;
            if (arr[j].fuel >= r.fuel - th / 2) { rebote = true; break; }
        }
        // Recuperacion: si el nivel vuelve al de antes dentro de recuperaMin,
        // era un desnivel (rebote lento, movimiento del tanque o trasvase).
        // Esto es lo que pide el operador: descartar la perdida si sube de nuevo.
        const recSeg = ((Number(o.recuperaMin) > 0) ? Number(o.recuperaMin) : 30) * 60;
        const tolRec = (Number(o.recuperaTol) > 0) ? Number(o.recuperaTol) : Math.max(2, caida * 0.05);
        let recupera = false;
        if (!rebote) {
            for (let j = k; j < arr.length; j++) {
                if (arr[j].t - cur.t > recSeg) break;
                if (arr[j].fuel != null && arr[j].fuel >= r.fuel - tolRec) { recupera = true; break; }
            }
        }
        // Trasvase entre tanques: mientras este baja, otro del mismo vehiculo
        // sube (casi) lo mismo. El total no cambio: no es una perdida.
        let transfer = false;
        if (!rebote && !recupera && fKey && r.niv) {
            for (const kk of Object.keys(r.niv)) {
                if (kk === fKey) continue;
                const v0 = r.niv[kk];
                if (v0 == null) continue;
                for (let j = k; j < arr.length; j++) {
                    if (arr[j].t - r.t > recSeg) break;
                    const v1 = arr[j].niv ? arr[j].niv[kk] : null;
                    if (v1 != null && (v1 - v0) >= caida * 0.8) { transfer = true; break; }
                }
                if (transfer) break;
            }
        }
        if (!rebote && !recupera && !transfer) {
            out.push({
                desde: r.t, hasta: cur.t, litros: caida, min: Math.round(dt / 60),
                vel: Math.max(0, Math.round(r.s)), lat: cur.lat, lon: cur.lon, motor: mot
            });
            if (out.length >= RX_FUEL_MAX_EV) break;
        }
        ref = k;
    }
    return rxFuelAgrupa(out, o);
}
// ── Descarga del historial (paginada) ───────────────────────────────────
async function rxFuelFetch(uid, desde, hasta, token) {
    const msgs = [];
    let t0 = desde;
    for (let pag = 0; pag < RX_FUEL_PAGS; pag++) {
        if (token && token.cancelado) break;
        const r = await remoteCall('messages/load_interval', {
            itemId: uid, timeFrom: t0, timeTo: hasta,
            // flagsMask 0xFF00 + flags 0 = "todos los mensajes con datos"
            // (incluye la posicion y los parametros p de los sensores, que con
            // el filtro de posicion se quedaban fuera).
            flags: 0, flagsMask: 0xFF00, loadCount: RX_FUEL_MSGS
        });
        const parte = (r && r.messages) || [];
        if (!parte.length) break;
        let ult = 0;
        for (const m of parte) { const t = Number(m && m.t) || 0; if (t > ult) ult = t; }
        msgs.push.apply(msgs, parte);
        if (parte.length < RX_FUEL_MSGS || !ult || ult <= t0) break;
        t0 = ult + 1;
    }
    return msgs;
}
// ── Formato de salida ───────────────────────────────────────────────────
function rxFuelFecha(seg) {
    try {
        const d = new Date((Number(seg) || 0) * 1000);
        const p2 = (x) => (x < 10 ? '0' + x : String(x));
        return d.getFullYear() + '-' + p2(d.getMonth() + 1) + '-' + p2(d.getDate()) + ' ' +
            p2(d.getHours()) + ':' + p2(d.getMinutes()) + ':' + p2(d.getSeconds());
    } catch (_) { return String(seg); }
}
function rxFuelZona(lat, lon) {
    if (lat == null || lon == null) return '';
    try { return (typeof zoneAt === 'function') ? (zoneAt(lat, lon) || '') : ''; } catch (_) { return ''; }
}
// ── Calibracion / diagnostico del sensor (pura) ─────────────────────────
// Metricas de una unidad a partir de sus muestras: distancia recorrida (con
// filtro de saltos GPS), nivel inicial/final, rango y numero de lecturas.
function rxFuelMetricas(muestras) {
    const arr = (muestras || []).slice().sort((a, b) => a.t - b.t);
    let km = 0, prev = null;
    for (const m of arr) {
        if (m.lat != null && m.lon != null) {
            if (prev) {
                let d = 0;
                try { d = (typeof haversine === 'function') ? haversine(prev.lat, prev.lon, m.lat, m.lon) : 0; } catch (_) { d = 0; }
                // Un salto de mas de 5 km entre reportes es GPS erratico, no
                // recorrido: no cuenta (mismo criterio que el odometro).
                if (d > 0 && d <= 5000) km += d;
            }
            prev = { lat: m.lat, lon: m.lon };
        }
    }
    // El nivel se mide sobre la serie SIN picos: si no, un pico aislado
    // dispara el rango y el veredicto del sensor.
    const vals = rxFuelLimpia(arr).map((m) => m.fuel).filter((v) => v != null);
    const n = vals.length;
    const ini = n ? vals[0] : null;
    const fin = n ? vals[n - 1] : null;
    let mn = null, mx = null;
    for (const v of vals) { if (mn == null || v < mn) mn = v; if (mx == null || v > mx) mx = v; }
    const drop = (ini != null && fin != null) ? (ini - fin) : null;  // >0 = bajo
    const l100 = (drop != null && km > 0) ? (drop / km) * 100 : null;
    return { km: km / 1000, n: n, ini: ini, fin: fin, min: mn, max: mx, rango: (mx != null && mn != null) ? (mx - mn) : 0, drop: drop, l100: l100 };
}
// Veredicto del sensor. Conservador a proposito: una recarga (el nivel sube)
// es normal, no un sensor alterado, y fluctuar no es defecto. Solo se marca
// DEFECTUOSO cuando el sensor esta claramente congelado (recorre km y el nivel
// no se mueve nada) o cuando el consumo es imposiblemente bajo.
function rxFuelVeredicto(met, opts) {
    const o = opts || {};
    const minKm = (Number(o.km) > 0) ? Number(o.km) : 20;
    const minL100 = (Number(o.l100) > 0) ? Number(o.l100) : 0;
    if (!met || !met.n) return { estado: 'Sin datos', detalle: 'no publica nivel de combustible', malo: false };
    if (met.n < 3) return { estado: 'Pocas muestras', detalle: 'solo ' + met.n + ' lectura(s)', malo: false };
    if (met.km < minKm) return { estado: 'OK', detalle: 'sin km suficientes para juzgar', malo: false };
    // Congelado: recorrio km y el nivel no se movio en absoluto.
    if (met.rango <= 0.6) return { estado: 'Defectuoso', detalle: 'nivel fijo con ' + rxInfFmt(met.km) + ' km', malo: true };
    // No bajo neto pese a recorrer: puede ser una recarga; se marca a revisar,
    // no defectuoso.
    if (met.drop != null && met.drop < -30) return { estado: 'Alterado', detalle: 'subio ' + rxInfFmt(-met.drop) + ' L con ' + rxInfFmt(met.km) + ' km', malo: true };
    if (met.drop != null && met.drop <= 0) return { estado: 'Revisar', detalle: 'no bajo con ' + rxInfFmt(met.km) + ' km', malo: true };
    if (minL100 > 0 && met.l100 != null && met.l100 < minL100) {
        return { estado: 'Revisar', detalle: 'consumo ' + rxInfFmt(met.l100) + ' L/100km (bajo)', malo: true };
    }
    return { estado: 'OK', detalle: '', malo: false };
}
// ── Ejecucion del reporte ───────────────────────────────────────────────
// `unidades` es la lista [{id, eco, u}] a barrer. Devuelve la forma que ya
// entiende la pantalla de informes (cols/filas/tablas/meta).
// ── v8.17: chofer y detalle por incidencia ──────────────────────────────
// La cuenta de Wialon puede no tener conductores (en esta flota no hay), asi
// que el operador puede llevar un registro local: una linea por asignacion
// "ECO, Nombre, desde, hasta" con fechas ISO opcionales. Se elige el chofer
// vigente a la hora del evento; si no hay registro local se usa el conductor
// actual que devuelva la plataforma (si se cargo).
/* === BEGIN: fuel-detalle === */
const RX_FUEL_DET_PTS = 90;     // puntos de la grafica por incidencia
const RX_FUEL_DET_TRACK = 70;   // puntos de la traza del mapa
const RX_FUEL_DET_MAX = 300;    // incidencias con detalle por informe (200 hojas = 200)
function rxChoferFechaMs(s, fin) {
    const t = String(s == null ? '' : s).trim();
    if (!t) return null;
    let m = t.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$/);
    if (!m) m = t.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{4})$/);
    if (!m) return null;
    let y, mo, d;
    if (m[1].length === 4) { y = +m[1]; mo = +m[2]; d = +m[3]; }
    else { d = +m[1]; mo = +m[2]; y = +m[3]; }
    const dt = new Date(y, mo - 1, d, fin ? 23 : 0, fin ? 59 : 0, fin ? 59 : 0, fin ? 999 : 0);
    return isFinite(dt.getTime()) ? dt.getTime() : null;
}
function rxChoferesParse(txt) {
    const out = [];
    String(txt == null ? '' : txt).split(/\r?\n/).forEach((line, idx) => {
        const l = line.trim();
        if (!l || l.charAt(0) === '#') return;
        const p = l.split(/\s*[;,|\t]\s*/);
        if (p.length < 2) return;
        const eco = String(p[0] || '').trim();
        const nombre = String(p[1] || '').trim();
        if (!eco || !nombre) return;
        out.push({
            eco: eco, nombre: nombre,
            desde: p[2] ? rxChoferFechaMs(p[2], false) : null,
            hasta: p[3] ? rxChoferFechaMs(p[3], true) : null,
            orden: idx
        });
    });
    return out;
}
function rxChoferDe(eco, t, placa) {
    const claves = [];
    [eco, placa].forEach((v) => { const n = norm(v); if (n) claves.push(n); });
    const ts = (Number(t) || 0) * 1000;
    const lista = rxChoferesParse(APP.config && APP.config.choferes);
    let mejor = null;
    for (const c of lista) {
        if (claves.indexOf(norm(c.eco)) < 0) continue;
        if (c.desde != null && ts < c.desde) continue;
        if (c.hasta != null && ts > c.hasta) continue;
        if (!mejor || ((c.desde || 0) >= (mejor.desde || 0))) mejor = c;
    }
    if (mejor) return { nombre: mejor.nombre, fuente: 'local' };
    try {
        if (typeof RX_INF !== 'undefined' && RX_INF.conductor) {
            for (const u of (APP.unidades || [])) {
                if (!u || u.id == null) continue;
                let info = null;
                try { info = parseUnitName(u); } catch (_) { info = null; }
                if (!info) continue;
                const okEco = info.eco && claves.indexOf(norm(info.eco)) >= 0;
                const okPlaca = info.placa && claves.indexOf(norm(info.placa)) >= 0;
                if (!okEco && !okPlaca) continue;
                const nm = RX_INF.conductor[String(u.id)];
                if (nm) return { nombre: String(nm), fuente: 'wialon' };
            }
        }
    } catch (_) { /* noop */ }
    return { nombre: '', fuente: 'sin' };
}
// Submuestreo uniforme conservando extremos: la grafica no necesita 5.000
// puntos para mostrar el antes, el durante y el despues.
function rxFuelMuestreo(arr, max) {
    const a = arr || [], n = a.length, m = Math.max(2, Number(max) || 60);
    if (n <= m) return a.slice();
    const out = [];
    const paso = (n - 1) / (m - 1);
    for (let i = 0; i < m; i++) out.push(a[Math.round(i * paso)]);
    return out;
}
// Detalle de UNA incidencia: ventana de serie (1 h antes, 1.5 h despues), traza
// para el mapa, chofer vigente y datos del evento. Acepta eventos del detector
// (tAlto/tFin) y de la plataforma (desde/hasta, ms0/ms1 ya convertidos).
function rxFuelDetalleMuestras(eco, uid, e, muestras, opts) {
    const o = opts || {};
    const ev = e || {};
    const t0 = Number(ev.desde != null ? ev.desde : (ev.tAlto != null ? ev.tAlto : ev.t)) || 0;
    let t1 = Number(ev.hasta != null ? ev.hasta : (ev.tFin != null ? ev.tFin : (ev.tBajo != null ? ev.tBajo : t0))) || t0;
    if (t1 < t0) t1 = t0;
    const desde = t0 - 3600, hasta = t1 + 5400;
    const win = (muestras || []).filter((m) => m && m.t >= desde && m.t <= hasta && m.fuel != null);
    const serie = rxFuelMuestreo(win, RX_FUEL_DET_PTS).map((m) => ({ t: m.t, n: m.fuel }));
    const track = rxFuelMuestreo(win.filter((m) => m.lat != null && m.lon != null), RX_FUEL_DET_TRACK)
        .map((m) => ({ t: m.t, lat: m.lat, lon: m.lon }));
    let lat = (ev.lat != null && isFinite(Number(ev.lat))) ? Number(ev.lat) : null;
    let lon = (ev.lon != null && isFinite(Number(ev.lon))) ? Number(ev.lon) : null;
    if (lat == null && track.length) { lat = track[track.length - 1].lat; lon = track[track.length - 1].lon; }
    if (lat != null && lon != null && !track.some((p) => Math.abs(p.t - t0) < 60)) {
        track.push({ t: t0, lat: lat, lon: lon });
        track.sort((a, b) => a.t - b.t);
    }
    const ch = rxChoferDe(eco, t0, o.placa);
    const nivIni = (ev.nivelIni != null) ? Number(ev.nivelIni)
        : ((ev.nivelAntes != null) ? Number(ev.nivelAntes) : (serie.length ? serie[0].n : null));
    const nivFin = (ev.nivelFin != null) ? Number(ev.nivelFin)
        : ((ev.nivelDespues != null) ? Number(ev.nivelDespues) : (serie.length ? serie[serie.length - 1].n : null));
    const litros = (ev.litros != null) ? Number(ev.litros) : Number(ev.delta || 0);
    const min = (ev.min != null) ? Number(ev.min) : Math.round((Number(ev.durSeg) || 0) / 60);
    return {
        eco: String(eco || ''), uid: uid == null ? null : String(uid),
        t: t0, t1: t1, litros: litros, min: min,
        lat: lat, lon: lon, nivelIni: nivIni, nivelFin: nivFin,
        motor: (ev.motor === true || ev.motor === false) ? ev.motor : null,
        veredicto: ev.veredicto || '', puntaje: (ev.puntaje != null) ? ev.puntaje : null,
        firme: ev.firme !== false,
        ubi: o.ubi || '', zona: o.zona || '',
        chofer: ch.nombre, choferFuente: ch.fuente,
        tanques: (ev.tanques && typeof ev.tanques === 'object') ? ev.tanques : null,
        serie: serie, track: track, fuente: o.fuente || 'sensor'
    };
}
let _rxIncSvgSeq = 0;
function rxIncId() { _rxIncSvgSeq++; return 'rxi' + _rxIncSvgSeq; }
function rxIncN(v, dec) {
    const n = Number(v);
    if (!isFinite(n)) return '-';
    return n.toFixed(dec == null ? 1 : Math.max(0, dec)).replace('.', ',');
}
function rxFuelFechaTxt(seg) {
    try {
        const d = new Date((Number(seg) || 0) * 1000);
        const p2 = (x) => (x < 10 ? '0' + x : String(x));
        return d.getFullYear() + '-' + p2(d.getMonth() + 1) + '-' + p2(d.getDate());
    } catch (_) { return '-'; }
}
function rxFuelHoraTxt(seg) {
    try {
        const d = new Date((Number(seg) || 0) * 1000);
        const p2 = (x) => (x < 10 ? '0' + x : String(x));
        return p2(d.getHours()) + ':' + p2(d.getMinutes());
    } catch (_) { return '-'; }
}
function rxFuelVeredictoTxt(v) {
    const m = {
        robo: 'Descarga no autorizada', descarga_no_autorizada: 'Descarga no autorizada',
        sensor: 'Fallo de sensor', error_sensor: 'Fallo de sensor', rebote: 'Rebote del nivel',
        consumo: 'Consumo en marcha', repostaje: 'Repostaje cercano', llenado_contiguo: 'Repostaje cercano',
        tanque: 'Un solo tanque', ruido: 'Ruido', fuga: 'Fuga'
    };
    return m[v] || (v ? String(v) : 'Incidencia de combustible');
}
function rxFuelIncidenciaDatos(inc) {
    const p = [];
    p.push(rxIncN(inc.litros) + ' L en ' + Math.max(1, Math.round(Number(inc.min) || 0)) + ' min');
    if (inc.nivelIni != null && inc.nivelFin != null) {
        p.push('nivel ' + rxIncN(inc.nivelIni, 0) + ' \u2192 ' + rxIncN(inc.nivelFin, 0) + ' L');
    }
    if (inc.tanques && typeof inc.tanques === 'object') {
        const tk = Object.keys(inc.tanques).filter((k) => inc.tanques[k] != null);
        if (tk.length >= 2) p.push('tanques: ' + tk.map((k) => rxIncN(inc.tanques[k])).join(' + ') + ' L');
    }
    p.push(inc.motor === false ? 'motor apagado' : (inc.motor === true ? 'motor encendido' : 'motor sin dato'));
    if (inc.puntaje != null) p.push('confianza ' + inc.puntaje + '/7');
    return p.join('; ');
}
function rxFuelGraficaSVG(inc, ancho, alto) {
    const W = Math.max(320, Number(ancho) || 680), H = Math.max(150, Number(alto) || 230);
    const s = ((inc && inc.serie) || []).filter((p) => p && isFinite(Number(p.n)) && isFinite(Number(p.t)));
    if (s.length < 2) return '<div class="rx-inc-vacio">Sin serie de nivel para graficar (la plataforma no devolvio nivel en la ventana).</div>';
    const L = 50, R = 14, T = 28, B = 30;
    const iw = W - L - R, ih = H - T - B;
    const t0 = Number(inc.t) || s[0].t;
    let t1 = Number(inc.t1) || (t0 + 60);
    if (t1 < t0) t1 = t0;
    let xmin = Math.min(s[0].t, t0), xmax = Math.max(s[s.length - 1].t, t1);
    if (!(xmax > xmin)) xmax = xmin + 3600;
    let ymin = Infinity, ymax = -Infinity;
    s.forEach((p) => { const v = Number(p.n); if (v < ymin) ymin = v; if (v > ymax) ymax = v; });
    if (!isFinite(ymin)) { ymin = 0; ymax = 1; }
    const pad = Math.max(2, (ymax - ymin) * 0.12);
    ymin -= pad; ymax += pad;
    if (!(ymax > ymin)) ymax = ymin + 1;
    const X = (t) => L + ((t - xmin) / (xmax - xmin)) * iw;
    const Y = (v) => T + ih - ((v - ymin) / (ymax - ymin)) * ih;
    const x0 = Math.max(L, Math.min(L + iw, X(t0)));
    const x1 = Math.max(x0 + 2, Math.min(L + iw, X(t1)));
    const xS = Math.max(L, Math.min(L + iw, X(s[0].t)));
    const xE = Math.max(L, Math.min(L + iw, X(s[s.length - 1].t)));
    const id = rxIncId();
    const out = [];
    out.push('<svg class="rx-inc-svg" viewBox="0 0 ' + W + ' ' + H + '" width="100%" height="' + H + '" role="img" aria-label="Nivel de combustible antes, durante y despues de la incidencia">');
    out.push('<defs><clipPath id="' + id + '"><rect x="' + L + '" y="' + T + '" width="' + iw + '" height="' + ih + '"/></clipPath></defs>');
    out.push('<rect x="' + L + '" y="' + T + '" width="' + iw + '" height="' + ih + '" fill="#fbfcfe" stroke="#dbe2ec"/>');
    // Franjas antes / perdida / despues.
    const fr = [
        { x: xS, w: Math.max(0, x0 - xS), c: '#f2f5f9', t: 'ANTES' },
        { x: x0, w: Math.max(2, x1 - x0), c: 'rgba(179,11,39,.10)', t: 'PERDIDA' },
        { x: x1, w: Math.max(0, xE - x1), c: '#eef7f1', t: 'DESPUES' }
    ];
    fr.forEach((r) => {
        if (r.w > 0) out.push('<rect x="' + r.x.toFixed(1) + '" y="' + T + '" width="' + r.w.toFixed(1) + '" height="' + ih + '" fill="' + r.c + '" clip-path="url(#' + id + ')"/>');
        if (r.w > 46) out.push('<text x="' + (r.x + r.w / 2).toFixed(1) + '" y="' + (T - 9) + '" text-anchor="middle" font-size="9" font-weight="700" fill="' + (r.t === 'PERDIDA' ? '#b30b27' : '#6b7889') + '" letter-spacing=".06em">' + r.t + '</text>');
    });
    // Rejilla y etiquetas del eje Y.
    for (let i = 0; i <= 4; i++) {
        const v = ymin + (ymax - ymin) * (i / 4);
        const y = Y(v).toFixed(1);
        out.push('<line x1="' + L + '" y1="' + y + '" x2="' + (L + iw) + '" y2="' + y + '" stroke="#e7ecf2" stroke-dasharray="3 3"/>');
        out.push('<text x="' + (L - 7) + '" y="' + (Number(y) + 3).toFixed(1) + '" text-anchor="end" font-size="9" fill="#7b8797">' + rxIncN(v, 0) + '</text>');
    }
    // Area y linea del nivel.
    const pts = s.map((p) => X(p.t).toFixed(1) + ',' + Y(p.n).toFixed(1)).join(' ');
    out.push('<polygon points="' + X(s[0].t).toFixed(1) + ',' + (T + ih) + ' ' + pts + ' ' + X(s[s.length - 1].t).toFixed(1) + ',' + (T + ih) + '" fill="rgba(31,78,121,.06)" clip-path="url(#' + id + ')"/>');
    out.push('<polyline points="' + pts + '" fill="none" stroke="#1f4e79" stroke-width="2.2" stroke-linejoin="round" clip-path="url(#' + id + ')"/>');
    // Marcas del escalon y valores.
    const cerca = (t) => {
        let best = s[0];
        for (const p of s) if (Math.abs(p.t - t) < Math.abs(best.t - t)) best = p;
        return best;
    };
    const pa = cerca(t0), pb = cerca(t1);
    out.push('<line x1="' + x0.toFixed(1) + '" y1="' + T + '" x2="' + x0.toFixed(1) + '" y2="' + (T + ih) + '" stroke="#b30b27" stroke-width="1.4" stroke-dasharray="5 3"/>');
    out.push('<line x1="' + x1.toFixed(1) + '" y1="' + T + '" x2="' + x1.toFixed(1) + '" y2="' + (T + ih) + '" stroke="#b30b27" stroke-width="1.2" stroke-dasharray="2 4" opacity=".55"/>');
    out.push('<circle cx="' + X(pa.t).toFixed(1) + '" cy="' + Y(pa.n).toFixed(1) + '" r="4" fill="#fff" stroke="#b30b27" stroke-width="2"/>');
    out.push('<circle cx="' + X(pb.t).toFixed(1) + '" cy="' + Y(pb.n).toFixed(1) + '" r="4" fill="#b30b27"/>');
    const etqX = Math.max(L + 4, Math.min(L + iw - 88, x0 + 6));
    out.push('<text x="' + etqX.toFixed(1) + '" y="' + (T + 13) + '" font-size="11" font-weight="700" fill="#b30b27">' + rxIncN(inc.litros) + ' L</text>');
    // Eje X: inicio, perdida y fin.
    out.push('<text x="' + L + '" y="' + (H - 9) + '" font-size="9" fill="#7b8797">' + rxFuelHoraTxt(s[0].t) + '</text>');
    out.push('<text x="' + x0.toFixed(1) + '" y="' + (H - 9) + '" text-anchor="middle" font-size="9" font-weight="700" fill="#b30b27">' + rxFuelHoraTxt(t0) + '</text>');
    out.push('<text x="' + (L + iw) + '" y="' + (H - 9) + '" text-anchor="end" font-size="9" fill="#7b8797">' + rxFuelHoraTxt(s[s.length - 1].t) + '</text>');
    out.push('</svg>');
    return out.join('');
}
function rxFuelMapaSVG(inc, ancho, alto) {
    const W = Math.max(320, Number(ancho) || 680), H = Math.max(170, Number(alto) || 250);
    const pts = ((inc && inc.track) || []).filter((p) => p && isFinite(Number(p.lat)) && isFinite(Number(p.lon)));
    if (!pts.length && (inc.lat == null || inc.lon == null)) {
        return '<div class="rx-inc-vacio">Sin coordenadas para dibujar el mapa.</div>';
    }
    if (!pts.length) pts.push({ t: inc.t, lat: Number(inc.lat), lon: Number(inc.lon) });
    const L = 14, R = 14, T = 24, B = 30;
    const iw = W - L - R, ih = H - T - B;
    const lat0 = pts.reduce((a, p) => a + Number(p.lat), 0) / pts.length;
    const lon0 = pts.reduce((a, p) => a + Number(p.lon), 0) / pts.length;
    const cos = Math.cos(lat0 * Math.PI / 180);
    const m = pts.map((p) => ({
        x: (Number(p.lon) - lon0) * 111320 * cos,
        y: (Number(p.lat) - lat0) * 111320,
        t: p.t
    }));
    let minx = Infinity, maxx = -Infinity, miny = Infinity, maxy = -Infinity;
    m.forEach((p) => { minx = Math.min(minx, p.x); maxx = Math.max(maxx, p.x); miny = Math.min(miny, p.y); maxy = Math.max(maxy, p.y); });
    const centro = { x: (minx + maxx) / 2, y: (miny + maxy) / 2 };
    const spanX = Math.max(maxx - minx, 120), spanY = Math.max(maxy - miny, 90);
    const scale = Math.min(iw / spanX, ih / spanY) * 0.86;
    const X = (x) => L + iw / 2 + (x - centro.x) * scale;
    const Y = (y) => T + ih / 2 - (y - centro.y) * scale;
    const id = rxIncId();
    const out = [];
    out.push('<svg class="rx-inc-svg" viewBox="0 0 ' + W + ' ' + H + '" width="100%" height="' + H + '" role="img" aria-label="Mapa de la incidencia">');
    out.push('<rect x="' + L + '" y="' + T + '" width="' + iw + '" height="' + ih + '" rx="6" fill="#f7f9fc" stroke="#dbe2ec"/>');
    // Cuadricula de referencia.
    for (let i = 1; i < 6; i++) {
        const x = L + (iw * i) / 6, y = T + (ih * i) / 6;
        out.push('<line x1="' + x.toFixed(1) + '" y1="' + T + '" x2="' + x.toFixed(1) + '" y2="' + (T + ih) + '" stroke="#e9eef5"/>');
        out.push('<line x1="' + L + '" y1="' + y.toFixed(1) + '" x2="' + (L + iw) + '" y2="' + y.toFixed(1) + '" stroke="#e9eef5"/>');
    }
    // Traza.
    if (m.length >= 2) {
        const d = m.map((p) => X(p.x).toFixed(1) + ',' + Y(p.y).toFixed(1)).join(' ');
        out.push('<polyline points="' + d + '" fill="none" stroke="#8aa0b8" stroke-width="2.4" stroke-linejoin="round" stroke-linecap="round" opacity=".9"/>');
        out.push('<circle cx="' + X(m[0].x).toFixed(1) + '" cy="' + Y(m[0].y).toFixed(1) + '" r="3.2" fill="#2e7d32"/>');
        out.push('<circle cx="' + X(m[m.length - 1].x).toFixed(1) + '" cy="' + Y(m[m.length - 1].y).toFixed(1) + '" r="3.2" fill="#1f4e79"/>');
    }
    // Punto de la incidencia.
    const lat = (inc.lat != null) ? Number(inc.lat) : lat0;
    const lon = (inc.lon != null) ? Number(inc.lon) : lon0;
    const px = X((lon - lon0) * 111320 * cos), py = Y((lat - lat0) * 111320);
    out.push('<circle cx="' + px.toFixed(1) + '" cy="' + py.toFixed(1) + '" r="15" fill="rgba(179,11,39,.13)"/>');
    out.push('<circle cx="' + px.toFixed(1) + '" cy="' + py.toFixed(1) + '" r="8" fill="#b30b27" stroke="#fff" stroke-width="2.5"/>');
    out.push('<circle cx="' + px.toFixed(1) + '" cy="' + py.toFixed(1) + '" r="2.2" fill="#fff"/>');
    // Escala (m).
    const mPorPx = 1 / scale;
    let barra = 50;
    for (const cand of [50, 100, 200, 500, 1000, 2000, 5000]) {
        const pxl = cand / mPorPx;
        if (pxl >= 40 && pxl <= 150) { barra = cand; break; }
        if (pxl < 40) barra = cand;
    }
    const pxBarra = barra / mPorPx;
    const xb = L + 12, yb = T + ih - 10;
    out.push('<line x1="' + xb + '" y1="' + yb + '" x2="' + (xb + pxBarra).toFixed(1) + '" y2="' + yb + '" stroke="#3b4655" stroke-width="3"/>');
    out.push('<line x1="' + xb + '" y1="' + (yb - 4) + '" x2="' + xb + '" y2="' + (yb + 4) + '" stroke="#3b4655" stroke-width="2"/>');
    out.push('<line x1="' + (xb + pxBarra).toFixed(1) + '" y1="' + (yb - 4) + '" x2="' + (xb + pxBarra).toFixed(1) + '" y2="' + (yb + 4) + '" stroke="#3b4655" stroke-width="2"/>');
    out.push('<text x="' + (xb + pxBarra / 2).toFixed(1) + '" y="' + (yb - 7) + '" text-anchor="middle" font-size="9" fill="#3b4655">' + (barra >= 1000 ? (barra / 1000) + ' km' : barra + ' m') + '</text>');
    // Norte.
    out.push('<text x="' + (L + iw - 14) + '" y="' + (T + 16) + '" text-anchor="middle" font-size="10" font-weight="700" fill="#3b4655">N</text>');
    out.push('<path d="M' + (L + iw - 14) + ' ' + (T + 20) + ' l-4 9 h8 z" fill="#3b4655"/>');
    // Rotulos.
    out.push('<text x="' + (L + 8) + '" y="' + (T - 8) + '" font-size="10" fill="#5b6776">' + (inc.zona || inc.ubi ? esc(inc.zona || inc.ubi) : 'Ubicacion de la incidencia') + '</text>');
    out.push('<text x="' + (L + iw - 8) + '" y="' + (H - 9) + '" text-anchor="end" font-size="9" fill="#7b8797">' + lat.toFixed(5) + ', ' + lon.toFixed(5) + '</text>');
    out.push('</svg>');
    return out.join('');
}
// URL de un mapa estatico (Yandex, sin clave) con la traza y el punto de la
// incidencia. Se usa en el correo (los clientes no dibujan SVG) y en la hoja
// del informe; si la imagen no carga, la hoja cae al croquis SVG.
function rxFuelMapaURL(inc, ancho, alto) {
    if (!inc || inc.lat == null || inc.lon == null) return '';
    const lat = Number(inc.lat), lon = Number(inc.lon);
    if (!isFinite(lat) || !isFinite(lon)) return '';
    const W = Math.max(320, Math.round(Number(ancho) || 640));
    const H = Math.max(180, Math.round(Number(alto) || 300));
    const pts = ((inc.track || []).filter((p) => p && isFinite(Number(p.lat)) && isFinite(Number(p.lon))));
    const muestreo = rxFuelMuestreo(pts, 25);
    let spanX = 0, spanY = 0;
    if (muestreo.length >= 2) {
        let minx = Infinity, maxx = -Infinity, miny = Infinity, maxy = -Infinity;
        muestreo.forEach((p) => {
            const x = Number(p.lon) * 111320 * Math.cos(lat * Math.PI / 180);
            const y = Number(p.lat) * 111320;
            minx = Math.min(minx, x); maxx = Math.max(maxx, x);
            miny = Math.min(miny, y); maxy = Math.max(maxy, y);
        });
        spanX = maxx - minx; spanY = maxy - miny;
    }
    const span = Math.max(spanX, spanY, 120);
    let z = 16;
    if (span > 400) z = 15;
    if (span > 800) z = 14;
    if (span > 1600) z = 13;
    if (span > 3200) z = 12;
    if (span > 6400) z = 11;
    if (span > 12800) z = 10;
    let url = 'https://static-maps.yandex.ru/1.x/?ll=' + lon.toFixed(6) + ',' + lat.toFixed(6) +
        '&z=' + z + '&l=map&lang=es_ES&size=' + W + ',' + H +
        '&pt=' + lon.toFixed(6) + ',' + lat.toFixed(6) + ',pm2rdm';
    if (muestreo.length >= 2) {
        url += '&pl=c:1F4E79,w:3,' + muestreo.map((p) => Number(p.lon).toFixed(6) + ',' + Number(p.lat).toFixed(6)).join(',');
    }
    return url;
}

// Mapa de calles con la traza (OSM). Usa el mini-mapa que ya pinta el informe
// de geocercas; si no esta disponible (pruebas/sample), la hoja cae al croquis
// SVG. El visor de impresion espera a que carguen los tiles antes de imprimir.
function rxFuelMapaCallesHTML(inc, ancho, alto) {
    if (typeof rxMiniMapaHTML !== 'function' || !inc) return '';
    const track = ((inc.track || [])).filter((p) => p && isFinite(Number(p.lat)) && isFinite(Number(p.lon)));
    const lat = (inc.lat != null && isFinite(Number(inc.lat))) ? Number(inc.lat) : null;
    const lon = (inc.lon != null && isFinite(Number(inc.lon))) ? Number(inc.lon) : null;
    if (!track.length && lat == null) return '';
    const lineas = (track.length >= 2)
        ? [{ pts: track.map((p) => ({ lat: Number(p.lat), lon: Number(p.lon) })), color: '#1f4e79', width: 3, opacity: 0.92 }]
        : [];
    const marcas = [];
    if (lat != null && lon != null) marcas.push({ lat: lat, lon: lon, color: '#b30b27', radio: 7, txt: 'Incidencia' });
    if (track.length >= 2) {
        marcas.push({ lat: track[0].lat, lon: track[0].lon, color: '#2e7d32', radio: 5, txt: 'Inicio' });
        marcas.push({ lat: track[track.length - 1].lat, lon: track[track.length - 1].lon, color: '#1f4e79', radio: 5, txt: 'Fin' });
    }
    try {
        return '<div class="rx-inc-calles">' + rxMiniMapaHTML({ lineas: lineas, marcas: marcas }, ancho || 660, alto || 250) +
            '<div class="rx-inc-mapa-pie">Mapa \u00a9 OpenStreetMap</div></div>';
    } catch (_) { return ''; }
}
const RX_INC_CSS = [
    '.rx-inc-doc{background:#e9edf3;padding:10px 0;color:#1b2230;font-family:Segoe UI,Roboto,Helvetica,Arial,sans-serif}',
    '.rx-inc-hoja{background:#fff;width:190mm;min-height:273mm;margin:0 auto 12px;padding:11mm 11mm 9mm;box-sizing:border-box;box-shadow:0 2px 14px rgba(20,30,50,.14);page-break-after:always;break-after:page;position:relative;page:rxinc}',
    '.rx-inc-hoja:last-child{page-break-after:auto;break-after:auto}',
    '.rx-inc-combined{page-break-before:always;break-before:page}',
    '.rx-inc-top{display:flex;justify-content:space-between;align-items:center;border-bottom:3px solid #b30b27;padding-bottom:6px}',
    '.rx-inc-marca{font-size:12px;font-weight:800;letter-spacing:.14em;color:#b30b27;text-transform:uppercase}',
    '.rx-inc-num{font-size:10px;color:#7b8797}',
    '.rx-inc-tit{font-size:20px;margin:12px 0 2px;line-height:1.15}',
    '.rx-inc-sub{font-size:11.5px;color:#5b6776;margin-bottom:9px}',
    '.rx-inc-tabla{width:100%;border-collapse:collapse;font-size:11px;margin:0 0 9px}',
    '.rx-inc-tabla th{text-align:left;color:#6b7889;font-weight:600;width:22%;padding:4px 7px;background:#f4f6fa;border:1px solid #e3e8f0}',
    '.rx-inc-tabla td{color:#1b2230;padding:4px 7px;border:1px solid #e3e8f0}',
    '.rx-inc-tabla td.ancho{width:28%}',
    '.rx-inc-nota{color:#8a96a6;font-size:10px}',
    '.rx-inc-h3{font-size:11.5px;font-weight:700;color:#3b4655;margin:10px 0 4px;text-transform:uppercase;letter-spacing:.05em}',
    '.rx-inc-bloque{margin:0 0 4px}',
    '.rx-inc-svg{display:block;max-width:100%;height:auto}',
    '.rx-inc-mapa img{display:block;width:100%;height:auto;border:1px solid #dbe2ec;border-radius:6px;background:#f2f5f9}',
    '.rx-inc-mapa-pie{font-size:8.5px;color:#9aa6b5;text-align:right;margin-top:2px}',
    '.rx-inc-mapa-fallback{display:none}',
    '.rx-inc-calles .rondo-mm-print{max-width:100%;margin:0}',
    '.rondo-mm-print{position:relative;overflow:hidden;background:#eef1f6;border:1px solid #d9dce4;border-radius:6px;margin:4px 0 6px}',
    '.rondo-mm-print .rondo-mm-tile{position:absolute;width:256px;height:256px}',
    '.rondo-mm-print svg{position:absolute;left:0;top:0}',
    '.rx-inc-leyenda{display:flex;gap:14px;font-size:9.5px;color:#5b6776;margin-top:3px}',
    '.rx-inc-leyenda span{display:inline-flex;align-items:center;gap:5px}',
    '.rx-inc-leyenda i{width:10px;height:10px;border-radius:2px;display:inline-block}',
    '.rx-inc-leyenda i.a{background:#f2f5f9;border:1px solid #dbe2ec}',
    '.rx-inc-leyenda i.b{background:rgba(179,11,39,.22);border:1px solid #b30b27}',
    '.rx-inc-leyenda i.c{background:#eef7f1;border:1px solid #cfe6d6}',
    '.rx-inc-leyenda i.t{background:#8aa0b8}',
    '.rx-inc-leyenda i.g{background:#2e7d32}',
    '.rx-inc-vacio{border:1px dashed #c9d3e1;color:#8a96a6;font-size:11px;padding:14px;text-align:center;border-radius:6px}',
    '.rx-inc-pie{margin-top:8px;border-top:1px solid #e3e8f0;padding-top:5px;font-size:9.5px;color:#8a96a6;display:flex;justify-content:space-between;gap:8px}',
    '.rx-inc-pie a{color:#1f4e79;text-decoration:none}',
    '@media print{body{background:#fff!important;margin:0!important}.rx-inc-doc{background:#fff;padding:0}.rx-inc-hoja{width:auto;min-height:0;height:273mm;margin:0;box-shadow:none;padding:0;overflow:hidden}@page{size:A4 portrait;margin:12mm}@page rxinc{size:A4 portrait;margin:12mm}}'
].join('\n');
function rxFuelIncidenciaHTML(inc, n, total) {
    const ver = rxFuelVeredictoTxt(inc.veredicto);
    const chofer = inc.chofer
        ? esc(inc.chofer) + (inc.choferFuente === 'wialon' ? ' <span class="rx-inc-nota">(Wialon, asignacion actual)</span>' : ' <span class="rx-inc-nota">(registro local)</span>')
        : 'Sin chofer registrado';
    const coord = (inc.lat != null && inc.lon != null) ? (Number(inc.lat).toFixed(5) + ', ' + Number(inc.lon).toFixed(5)) : '-';
    const osm = (inc.lat != null && inc.lon != null)
        ? 'https://www.openstreetmap.org/?mlat=' + Number(inc.lat).toFixed(5) + '&mlon=' + Number(inc.lon).toFixed(5) + '#map=16/' + Number(inc.lat).toFixed(5) + '/' + Number(inc.lon).toFixed(5)
        : '';
    const gmap = (inc.lat != null && inc.lon != null)
        ? 'https://www.google.com/maps?q=' + Number(inc.lat).toFixed(5) + ',' + Number(inc.lon).toFixed(5)
        : '';
    const num = 'Incidencia ' + n + (total ? ' de ' + total : '');
    // v8.18: el mapa de la hoja es un mapa de calles (OSM) con la traza; si no
    // esta el mini-mapa, cae al croquis SVG (siempre se dibuja). La imagen de
    // calles del correo es aparte (Yandex estatico).
    const mapaHtml = rxFuelMapaCallesHTML(inc, 620, 240) || rxFuelMapaSVG(inc, 680, 260);
    return '<section class="rx-inc-hoja">' +
        '<div class="rx-inc-top"><div class="rx-inc-marca">Rondo \u00b7 Combustible</div><div class="rx-inc-num">' + num + '</div></div>' +
        '<h2 class="rx-inc-tit">' + esc(inc.eco || 'Unidad') + ' \u00b7 ' + esc(ver) + '</h2>' +
        '<div class="rx-inc-sub">' + rxFuelFechaTxt(inc.t) + ' ' + rxFuelHoraTxt(inc.t) + ' \u00b7 ' + rxIncN(inc.litros) + ' L \u00b7 ' +
        (inc.puntaje != null ? 'confianza ' + inc.puntaje + '/7' : 'sin puntaje') + '</div>' +
        '<table class="rx-inc-tabla">' +
        '<tr><th>Vehiculo</th><td>' + esc(inc.eco || '-') + '</td><th>Fecha</th><td>' + rxFuelFechaTxt(inc.t) + '</td></tr>' +
        '<tr><th>Hora</th><td>' + rxFuelHoraTxt(inc.t) + '</td><th>Incidencia</th><td>' + esc(ver) + '</td></tr>' +
        '<tr><th>Datos de la incidencia</th><td colspan="3">' + esc(rxFuelIncidenciaDatos(inc)) + '</td></tr>' +
        '<tr><th>Chofer</th><td>' + chofer + '</td><th>Zona</th><td>' + esc(inc.zona || inc.ubi || '-') + '</td></tr>' +
        '<tr><th>Coordenadas</th><td>' + coord + '</td><th>Fuente</th><td>' + (inc.fuente === 'plataforma' ? 'Informe de la plataforma' : 'Sensor de nivel') + '</td></tr>' +
        '</table>' +
        '<div class="rx-inc-bloque"><div class="rx-inc-h3">Nivel de combustible (litros): antes, durante y despues</div>' + rxFuelGraficaSVG(inc) +
        '<div class="rx-inc-leyenda"><span><i class="a"></i>Antes</span><span><i class="b"></i>Durante la perdida</span><span><i class="c"></i>Despues</span></div></div>' +
        '<div class="rx-inc-bloque"><div class="rx-inc-h3">Mapa de la incidencia</div>' + mapaHtml +
        '<div class="rx-inc-leyenda"><span><i class="b"></i>Punto de la incidencia</span><span><i class="t"></i>Recorrido de la unidad</span><span><i class="g"></i>Inicio / fin de la traza</span></div></div>' +
        '<div class="rx-inc-pie"><span>' + (osm ? '<a href="' + osm + '">OpenStreetMap</a> \u00b7 <a href="' + gmap + '">Google Maps</a>' : '') + '</span>' +
        '<span>Generado por Rondo \u00b7 documento de solo lectura</span></div>' +
        '</section>';
}
function rxFuelIncidenciasHTML(incs, opts) {
    const lista = (incs || []).filter((x) => x);
    if (!lista.length) return '';
    const o = opts || {};
    const portada = o.portada ? ('<section class="rx-inc-hoja"><div class="rx-inc-top"><div class="rx-inc-marca">Rondo \u00b7 Combustible</div><div class="rx-inc-num">' + lista.length + ' incidencia(s)</div></div>' +
        '<h2 class="rx-inc-tit">Incidencias de combustible</h2>' +
        '<div class="rx-inc-sub">' + esc(o.subtitulo || '') + '</div>' +
        '<p style="font-size:12px;color:#3b4655;line-height:1.6">Este documento incluye una hoja por incidencia con el vehiculo, la fecha y hora, el tipo de incidencia, los datos medidos, el chofer registrado, la grafica del nivel antes/durante/despues y el mapa del punto.</p>' +
        '<p style="font-size:10px;color:#8a96a6">Generado por Rondo el ' + rxFuelFechaTxt(Date.now() / 1000) + ' ' + rxFuelHoraTxt(Date.now() / 1000) + '.</p>' +
        '</section>') : '';
    return '<style>' + RX_INC_CSS + '</style><div class="rx-inc-doc">' + portada +
        lista.map((inc, i) => rxFuelIncidenciaHTML(inc, i + 1, lista.length)).join('') + '</div>';
}
/* === END: fuel-detalle === */
async function rxFuelCorre(unidades, desde, hasta, opts, onProg, token) {
    const t0 = Date.now();
    const lista = (unidades || []).slice(0, RX_FUEL_MAX_U);
    const filas = [];
    const incidencias = [];
    const sensores = [];
    const errores = [];
    let conSensor = 0, sinSensor = 0, hechas = 0, fallos = 0;
    const fecha = rxFuelFecha;
    // Catalogo de sensores de la flota: se pide una sola vez y sirve para
    // reconocer el sensor de combustible aunque el parametro del mensaje
    // llegue con una clave que no sea el nombre.
    let cat = {};
    try { cat = await rxFuelCatalogo(); } catch (_) { cat = {}; }
    for (const u of lista) {
        if (token && token.cancelado) break;
        const raw = u.u || u;
        // Catalogo de sensores: el de la flota si esta, si no el de la unidad.
        let sens = (cat[String(u.id)] && typeof cat[String(u.id)] === 'object') ? cat[String(u.id)] : null;
        if (!sens) {
            let rs = raw && (raw.sens || raw.sensors);
            if (typeof rs === 'string') { try { rs = JSON.parse(rs); } catch (_) { rs = null; } }
            if (rs && typeof rs === 'object') sens = rs;
        }
        const claves = rxFuelClaves(sens);
        // Clave manual: si el operador sabe como se llama el parametro del
        // nivel (el diagnostico lo muestra), se reconoce sin mas.
        if (opts && opts.sensor) claves[String(opts.sensor)] = 1;
        // v8.16: capacidad real de los tanques de ESTA unidad (suma de las
        // tablas de calibracion), para que el detector no confunda una caida
        // grande con un sensor perdido.
        let capU = 0;
        try {
            const sensU = (typeof combSensoresComb === 'function') ? combSensoresComb(sens) : {};
            Object.keys(sensU).forEach((k) => { capU += Number(sensU[k].cap) || 0; });
        } catch (_) { capU = 0; }
        const optsU = (capU > 0) ? Object.assign({}, opts, { capacidadL: Math.max(120, capU * 1.15) }) : opts;
        let msgs = [];
        try { msgs = await rxFuelFetch(u.id, desde, hasta, token); }
        catch (err) {
            if (errores.length < 5) errores.push((u.eco ? (u.eco + ': ') : '') + ((err && err.message) || err));
            hechas++;
            if (onProg) onProg(hechas, lista.length, filas.length, u.eco);
            continue;
        }
        const muestras = [];
        for (const m of msgs) { const x = rxFuelMsg(m, sens, claves); if (x) muestras.push(x); }
        if (muestras.some((m) => m.fuel != null)) conSensor++; else sinSensor++;
        // Diagnostico del sensor: distancia vs nivel (defectuoso/alterado).
        const met = rxFuelMetricas(muestras);
        const ver = rxFuelVeredicto(met, opts);
        // Sin nivel: se listan las claves de parametro vistas para poder
        // calibrar (si el sensor se llama distinto).
        let detalle = ver.detalle;
        if (!met.n) {
            const pv = rxFuelParamsVistos(msgs, 6);
            if (pv.length) detalle = 'sin nivel; params: ' + pv.join(', ');
        }
        if (ver.malo) fallos++;
        sensores.push([
            u.eco || String(u.id),
            rxInfFmt(met.km),
            (met.drop == null ? '-' : rxInfFmt(met.drop)),
            (met.l100 == null ? '-' : rxInfFmt(met.l100)),
            met.n,
            ver.estado,
            detalle
        ]);
        const evs = rxFuelDetecta(muestras, optsU);
        for (const e of evs) {
            // En la convergencia con carnada solo entran los eventos firmes del
            // detector nuevo (los candidatos con salvedades no deben formar
            // puntos). Los eventos del detector clasico no traen `firme`.
            if (opts && opts.soloFirmes && e.firme === false) continue;
            const verTxt = e.veredicto
                ? (((typeof COMB_VIVO_TXT !== 'undefined' && COMB_VIVO_TXT[e.veredicto]) || e.veredicto) +
                   (e.puntaje != null ? ' ' + e.puntaje + '/7' : ''))
                : '-';
            filas.push([
                u.eco || String(u.id),
                fecha(e.desde),
                rxInfFmt(e.litros),
                e.min,
                rxInfFmt(e.vel),
                (e.motor === true ? 'Encendido' : (e.motor === false ? 'Apagado' : '-')),
                (e.lat != null && e.lon != null) ? (e.lat.toFixed(5) + ', ' + e.lon.toFixed(5)) : '',
                rxFuelZona(e.lat, e.lon),
                verTxt
            ]);
            if (filas.length >= RX_FUEL_MAX_EV) break;
            // v8.17: detalle (serie + traza + chofer) para la grafica, el mapa
            // y el correo. Las muestras ya estan en memoria: no cuesta una
            // peticion extra.
            if (incidencias.length < RX_FUEL_DET_MAX) {
                let placa = '';
                try { const inf = (typeof parseUnitName === 'function') ? parseUnitName(raw) : null; placa = (inf && inf.placa) || ''; } catch (_) { placa = ''; }
                incidencias.push(rxFuelDetalleMuestras(u.eco || String(u.id), u.id, e, muestras, {
                    ubi: rxFuelZona(e.lat, e.lon), placa: placa, fuente: 'sensor'
                }));
            }
        }
        hechas++;
        if (onProg) onProg(hechas, lista.length, filas.length, u.eco);
        await (typeof rxGeoInfYield === 'function' ? rxGeoInfYield() : new Promise((x) => setTimeout(x, 0)));
    }
    filas.sort((a, b) => String(b[1]).localeCompare(String(a[1])));
    // Los peores sensores primero, para que el diagnostico salte a la vista.
    sensores.sort((a, b) => {
        const pa = /Defectuoso|Alterado/.test(a[5]) ? 0 : (/Revisar/.test(a[5]) ? 1 : 2);
        const pb = /Defectuoso|Alterado/.test(b[5]) ? 0 : (/Revisar/.test(b[5]) ? 1 : 2);
        return (pa - pb) || String(a[0]).localeCompare(String(b[0]), 'es');
    });
    // Tablas: las perdidas (si hay) y siempre el diagnostico de sensores.
    const tablas = [];
    if (filas.length) tablas.push({ idx: 0, name: 'perdidas', label: 'Perdidas', cols: RX_FUEL_COLS.slice(), filas: filas });
    tablas.push({ idx: tablas.length, name: 'sensores', label: 'Sensores', cols: RX_FUEL_SENS_COLS.slice(), filas: sensores });
    // Orden de las incidencias: igual que la tabla (mas reciente primero).
    incidencias.sort((a, b) => b.t - a.t);
    // Tabla activa: las perdidas si las hay; si no, el diagnostico.
    const activa = filas.length ? { cols: RX_FUEL_COLS.slice(), filas: filas } : { cols: RX_FUEL_SENS_COLS.slice(), filas: sensores };
    return {
        cols: activa.cols,
        filas: activa.filas,
        tablas: tablas,
        incidencias: incidencias, incidenciasTotal: filas.length,
        trozos: 0, hechos: hechas, objetos: lista.length, alcance: 'fuel',
        fallos: errores.length, errores: errores, cacheados: 0, lleno: false,
        conSensor: conSensor, sinSensor: sinSensor, sensoresFallo: fallos, ms: Date.now() - t0
    };
}
// Etiqueta de la plantilla integrada (aparece en la lista de la pantalla).
const RX_FUEL_TPL = { rid: '__fuel__', id: '__fuel__', nombre: 'Perdida de combustible', fuel: true };
function rxFuelEsTpl(tpl) { return !!(tpl && tpl.fuel); }
// Mejor plantilla de la plataforma que parece de combustible (fallback cuando
// ninguna unidad publica sensor de nivel).
function rxFuelTplCombustible(plantillas) {
    const re = /(COMBUSTIBLE|FUEL|CONSUMO|TANQUE|DIESEL|GASOLINA|RELLENO|CARGA)/i;
    return (plantillas || []).filter((t) => t && !t.fuel && re.test(String(t.nombre)))[0] || null;
}
// ── Descargas de la PLATAFORMA ──────────────────────────────────────────
// El mejor detector de descargas es el de la propia plataforma: sus informes
// con la tabla de nivel de combustible calculan llenados/descargas con la
// configuracion real del sensor (p. ej. "DIESEL TOTAL"), columnas tipo
// "Nivel de combustible inicial/final" y "Descargado".
//
// Aqui se busca, entre las plantillas del operador, una que traiga esa tabla y
// se ejecuta con el MISMO motor de informes (rxInfCorre). Asi el resultado del
// informe de combustible es el de la plataforma, no una relectura del sensor.
// Se reconoce la tabla por su nombre, su etiqueta o sus columnas.
function rxFuelTablaDescarga(info) {
    const tablas = (info && info.tablas) ? info.tablas : [];
    for (const tb of tablas) {
        const txt = norm([tb.n, tb.l, (tb.etiquetas || []).join(' '), (tb.claves || []).join(' ')].join(' '));
        if (/(DESCARG|THEFT|NIVEL[_\s]*DE[_\s]*COMBUSTIBLE|COMBUSTIBLE[_\s]*(INICIAL|FINAL)|INITIAL[_\s]*FUEL|FINAL[_\s]*FUEL|BEGIN[_\s]*BALANCE|END[_\s]*BALANCE|FUEL[_\s]*LEVEL|LLENADO|FILLING)/.test(txt)) return tb;
    }
    return null;
}
// Busca la plantilla de descargas (una sola vez por lista de plantillas).
// Devuelve { tpl, info, tabla } o null. Cachea el resultado en RX_INF.fuel._desc
// (undefined = no buscado aun).
async function rxFuelTplDescarga(plantillas) {
    if (RX_INF.fuel._desc !== undefined) return RX_INF.fuel._desc;
    const lista = (plantillas || []).filter((t) => t && !t.fuel);
    const re = /FUEL|COMBUSTIBLE|COMB|DIESEL|GASOLINA|DESCARGA|ROBO|TANQUE|CONSUMO|RELLENO|LLENADO|CARGA/i;
    const prio = lista.filter((t) => re.test(String(t.nombre)));
    const orden = prio.concat(lista.filter((t) => prio.indexOf(t) < 0));
    RX_INF.fuel._desc = null;
    for (const t of orden.slice(0, 60)) {
        let info = null;
        try { info = rxInfPlantillaInfo(await rxInfDatosPlantilla(t), t.id); } catch (_) { info = null; }
        if (!info) continue;
        // La tabla de nivel de combustible es POR UNIDAD. Una plantilla de
        // geocercas que tambien traiga alguna columna de combustible se
        // descarta: ejecutarla por geocerca da "code 4".
        if (info.esGeo) continue;
        const tb = rxFuelTablaDescarga(info);
        if (tb) { RX_INF.fuel._desc = { tpl: t, info: info, tabla: tb }; break; }
    }
    return RX_INF.fuel._desc;
}
function rxFuelUsaPlataforma() {
    return RX_INF.fuel.fuente !== 'sensor' && !!RX_INF.fuel._desc;
}
// ── Descargas de la plataforma: filas con unidad, ubicacion y duracion ──
// 14 columnas: es el tope que pinta la tabla de la pantalla. "Veredicto" y
// "Motivo" son lo que separa un robo de un artefacto del sensor.
const RX_FUEL_DESC_COLS = ['Unidad', 'Ubicaci\u00f3n', 'Coordenadas', 'Inicio', 'Fin', 'Duraci\u00f3n', 'Litros', 'Nivel inicial', 'Nivel final', 'L por minuto', 'Sospecha', 'Sensor', 'Veredicto', 'Motivo'];
const RX_FUEL_LUG_COLS = ['Coordenadas', 'Ubicaci\u00f3n', 'Unidades', 'Eventos', 'Litros', '\u00daltimo', 'Sospecha'];
// Criterios (salen del analisis del export real de 3.562 filas):
const RX_FUEL_TASA = 3;          // L/min: una extraccion con la unidad parada baja a este ritmo o mas
const RX_FUEL_LARGA_S = 1800;    // mas de 30 min ya no es extraccion rapida
const RX_FUEL_RITMO_MAX = 150;    // L/min: mas rapido que esto parece un salto del sensor, no una extraccion
const RX_FUEL_FUSION_S = 600;    // eventos del mismo sensor a <= 10 min y con el nivel continuo = uno
const RX_FUEL_CONT_L = 2;        // litros de diferencia para decir "nivel continuo"
const RX_FUEL_FALLA_L = 0.5;     // nivel final por debajo = el sensor perdio la senal
const RX_FUEL_REINC_M = 150;     // "mismo lugar"
const RX_FUEL_CONV_M = 30;       // convergencia de unidades distintas
const RX_FUEL_MAX_REL = 3000;    // tope para el cruce O(n^2) de lugares
// Fecha/hora tolerante: "AAAA-MM-DD HH:MM:SS", "DD.MM.AAAA", "DD/MM/AAAA" o
// "MM/DD/AA" (asi sale el CSV de la plataforma: 10/14/26 13:22). Cuando la
// celda trae `v` (epoch) NO se usa esto: es solo el respaldo.
function rxFuelParseFecha(s) {
    if (s == null) return null;
    const t = String(s).trim();
    if (!t) return null;
    let m = t.match(/(\d{4})[-.\/](\d{1,2})[-.\/](\d{1,2})[ T](\d{1,2}):(\d{2})(?::(\d{2}))?/);
    if (m) return new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +(m[6] || 0)).getTime();
    m = t.match(/(\d{1,2})[-.\/](\d{1,2})[-.\/](\d{2,4})[ T](\d{1,2}):(\d{2})(?::(\d{2}))?/);
    if (m) {
        const a = +m[1], b = +m[2];
        const y = (m[3].length === 2) ? 2000 + (+m[3]) : +m[3];
        let d = a, mo = b;
        // Mes/dia si es inequivoco (el segundo no cabe como mes) o si es el
        // formato corto con "/" y anio de 2 digitos; en lo demas, dia/mes.
        if (a <= 12 && b > 12) { mo = a; d = b; }
        else if (m[3].length === 2 && t.indexOf('/') >= 0 && a <= 12) { mo = a; d = b; }
        return new Date(y, mo - 1, d, +m[4], +m[5], +(m[6] || 0)).getTime();
    }
    const d = new Date(t);
    return isFinite(d.getTime()) ? d.getTime() : null;
}
// Indices de las columnas de la tabla de descargas (por etiqueta o clave
// interna: Comienzo/Hora, Descargado, Nivel inicial/final, Sensor...).
function rxFuelMapeaColsDescarga(cols) {
    const out = { ini: -1, fin: -1, ubi: -1, litros: -1, iniNiv: -1, finNiv: -1, sensor: -1, vel: -1 };
    (cols || []).forEach((c, i) => {
        const n = rxInfNombreCol(c);
        if (out.ini < 0 && /^(COMIENZ|COMENZ|TIME_BEGIN|TIME BEGIN|TIEMPO_INICIO|FECHA_INICIO|INICIO)/.test(n)) out.ini = i;
        if (out.fin < 0 && /^(HORA|TIME_END|TIME END|TIEMPO_FIN|FECHA_FIN|FIN)/.test(n)) out.fin = i;
        if (out.ubi < 0 && /(UBICACI|LOCATION|POSICION|LUGAR|DIRECCI|ADDRESS)/.test(n)) out.ubi = i;
        if (out.litros < 0 && /(DESCARG|THEFT|VOLUMEN|LITROS|CONSUMID|FILLED|LLENADO)/.test(n)) out.litros = i;
        if (out.iniNiv < 0 && /(NIVEL.*INICIAL|COMBUSTIBLE.*INICIAL|FUEL.*LEVEL.*BEGIN|BEGIN.*BALANCE)/.test(n)) out.iniNiv = i;
        if (out.finNiv < 0 && /(NIVEL.*FINAL|COMBUSTIBLE.*FINAL|FUEL.*LEVEL.*(END|THEFTED)|END.*BALANCE)/.test(n)) out.finNiv = i;
        if (out.sensor < 0 && /SENSOR/.test(n)) out.sensor = i;
        if (out.vel < 0 && /(VELOCIDAD|SPEED)/.test(n)) out.vel = i;
    });
    return out;
}
// La tabla de descargas dentro de lo que devolvio una ejecucion.
function rxFuelTablaSalida(r) {
    const tabs = (r && r.tablas) ? r.tablas : [];
    for (const t of tabs) {
        if (/THEFT|DESCARG/i.test(String(t.name || '') + ' ' + String(t.label || ''))) return t;
    }
    if (tabs.length) return tabs[0];
    return (r && r.cols && r.cols.length)
        ? { cols: r.cols, filas: r.filas || [], name: 'descargas', label: 'Descargas' } : null;
}
// ── Descargas de la plataforma: analisis anti falsos positivos ──────────
// El informe nativo de descargas NO se puede usar tal cual (se midio sobre un
// export de 3.562 filas / 87 unidades):
//   - un mismo evento sale hasta 3 veces (IZQ, DER y DIESEL TOTAL, que ya es
//     la suma de los dos): 878 mil L reales eran 652 mil;
//   - el sensor que "cae a 0" (se desconecta) cuenta como un tanque vaciado;
//   - las bajadas lentas (equipo de frio, ralenti, deriva) cuentan como robo;
//   - Excel se come las horas >= 24 y los segundos de la hora.
// Aqui cada fila se convierte en un evento, se unen los sensores, se juzga con
// el algoritmo propio (fragmento 56, comb*) y solo lo que parece robo va a la
// tabla principal; lo demas queda en "Descartados" con su motivo.
function rxFuelDist(lat1, lon1, lat2, lon2) {
    if (lat1 == null || lon1 == null || lat2 == null || lon2 == null) return Infinity;
    try {
        if (typeof haversine === 'function') { const d = haversine(lat1, lon1, lat2, lon2); if (isFinite(d)) return d; }
    } catch (_) { /* noop */ }
    const rad = Math.PI / 180, R = 6371000;
    const dy = (lat2 - lat1) * rad, dx = (lon2 - lon1) * rad * Math.cos(((lat1 + lat2) / 2) * rad);
    return R * Math.sqrt(dx * dx + dy * dy);
}
// Duracion legible; con dias ("1d 0:29:00") porque Excel convierte "24:29:00"
// en una hora del dia y se pierde el dia.
function rxFuelFmtDur(seg) {
    const s = Math.max(0, Math.round(Number(seg) || 0));
    const d = Math.floor(s / 86400);
    const r = rxInfFmtDur(s % 86400);
    return d ? (d + 'd ' + r) : r;
}
function rxFuelFmtN(n, dec, coma) {
    if (n == null || !isFinite(n)) return '';
    const t = Number(n).toFixed(dec);
    return coma ? t.replace('.', ',') : t;
}
// La plataforma escribe los litros con su separador ("24,55 l" o "24.55 l").
function rxFuelUsaComa(evs) {
    for (const e of (evs || [])) {
        const t = String((e && e.rawL) || '');
        if (/\d,\d{1,2}(?!\d)/.test(t)) return true;
        if (/\d\.\d{1,2}(?!\d)/.test(t)) return false;
    }
    return false;
}
// Una fila de la tabla de descargas -> evento. Si la celda de hora trae su
// epoch exacto (`v`) se usa ese: el texto no lleva segundos y puede venir en
// dia/mes o mes/dia. Coordenadas: las de la celda de ubicacion.
function rxFuelEvDesc(f, idx, cr, vr, eco, uid) {
    const cel = (k) => (idx[k] >= 0 && f[idx[k]] != null) ? String(f[idx[k]]) : '';
    const epoch = (k) => {
        if (idx[k] < 0) return null;
        for (const p of (vr || [])) if (p && p[0] === idx[k]) return p[1] * 1000;
        return null;
    };
    const ini = cel('ini'), fin = cel('fin');
    let ms0 = epoch('ini'), ms1 = epoch('fin');
    const exacto = (ms0 != null && ms1 != null);
    if (ms0 == null) ms0 = rxFuelParseFecha(ini);
    if (ms1 == null) ms1 = rxFuelParseFecha(fin);
    let durSeg = (ms0 != null && ms1 != null && ms1 >= ms0) ? (ms1 - ms0) / 1000 : null;
    // Sin segundos y en el mismo minuto: la plataforma redondeo; se toma 60 s
    // (cota alta de duracion = ritmo prudente) en vez de "caida instantanea".
    if (durSeg === 0 && !exacto) durSeg = 60;
    const lista = cr || [];
    const c = (idx.ubi >= 0 ? lista.filter((x) => x.i === idx.ubi)[0] : null) || lista[0];
    return {
        eco: eco, uid: (uid == null ? null : String(uid)), ubi: cel('ubi'), lat: c ? c.lat : null, lon: c ? c.lon : null,
        ini: ini, fin: fin, ms0: ms0, ms1: ms1, durSeg: durSeg,
        litros: rxInfNum(cel('litros')), iniNiv: rxInfNum(cel('iniNiv')), finNiv: rxInfNum(cel('finNiv')),
        vel: rxInfNum(cel('vel')), sensor: cel('sensor'), rawL: cel('litros'),
        n: 1, sensores: cel('sensor') ? [cel('sensor')] : [], noCuadra: false, fusion: 0
    };
}
// Varios sensores de la MISMA unidad con el mismo inicio/fin (+-60 s) son un
// solo evento. Se toma una sola cifra: DIESEL TOTAL si existe (ya es la suma
// de IZQ y DER) o, si no, el mayor de los sensores. Si TOTAL no cuadra con
// IZQ + DER (mas de 2 L o 5 %) los sensores se contradicen y se marca.
function rxFuelUneSensores(evs) {
    const porU = new Map();
    for (const e of (evs || [])) {
        const k = String(e.eco);
        if (!porU.has(k)) porU.set(k, []);
        porU.get(k).push(e);
    }
    const out = [];
    for (const lista of porU.values()) {
        lista.sort((a, b) => (a.ms0 || 0) - (b.ms0 || 0));
        const grupos = [];
        for (const e of lista) {
            let g = null;
            if (e.ms0 != null) {
                for (let i = grupos.length - 1; i >= 0 && i >= grupos.length - 8; i--) {
                    const x = grupos[i];
                    if (x.ms0 != null && Math.abs(e.ms0 - x.ms0) <= 60000 &&
                        Math.abs((e.ms1 != null ? e.ms1 : e.ms0) - (x.ms1 != null ? x.ms1 : x.ms0)) <= 60000) { g = x; break; }
                }
            }
            if (g) g.m.push(e); else grupos.push({ ms0: e.ms0, ms1: e.ms1, m: [e] });
        }
        for (const g of grupos) {
            const m = g.m;
            if (m.length === 1) { out.push(m[0]); continue; }
            const esTotal = (x) => /(TOTAL|SUMA)/.test(norm(x.sensor || ''));
            const tot = m.filter(esTotal);
            const comp = m.filter((x) => !esTotal(x));
            let rep = tot[0];
            if (!rep) rep = m.slice().sort((a, b) => (b.litros || 0) - (a.litros || 0))[0];
            const r = Object.assign({}, rep);
            r.n = m.length;
            const nom = {};
            m.forEach((x) => { if (x.sensor) nom[x.sensor] = 1; });
            r.sensores = Object.keys(nom);
            if (tot[0] && comp.length >= 2) {
                const suma = comp.reduce((a, x) => a + (x.litros || 0), 0);
                if (Math.abs(suma - (tot[0].litros || 0)) > Math.max(2, 0.05 * (tot[0].litros || 0))) r.noCuadra = true;
            }
            out.push(r);
        }
    }
    return out;
}
// Una extraccion sostenida que el sensor parte en trozos (misma unidad, mismo
// sensor, a <= 10 min y con el nivel continuo) es UN evento con su total.
function rxFuelFusionaContiguas(evs) {
    const porK = new Map();
    for (const e of (evs || [])) {
        const k = e.eco + '|' + (e.sensor || '');
        if (!porK.has(k)) porK.set(k, []);
        porK.get(k).push(e);
    }
    const out = [];
    for (const lista of porK.values()) {
        lista.sort((a, b) => (a.ms0 || 0) - (b.ms0 || 0));
        let cur = null;
        for (const e of lista) {
            if (cur && cur.ms1 != null && e.ms0 != null &&
                (e.ms0 - cur.ms1) / 1000 <= RX_FUEL_FUSION_S &&
                e.iniNiv != null && cur.finNiv != null && Math.abs(e.iniNiv - cur.finNiv) <= RX_FUEL_CONT_L) {
                cur.litros += (e.litros || 0);
                cur.finNiv = e.finNiv;
                cur.fin = e.fin;
                cur.ms1 = Math.max(cur.ms1, e.ms1 != null ? e.ms1 : e.ms0);
                cur.durSeg = (cur.ms1 - cur.ms0) / 1000;
                cur.fusion++;
                if (e.noCuadra) cur.noCuadra = true;
            } else {
                if (cur) out.push(cur);
                cur = Object.assign({}, e);
            }
        }
        if (cur) out.push(cur);
    }
    return out;
}
// Veredicto de UN evento. Pre-filtros propios (los que la plataforma no ve) y
// despues el algoritmo del fragmento 56 (combEvaluaEvento): ruido, escalon de
// sensor, fuga/consumo lento y descarga no autorizada, con su puntaje 0-9.
// `ctx` trae lo que solo se sabe mirando el conjunto (recurrencia, convergencia).
function rxFuelEvalDescarga(e, cfg, ctx) {
    const c = cfg || {};
    const x = ctx || {};
    const umbral = (Number(c.litros) > 0) ? Number(c.litros) : 10;
    const tasaMin = (Number(c.tasa) > 0) ? Number(c.tasa) : RX_FUEL_TASA;
    const velMax = (c.vel == null || !isFinite(Number(c.vel))) ? 3 : Number(c.vel);
    const L = (e && e.litros != null) ? e.litros : null;
    const dur = (e && e.durSeg != null) ? e.durSeg : null;
    const tasa = (L != null && dur != null && dur > 0) ? (L / (dur / 60)) : null;
    const res = (ver, mot, rel, r) => ({
        veredicto: ver, motivo: mot, relevante: !!rel, tasa: tasa,
        nivel: r ? r.nivel : '', puntaje: r ? r.puntaje : 0, firme: !!(r && r.firme)
    });
    const f1 = (n) => rxInfFmt(Math.round(n * 10) / 10);
    if (L == null || !isFinite(L) || L <= 0) return res('Sin dato', 'la plataforma no dio litros', false);
    if (L < umbral) return res('Menor al umbral', 'baja ' + f1(L) + ' L, menos del m\u00ednimo de ' + f1(umbral) + ' L', false);
    // El sensor que cae a 0 se desconecto: un tanque no se vacia del todo.
    if ((e.finNiv != null && e.finNiv <= RX_FUEL_FALLA_L && (e.iniNiv == null || e.iniNiv >= umbral)) ||
        (e.iniNiv != null && e.iniNiv > 0 && L >= e.iniNiv * 0.98)) {
        return res('Falla de sensor', 'el nivel cae a ' + f1(e.finNiv == null ? 0 : e.finNiv) + ' L (desde ' + f1(e.iniNiv == null ? L : e.iniNiv) + ' L): el sensor perdi\u00f3 la se\u00f1al, no se vaci\u00f3 el tanque', false);
    }
    if (e.noCuadra) return res('Sensores no cuadran', 'DIESEL TOTAL no coincide con IZQ + DER: la lectura no es confiable', false);
    if (e.vel != null && e.vel > velMax) {
        return res('En movimiento', 'iba a ' + f1(e.vel) + ' km/h (l\u00edmite ' + f1(velMax) + '): el nivel se mueve con el tanque, no es extracci\u00f3n', false);
    }
    if (typeof combEvaluaEvento !== 'function') {
        return res('Sospechoso', 'sin motor de veredicto', true);
    }
    const r = combEvaluaEvento({
        litros: L, durSeg: (dur != null ? dur : 60), geocerca: e.ubi || '',
        lat: e.lat, lon: e.lon, velIni: e.vel, t: (e.ms0 != null ? e.ms0 / 1000 : null)
    }, { opts: { litrosMin: umbral }, recurrencia: x.recurrencia || 0, carnada: x.carnada || 0 });
    const ev = r.evidencia || '';
    if (r.veredicto === 'ruido') return res('Menor al umbral', ev, false, r);
    if (r.veredicto === 'error_sensor') return res('Falla de sensor', ev, false, r);
    if (r.veredicto === 'fuga') return res('Consumo o fuga lenta', ev + ' (equipo de fr\u00edo, ralent\u00ed o deriva; no es extracci\u00f3n)', false, r);
    if (r.veredicto === 'llenado_contiguo') return res('Llenado cercano', ev, false, r);
    // descarga_no_autorizada: robo solo si es rapida y firme; si no, a revisar.
    if (dur != null && dur > RX_FUEL_LARGA_S) return res('Sospechoso', ev + ' (dura m\u00e1s de 30 min: revisar)', true, r);
    if (tasa != null && tasa < tasaMin) return res('Sospechoso', ev + ' (ritmo menor a ' + f1(tasaMin) + ' L/min: revisar)', true, r);
    // Un salto de cientos de L/min es mas probable un escalon del sensor que
    // una bomba: se deja a revisar, no como robo probable.
    if (tasa != null && tasa > RX_FUEL_RITMO_MAX) {
        return res('Sospechoso', ev + ' (' + f1(tasa) + ' L/min es un ritmo muy alto: puede ser un salto del sensor)', true, r);
    }
    return res(r.firme ? 'Robo probable' : 'Sospechoso', ev, true, r);
}
// Lugares repetidos y convergencia entre las descargas que parecen robo:
// e.lugarN = descargas a <= 150 m (incluida la propia), e.lugarU = unidades
// distintas ahi, e.convU = OTRAS unidades a <= 30 m el mismo dia.
function rxFuelReincidencia(rel) {
    const lista = (rel || []).filter((e) => e.lat != null && e.lon != null).slice(0, RX_FUEL_MAX_REL);
    for (const e of lista) {
        let n = 0; const u = {}, cv = {};
        for (const o of lista) {
            const d = rxFuelDist(e.lat, e.lon, o.lat, o.lon);
            if (d <= RX_FUEL_REINC_M) { n++; u[o.eco] = 1; }
            if (o.eco !== e.eco && d <= RX_FUEL_CONV_M && e.ms0 != null && o.ms0 != null &&
                Math.abs(e.ms0 - o.ms0) <= 86400000) cv[o.eco] = 1;
        }
        e.lugarN = n; e.lugarU = Object.keys(u).length; e.convU = Object.keys(cv).length;
    }
    return lista;
}
// Pipeline completo y puro: eventos crudos -> robos, descartados y lugares.
function rxFuelAnalizaDescargas(evs, cfg) {
    const crudos = (evs || []).length;
    const base = rxFuelFusionaContiguas(rxFuelUneSensores(evs));
    base.forEach((e) => { e.cls = rxFuelEvalDescarga(e, cfg, null); });
    const rel = base.filter((e) => e.cls.relevante);
    rxFuelReincidencia(rel);
    // Segunda pasada: con la recurrencia y la convergencia el puntaje de
    // sospecha cambia (la clase no: no se escala nada por repetirse).
    for (const e of rel) {
        if (e.lugarN > 1 || e.convU > 0) {
            const c2 = rxFuelEvalDescarga(e, cfg, { recurrencia: e.lugarN, carnada: e.convU > 0 ? e.convU + 1 : 0 });
            e.cls.nivel = c2.nivel; e.cls.puntaje = c2.puntaje;
        }
        const extra = [];
        if (e.lugarN > 1) extra.push('lugar repetido: ' + e.lugarN + ' descargas de ' + e.lugarU + ' unidad(es) a ' + RX_FUEL_REINC_M + ' m');
        if (e.convU > 0) extra.push('convergen ' + (e.convU + 1) + ' unidades a ' + RX_FUEL_CONV_M + ' m el mismo d\u00eda');
        if (e.fusion) extra.push('une ' + (e.fusion + 1) + ' ca\u00eddas seguidas');
        if (extra.length) e.cls.motivo += ' \u00b7 ' + extra.join(' \u00b7 ');
    }
    const prio = { 'Robo probable': 0, 'Sospechoso': 1 };
    const porFecha = (a, b) => (b.ms0 || 0) - (a.ms0 || 0);
    rel.sort((a, b) => (prio[a.cls.veredicto] - prio[b.cls.veredicto]) || porFecha(a, b));
    const desc = base.filter((e) => !e.cls.relevante).sort(porFecha);
    return {
        rel: rel, desc: desc, crudos: crudos, unidos: base.length,
        robos: rel.filter((e) => e.cls.veredicto === 'Robo probable').length,
        sospechas: rel.filter((e) => e.cls.veredicto === 'Sospechoso').length,
        litrosRobo: rel.reduce((a, e) => a + (e.litros || 0), 0)
    };
}
// Fila de la tabla (RX_FUEL_DESC_COLS) para un evento ya evaluado.
function rxFuelFilaDesc(e, coma) {
    const L = (n) => (n == null ? '' : rxFuelFmtN(n, 2, coma) + ' l');
    const cls = e.cls || {};
    return [
        e.eco, e.ubi, (e.lat != null && e.lon != null) ? (e.lat.toFixed(5) + ', ' + e.lon.toFixed(5)) : '',
        e.ini, e.fin, (e.durSeg != null ? rxFuelFmtDur(e.durSeg) : '-'),
        L(e.litros), L(e.iniNiv), L(e.finNiv),
        (cls.tasa != null ? rxFuelFmtN(cls.tasa, 1, coma) : '-'),
        (cls.relevante && cls.nivel) ? (cls.nivel + ' (' + cls.puntaje + ')') : '-',
        (e.sensores && e.sensores.length > 1 && /TOTAL/.test(norm(e.sensor || '')))
            ? e.sensor : (e.sensores && e.sensores.length ? e.sensores.join(' + ') : (e.sensor || '')),
        cls.veredicto || '', cls.motivo || ''
    ];
}
// Puntos donde se repite la perdida (>= 2 descargas a <= 150 m): es lo que
// separa "un camion que perdio" de "un sitio donde roban".
function rxFuelLugares(rel, coma) {
    const grupos = [];
    for (const e of (rel || []).slice(0, RX_FUEL_MAX_REL)) {
        if (e.lat == null || e.lon == null) continue;
        let g = null;
        for (const x of grupos) { if (rxFuelDist(x.lat, x.lon, e.lat, e.lon) <= RX_FUEL_REINC_M) { g = x; break; } }
        if (!g) { g = { lat: e.lat, lon: e.lon, n: 0, uni: {}, litros: 0, ult: -1, ultTxt: '', ubi: {}, pun: -1, nivel: '' }; grupos.push(g); }
        g.n++; g.uni[e.eco] = 1; g.litros += (e.litros || 0);
        if ((e.ms0 || 0) > g.ult) { g.ult = e.ms0 || 0; g.ultTxt = e.ini; }
        if (e.ubi) g.ubi[e.ubi] = (g.ubi[e.ubi] || 0) + 1;
        if (e.cls && e.cls.puntaje > g.pun) { g.pun = e.cls.puntaje; g.nivel = e.cls.nivel; }
    }
    return grupos.filter((g) => g.n >= 2).sort((a, b) => b.litros - a.litros).map((g) => {
        const ub = Object.keys(g.ubi).sort((a, b) => g.ubi[b] - g.ubi[a])[0] || '';
        return [g.lat.toFixed(5) + ', ' + g.lon.toFixed(5), ub, Object.keys(g.uni).length, g.n,
            rxFuelFmtN(g.litros, 1, coma) + ' l', g.ultTxt, g.nivel ? (g.nivel + ' (' + g.pun + ')') : '-'];
    });
}
// Recoge los eventos crudos de la plantilla de descargas, unidad por unidad y
// por trozos. Es la base comun del reporte de perdidas y del de convergencia
// con carnada: cada uno los analiza a su manera.
async function rxFuelRecolecta(tpl, unidades, desde, hasta, def, onProg, token) {
    const lista = (unidades || []).slice(0, RX_FUEL_MAX_U);
    const evs = [];
    const errores = [];
    const trozos = rxGeoInfTrozos(desde, hasta, RX_INF_DIAS_TROZO * 86400).slice(0, RX_INF_MAX_TROZOS);
    let hechas = 0, fallos = 0, conDatos = 0;
    for (const u of lista) {
        if (token && token.cancelado) break;
        let nUni = 0;
        for (const tr of trozos) {
            if (token && token.cancelado || evs.length >= RX_FUEL_MAX_EV) break;
            let r;
            try { r = await rxInfEjecuta(tpl, { id: u.id, sec: '0' }, tr[0], tr[1], token, 0, def); }
            catch (e) {
                fallos++;
                if (errores.length < 5) errores.push((u.eco ? (u.eco + ': ') : '') + ((e && e.message) || e));
                continue;
            }
            if (r.error && r.error !== 'cancelado') {
                fallos++;
                if (errores.length < 5) errores.push((u.eco ? (u.eco + ': ') : '') + rxInfExplicaError(r.error));
                continue;
            }
            const tb = rxFuelTablaSalida(r);
            if (!tb) continue;
            const idx = rxFuelMapeaColsDescarga(tb.cols || []);
            const coords = tb.coords || [];
            const vals = tb.vals || [];
            for (let fi = 0; fi < (tb.filas || []).length; fi++) {
                const cr = coords[fi] || [];
                // Coordenadas de la celda de ubicacion (vienen en y/x).
                const ev = rxFuelEvDesc(tb.filas[fi], idx, cr, vals[fi], u.eco || String(u.id), u.id);
                evs.push(ev);
                nUni++;
                if (evs.length >= RX_FUEL_MAX_EV) break;
            }
        }
        if (nUni) conDatos++;
        hechas++;
        if (onProg) onProg(hechas, lista.length, evs.length, u.eco);
        await (typeof rxGeoInfYield === 'function' ? rxGeoInfYield() : new Promise((x) => setTimeout(x, 0)));
    }
    return {
        evs: evs, errores: errores, trozos: trozos.length, hechas: hechas, fallos: fallos,
        conDatos: conDatos, objetos: lista.length, lleno: evs.length >= RX_FUEL_MAX_EV
    };
}
// ¿Una descarga se recupero? Puro: recibe la serie de la unidad
// ({ t (s), niv: { clave: nivel } }) y mira si el nivel vuelve al de antes, o
// si otro tanque sube lo mismo (trasvase entre los dos depositos).
function rxFuelRecuperado(e, muestras, recMin) {
    const ini = (e && e.iniNiv != null) ? e.iniNiv : null;
    const ms0 = (e && e.ms0 != null) ? e.ms0 : null;
    const ms1 = (e && e.ms1 != null) ? e.ms1 : ms0;
    if (ini == null || ms0 == null) return { recuperado: false, transferencia: false, motivo: '' };
    const seg = Math.max(60, ((Number(recMin) > 0) ? Number(recMin) : 30) * 60);
    const tol = Math.max(2, Math.abs(Number(e.litros) || 0) * 0.05);
    const arr = (muestras || []).filter((x) => x && x.niv && x.t != null).slice().sort((a, b) => a.t - b.t);
    if (!arr.length) return { recuperado: false, transferencia: false, motivo: '' };
    // Muestra justo antes del evento: de que sensor habla.
    let pre = null;
    for (const x of arr) { if (x.t * 1000 <= ms0 + 60000) pre = x; else break; }
    if (!pre) return { recuperado: false, transferencia: false, motivo: '' };
    let key = null, best = Infinity;
    for (const k of Object.keys(pre.niv)) {
        const d = Math.abs(pre.niv[k] - ini);
        if (d < best) { best = d; key = k; }
    }
    if (key == null || best > Math.max(5, Math.abs(ini) * 0.15)) key = null;
    const fin = ms1 + seg * 1000;
    let recuperado = false, transferencia = false;
    for (const x of arr) {
        const t = x.t * 1000;
        if (t < ms1) continue;
        if (t > fin) break;
        if (key != null && x.niv[key] != null && x.niv[key] >= ini - tol) { recuperado = true; break; }
        if (key != null) {
            for (const k of Object.keys(pre.niv)) {
                if (k === key) continue;
                const v0 = pre.niv[k], v1 = x.niv[k];
                if (v0 != null && v1 != null && (v1 - v0) >= (Number(e.litros) || 0) * 0.8) { transferencia = true; break; }
            }
            if (transferencia) break;
        }
    }
    return {
        recuperado: recuperado, transferencia: transferencia,
        motivo: recuperado ? ('el nivel vuelve a ' + rxInfFmt(Math.round(ini * 10) / 10) + ' L') :
            (transferencia ? 'otro tanque sube lo mismo (trasvase)' : '')
    };
}
// Marca los eventos de descarga cuyo nivel se recupero (o fue un trasvase),
// leyendo el historial del sensor alrededor de cada uno. Cacheado y acotado;
// si no se puede leer, el evento se conserva.
async function rxFuelMarcaRecuperacion(evs, cfg, token) {
    const recMin = (cfg && cfg.recuperaMin) || 30;
    const lista = (evs || []).filter((e) => e && e.uid != null && e.ms0 != null && e.iniNiv != null);
    const out = { recuperados: [], vistos: 0, fallos: 0, truncado: false };
    if (!lista.length || typeof rxGeoInfCargaTrozo !== 'function') return out;
    let cat = {};
    try { cat = await rxFuelCatalogo(); } catch (_) { cat = {}; }
    const porU = new Map();
    for (const e of lista) { const k = String(e.uid); if (!porU.has(k)) porU.set(k, []); porU.get(k).push(e); }
    const MAXU = 250, MAXW = 60, MAXFETCH = 1200;   // tope de consultas de historial
    const uni = Array.from(porU.keys()).slice(0, MAXU);
    if (porU.size > MAXU) out.truncado = true;
    let fetchs = 0;
    const set = new Set();
    for (const uid of uni) {
        if (token && token.cancelado) break;
        const evsU = porU.get(uid);
        const sens = cat[uid] || null;
        const claves = rxFuelClaves(sens);
        const w = evsU.map((e) => [Math.floor(e.ms0 / 1000) - 60, Math.floor((e.ms1 != null ? e.ms1 : e.ms0) / 1000) + recMin * 60])
            .sort((a, b) => a[0] - b[0]);
        const win = [];
        for (const x of w) { const u = win[win.length - 1]; if (u && x[0] <= u[1]) u[1] = Math.max(u[1], x[1]); else win.push([x[0], x[1]]); }
        if (win.length > MAXW) { out.truncado = true; win.length = MAXW; }
        const muestras = [];
        for (const t of win) {
            if (token && token.cancelado) break;
            if (fetchs >= MAXFETCH) { out.truncado = true; break; }
            fetchs++;
            let r = null;
            try { r = await rxGeoInfCargaTrozo(uid, t[0], t[1], token); }
            catch (e) { r = { msgs: [], error: (e && e.message) || String(e) }; }
            if (r.error && r.error !== 'cancelado') { out.fallos++; continue; }
            for (const m of (r.msgs || [])) {
                const sm = rxFuelMsg(m, sens, claves);
                if (sm) muestras.push({ t: sm.t, niv: sm.niv });
            }
        }
        for (const e of evsU) {
            out.vistos++;
            const r = rxFuelRecuperado(e, muestras, recMin);
            if (r.recuperado || r.transferencia) {
                set.add(e);
                e.cls = {
                    veredicto: r.transferencia ? 'Trasvase entre tanques' : 'Nivel recuperado',
                    motivo: r.motivo, relevante: false, tasa: (e.cls ? e.cls.tasa : null),
                    nivel: '', puntaje: 0, firme: false
                };
            }
        }
        await (typeof rxGeoInfYield === 'function' ? rxGeoInfYield() : new Promise((x) => setTimeout(x, 0)));
    }
    out.recuperados = Array.from(set);
    return out;
}
// Pasa a descartados los eventos recuperados (compartido por la perdida y la
// convergencia con carnada).
async function rxFuelAplicaRecuperacion(an, cfg, token) {
    if (!an || !an.rel || !an.rel.length) return { n: 0, truncado: false };
    if (cfg && cfg.recuperaPlat === false) return { n: 0, truncado: false };
    const r = await rxFuelMarcaRecuperacion(an.rel, cfg, token);
    if (!r.recuperados.length) return { n: 0, truncado: r.truncado };
    const set = new Set(r.recuperados);
    an.desc = an.desc.concat(an.rel.filter((e) => set.has(e)));
    an.rel = an.rel.filter((e) => !set.has(e));
    an.robos = an.rel.filter((e) => e.cls && e.cls.veredicto === 'Robo probable').length;
    an.sospechas = an.rel.filter((e) => e.cls && e.cls.veredicto === 'Sospechoso').length;
    an.litrosRobo = an.rel.reduce((a, e) => a + (e.litros || 0), 0);
    return { n: r.recuperados.length, truncado: r.truncado };
}
// Corre la plantilla de descargas POR UNIDAD, une los sensores, juzga cada
// evento y devuelve: tabla principal (robos y sospechas), descartados y
// lugares repetidos.
async function rxFuelCorrePlataforma(tpl, unidades, desde, hasta, def, onProg, token, cfg) {
    const t0 = Date.now();
    // v8.18: criterios fijos de robo para la fuente plataforma. La plantilla
    // puede traer su propio minimo (20 L); aqui se exige el mismo corte que el
    // sensor para que las dos fuentes cuenten lo mismo.
    const conf = Object.assign({}, cfg || RX_INF.fuel, {
        litros: RX_FUEL_ROBO.litros,
        vel: RX_FUEL_ROBO.vel,
        recuperaMin: RX_FUEL_ROBO.recuperaMin,
        tasa: 3
    });
    const rec = await rxFuelRecolecta(tpl, unidades, desde, hasta, def, onProg, token);
    const evs = rec.evs;
    const an = rxFuelAnalizaDescargas(evs, conf);
    // Recuperacion: descarta lo que vuelve a subir al nivel (desniveles,
    // movimiento del tanque o trasvase entre los dos depositos).
    const recup = await rxFuelAplicaRecuperacion(an, conf, token);
    // v8.17: detalle de cada incidencia para las hojas (grafica + mapa + chofer).
    // Se baja una ventana corta por evento con el mismo lector del informe; el
    // tope evita que un informe de cientos de eventos dispare cientos de llamadas
    // sin control (RX_FUEL_DET_MAX).
    const incidencias = [];
    try {
        const porId = {};
        (unidades || []).forEach((o) => {
            const raw = o && (o.u || o);
            if (o && o.id != null) porId[String(o.id)] = raw;
        });
        for (const e of (an.rel || []).slice(0, RX_FUEL_DET_MAX)) {
            if (token && token.cancelado) break;
            // v8.18: hoja solo para robos firmes y >=25 L. Las sospechas se
            // quedan en la tabla (con su veredicto), no en el informe impreso.
            if (!e.cls || !e.cls.firme) continue;
            if (!(Number(e.litros) >= RX_FUEL_ROBO.litros)) continue;
            const uid = Number(e.uid);
            if (!uid || !e.ms0) continue;
            const raw = porId[String(e.uid)] || null;
            let sens = raw && (raw.sens || raw.sensors);
            if (typeof sens === 'string') { try { sens = JSON.parse(sens); } catch (_) { sens = null; } }
            const t0 = Math.floor((e.ms0 - 3600000) / 1000);
            const t1 = Math.floor(((e.ms1 || e.ms0) + 5400000) / 1000);
            let msgs = [];
            try { msgs = await rxFuelFetch(uid, t0, t1, token); } catch (_) { continue; }
            const claves = rxFuelClaves(sens);
            const muestras = [];
            for (const m of msgs) { const x = rxFuelMsg(m, sens, claves); if (x) muestras.push(x); }
            incidencias.push(rxFuelDetalleMuestras(e.eco, uid, {
                desde: e.ms0 / 1000, hasta: (e.ms1 || e.ms0) / 1000,
                litros: e.litros, min: e.durSeg ? e.durSeg / 60 : 0,
                lat: e.lat, lon: e.lon, nivelIni: e.iniNiv, nivelFin: e.finNiv,
                veredicto: (e.cls && e.cls.veredicto) || '',
                puntaje: (e.cls && e.cls.puntaje != null) ? e.cls.puntaje : null,
                firme: e.cls ? !!e.cls.firme : true
            }, muestras, { ubi: e.ubi, fuente: 'plataforma' }));
        }
    } catch (_) { /* noop */ }
    incidencias.sort((a, b) => b.t - a.t);
    const coma = rxFuelUsaComa(evs);
    const filasRel = an.rel.map((e) => rxFuelFilaDesc(e, coma));
    const filasDesc = an.desc.map((e) => rxFuelFilaDesc(e, coma));
    const lug = rxFuelLugares(an.rel, coma);
    const tablas = [];
    if (evs.length) {
        tablas.push({ idx: 0, name: 'robos', label: 'Robos y sospechas', cols: RX_FUEL_DESC_COLS.slice(), filas: filasRel });
        tablas.push({ idx: 1, name: 'descartados', label: 'Descartados', cols: RX_FUEL_DESC_COLS.slice(), filas: filasDesc });
        if (lug.length) tablas.push({ idx: 2, name: 'lugares', label: 'Lugares repetidos', cols: RX_FUEL_LUG_COLS.slice(), filas: lug });
    }
    return {
        cols: RX_FUEL_DESC_COLS.slice(), filas: filasRel, tablas: tablas,
        trozos: rec.trozos, hechos: rec.hechas, objetos: rec.objetos, alcance: 'plataforma',
        fallos: rec.fallos, errores: rec.errores, cacheados: 0, lleno: rec.lleno,
        conSensor: rec.conDatos, sinSensor: rec.objetos - rec.conDatos, ms: Date.now() - t0,
        robos: an.robos, sospechas: an.sospechas, descartados: an.desc.length,
        litrosRobo: an.litrosRobo, lugares: lug.length, crudos: an.crudos, unidos: an.unidos,
        recuperados: recup.n, recuperacionTruncada: recup.truncado, analisis: an,
        incidencias: incidencias, incidenciasTotal: (an.rel || []).length
    };
}
// Unidades a barrer cuando el alcance es "toda la flota". Conserva la
// referencia a la unidad cruda para leer su catalogo de sensores y el nombre
// completo (para el filtro por marca).
function rxFuelUnidadesTodas(desde) {
    const out = [];
    for (const u of (APP.unidades || [])) {
        if (!u || u.id == null) continue;
        let info = null;
        try { info = parseUnitName(u); } catch (_) { info = null; }
        let t = 0;
        try { t = (typeof unitState === 'function' ? (unitState(u).t || 0) : 0); } catch (_) { t = 0; }
        if (t > 0 && desde > 0 && t < desde) continue;
        out.push({
            id: String(u.id), eco: (info && (info.eco || info.clave)) || String(u.id),
            nombre: String(u.nm || u.name || ''), u: u, t: t
        });
    }
    out.sort((a, b) => (b.t || 0) - (a.t || 0));
    return out;
}
// Filtro por marca de sensor en el nombre de la unidad (p. ej. "(SC)"): solo
// se barren las unidades que la llevan, asi no se consulta toda la flota.
// Sin marca, pasan todas.
function rxFuelTieneMarca(o, marca) {
    const m = norm(marca || '');
    if (!m) return true;
    const raw = (o && o.u) || o || {};
    const txt = norm(String(raw.nm || raw.name || '') + ' ' + String((o && o.eco) || raw.nm || ''));
    return txt.indexOf(m) >= 0;
}
function rxFuelFiltraMarca(lista, marca) {
    const m = norm(marca || '');
    if (!m) return lista || [];
    return (lista || []).filter((o) => rxFuelTieneMarca(o, marca));
}

/* ====================== INFORMES POR PLANTILLA: UI ====================== */
// Pantalla por pasos: 1) elegir plantilla  2) periodo  3) objetos/filtros
// 4) ejecutar y ver resultados con sus salidas. Todo lo que muestra el boton
// "Ejecutar" viene de la plataforma por report/exec_report; no se lee GPS.
function abrirInformesPlantilla(origen) {
    // Desde el Replay se propone el periodo del recorrido cargado.
    if (origen === 'replay') {
        const r = (typeof RX_REPLAY !== 'undefined') ? RX_REPLAY : null;
        if (r && r.fecha) {
            RX_INF.desde = String(r.fecha);
            RX_INF.hasta = (r.fecha2 && r.fecha2 !== r.fecha) ? String(r.fecha2) : '';
            RX_INF.rango = '';
        }
    }
    // El minimapa vive FUERA de la caja de datos: se actualiza sin repintar el
    // formulario y aparece/desaparece segun los datos.
    const html = '<div class="rgi-tool">' +
        '<div class="rgi-mapa" id="rgi-mapa" style="display:none"></div>' +
        '<div id="rgi-box"></div>' +
        '</div>';
    abrirDialogo({
        icon: UIS.export,
        titulo: 'Informes de la plataforma',
        ancho: 860,
        okText: 'Cerrar',
        cancel: false,
        html: html,
        onOpen: (el) => {
            const box = el.querySelector('#rgi-box');
            // El memo de setHtml es por id: al reabrir el nodo es nuevo y el mismo
            // HTML no se reescribiria (cuerpo vacio). Se invalida la entrada.
            try { invalidarHtml('rgi-box'); } catch (_) { /* noop */ }
            if (!box) return;
            // El progreso se pinta DENTRO del cuerpo (#rgi-prog): asi se ve
            // aunque el dialogo este desplazado.
            const setProg = (pc, t) => {
                RX_INF.prog = Object.assign({}, RX_INF.prog, { activo: true, pct: Math.max(0, Math.min(100, pc || 0)), txt: t || '' });
                const pin = byId('rgi-prog');
                if (!pin) return;
                const pt = pin.querySelector('#rgi-prog-t');
                const pb = pin.querySelector('#rgi-prog-b');
                if (pt && t) pt.textContent = t;
                if (pb) pb.style.width = RX_INF.prog.pct + '%';
                pin.style.display = 'flex';
            };
            const finProg = () => {
                RX_INF.prog = Object.assign({}, RX_INF.prog, { activo: false, pct: 0 });
                const pin = byId('rgi-prog');
                if (pin) pin.style.display = 'none';
            };
            let plantillas = [];
            let pintaN = 0;
            const unidadesSel = () => {
                const sel = APP.seleccion;
                if (!sel || !sel.size) return [];
                const out = [];
                for (const u of (APP.unidades || [])) {
                    let info = null;
                    try { info = parseUnitName(u); } catch (_) { continue; }
                    if (!info || u.id == null) continue;
                    const clave = info.eco || info.placa || String(info.id);
                    if (sel.has(clave) || sel.has(info.eco) || sel.has(String(info.id))) out.push({ id: u.id, eco: info.eco || clave, rid: RX_INF.tpl ? RX_INF.tpl.rid : null, u: u });
                }
                return out;
            };
            const listaTpl = () => {
                const q = norm(RX_INF.busca || '');
                if (!q) return plantillas;
                // La plantilla integrada (combustible) siempre se ofrece.
                return plantillas.filter((t) => t.fuel || norm(t.nombre).indexOf(q) >= 0);
            };
            // Etiqueta secundaria de una plantilla en la lista.
            const tplSub = (t) => (t && t.fuel) ? 'reporte integrado' : ('#' + (t ? t.id : ''));
            // Rango elegido en segundos (el que espera exec_report).
            const rangoS = () => {
                const ahora = Math.floor(Date.now() / 1000);
                let d = RX_INF.desde ? Math.floor(rxGeoInfFechaMs(RX_INF.desde, false) / 1000) : 0;
                const h = RX_INF.hasta ? Math.floor(rxGeoInfFechaMs(RX_INF.hasta, true) / 1000) : ahora;
                const r = RX_INF.rango;
                if (!d) {
                    if (r === 'hoy') { const x = new Date(); x.setHours(0, 0, 0, 0); d = Math.floor(x.getTime() / 1000); }
                    else if (r === '7d') d = ahora - 7 * 86400;
                    else if (r === '30d') d = ahora - 30 * 86400;
                    else if (r === '90d') d = ahora - 90 * 86400;
                    else if (r === 'ano') { const x = new Date(); x.setMonth(0, 1); x.setHours(0, 0, 0, 0); d = Math.floor(x.getTime() / 1000); }
                    else if (r === 'mes') { const x = new Date(); x.setDate(1); x.setHours(0, 0, 0, 0); d = Math.floor(x.getTime() / 1000); }
                    else if (r === 'mes-1') { const x = new Date(); x.setDate(1); x.setHours(0, 0, 0, 0); x.setMonth(x.getMonth() - 1); d = Math.floor(x.getTime() / 1000); }
                    else if (r === 'todo') d = 0;
                    else d = ahora - 7 * 86400;
                }
                return { desde: d, hasta: (h > ahora) ? ahora : h };
            };
            const leeFechas = () => {
                const dEl = byId('rgi-desde'), hEl = byId('rgi-hasta');
                if (dEl) RX_INF.desde = dEl.value || '';
                if (hEl) RX_INF.hasta = hEl.value || '';
                if (RX_INF.desde && RX_INF.hasta && RX_INF.desde > RX_INF.hasta) {
                    const t = RX_INF.desde; RX_INF.desde = RX_INF.hasta; RX_INF.hasta = t;
                }
            };
            // Paso numerado: cabecera + contenido.
            const paso = (n, tit, cont) => '<div class="rgi-cfg"><div class="rgi-paso-c"><i>' + n + '</i><b>' +
                esc(tit) + '</b></div>' + cont + '</div>';
            // Panel "que trae la plantilla": tipo, columnas y filtros guardados.
            const panelDecl = () => {
                const d = RX_INF.decl;
                if (!RX_INF.tpl) return '';
                if (rxFuelEsTpl(RX_INF.tpl)) {
                    return '<div class="rgi-sonda"><div class="rgi-sonda-t"><b>Perdida de combustible</b>' +
                        '<span>reporte integrado</span></div>' +
                        '<div class="rgi-campos"><span class="rgi-campo t-texto">Caidas de nivel con la unidad detenida</span>' +
                        '<span class="rgi-campo">10 L en 2 min (ajustable)</span>' +
                        '<span class="rgi-campo">Motor encendido o apagado</span>' +
                        '<span class="rgi-campo t-numero">Sensor de nivel de la plataforma</span></div></div>';
                }
                const pista = rxInfPista(RX_INF.tpl);
                const ETQ = { geocercas: 'Geocercas', vehiculos: 'Veh\u00edculos', mixto: 'Veh\u00edculos y geocercas', otro: 'Datos generales' };
                const cl = d ? rxInfClasifica(d.columnas || [], []) : null;
                // El tipo que DECLARA la plantilla manda sobre lo que se deduzca
                // de los nombres de columna.
                const titulo = (d && d.esGeo) ? 'Geocercas'
                    : (d && d.esUnidad) ? 'Veh\u00edculos'
                        : (cl ? (ETQ[cl.tipo] || 'Datos de la plantilla')
                            : (pista === 'geocercas' ? 'Geocercas (por el nombre)' : 'Datos de la plantilla'));
                const chips = (d && d.columnas && d.columnas.length)
                    ? '<div class="rgi-campos"><span class="rgi-campo t-texto">Lo que trae la plantilla</span>' +
                      d.columnas.slice(0, 18).map((c) => '<span class="rgi-campo">' + esc(c) + '</span>').join('') +
                      (d.columnas.length > 18 ? '<span class="rgi-campo">+' + (d.columnas.length - 18) + '</span>' : '') + '</div>'
                    : '';
                const filtros = (d && d.params && d.params.length)
                    ? '<div class="rgi-campos"><span class="rgi-campo t-numero">Filtros guardados</span>' +
                      d.params.map((x) => '<span class="rgi-campo">' + esc(x.k) + ': ' + esc(x.v) + '</span>').join('') + '</div>'
                    : '';
                return '<div class="rgi-sonda"><div class="rgi-sonda-t"><b>' + esc(titulo) + '</b>' +
                    (d && d.columnas ? '<span>' + d.columnas.length + ' campo(s)</span>' : '<span>leyendo\u2026</span>') +
                    '</div>' + chips + filtros + '</div>';
            };
            const cuerpo = () => {
                const v = rxInfVista();
                const tpl = RX_INF.tpl;
                const lista = listaTpl();
                const nUn = unidadesSel().length;
                // Unidades del alcance que pasan el filtro de marca (sensor)
                // del reporte de combustible, para ensenar cuantas se barren.
                const nUnMarca = rxFuelFiltraMarca(
                    (RX_INF.alcance === 'sel') ? unidadesSel() : rxFuelUnidadesTodas(0),
                    RX_INF.fuel.marca).length;
                const nBase = (RX_INF.alcance === 'sel') ? nUn : (APP.unidades || []).length;
                const busy = !!RX_INF._buscando;
                const dis = busy ? ' disabled' : '';
                const hay = (RX_INF.cols || []).length > 0;
                const esFuel = rxFuelEsTpl(tpl);
                const esCarn = !!(esFuel && tpl && tpl.carnada);
                const hero = '<div class="rgi-hero"><span class="rgi-heroico rondo-usym">' + UIS.export + '</span>' +
                    '<div class="rgi-herot"><b>' + esc(tpl ? tpl.nombre : 'Informes de la plataforma') + '</b>' +
                    '<span>' + esc(tpl
                        ? (esFuel
                            ? (tpl.carnada
                                ? 'Traza los puntos de probable robo de diesel: p\u00e9rdida de combustible + convergencia de unidades carnada'
                                : 'Busca caidas de nivel con la unidad detenida (motor encendido o apagado)')
                            : 'Ejecutada por report/exec_report, en trozos de ' + RX_INF_DIAS_TROZO + ' d\u00edas para no chocar con el l\u00edmite de tiempo')
                        : 'Elige una plantilla de las que ya tienes en AE-Track') + '</span></div>' +
                    (tpl ? '<i class="rgi-ori' + (esFuel ? ' o-app' : '') + '">' + (esFuel ? 'Integrado' : 'API') + '</i>' : '') + '</div>';
                // Paso 1: plantilla.
                const listaHtml = '<div class="rgi-tpls" id="rgi-lista">' + (plantillas.length
                    ? lista.map((t) => '<div class="rgi-tpl' + (rxInfClave(t) === rxInfClave(tpl) ? ' activo' : '') + '">' +
                        '<button type="button" class="rgi-tpl-sel" data-tpl="' + esc(rxInfClave(t)) + '"' + dis + '>' +
                        '<b>' + esc(t.nombre) + '</b><i>' + esc(tplSub(t)) + '</i></button>' +
                        '<button type="button" class="rgi-tpl-run" data-tplrun="' + esc(rxInfClave(t)) + '" title="Ejecutar esta plantilla"' + dis + '>' +
                        '<span class="rondo-usym">' + UIS.play + '</span></button>' +
                        '</div>').join('')
                    : '<p class="rgi-more">' + (plantillas.length === 0 && !RX_INF._cargadas
                        ? 'Se est\u00e1n leyendo las plantillas de la plataforma\u2026'
                        : 'Sin plantillas con ese nombre.') + '</p>') + '</div>';
                const paso1 = paso(1, 'Plantilla', '<div class="rgi-row"><span class="rgi-lb">Buscar</span>' +
                    '<span class="rgi-busca"><span class="rondo-usym">' + UIS.filter + '</span>' +
                    '<input type="text" id="rgi-buscar" class="filtro" placeholder="Buscar plantilla\u2026" value="' + esc(RX_INF.busca || '') + '"' + dis + '>' +
                    '<i id="rgi-busca-n">' + lista.length + '/' + plantillas.length + '</i></span>' +
                    '<button type="button" class="mini" id="rgi-tpl-cargar"' + dis + '>' +
                    '<span class="rondo-usym">' + UIS.refresh + '</span> Leer plantillas</button></div>' +
                    listaHtml + panelDecl());
                // Paso 2: periodo.
                const chip = (act, val, txt, titulo) => '<button type="button" class="rgi-chip' + (act ? ' activo' : '') +
                    '" data-i="rango" data-v="' + esc(val) + '"' + (titulo ? ' title="' + esc(titulo) + '"' : '') + dis + '>' + esc(txt) + '</button>';
                const paso2 = paso(2, 'Periodo', '<div class="rgi-row"><span class="rgi-lb">Rango</span><div class="rgi-chips">' +
                    chip(RX_INF.rango === 'hoy' && !RX_INF.desde, 'hoy', 'Hoy') +
                    chip(RX_INF.rango === '7d' && !RX_INF.desde, '7d', '7 d\u00edas') +
                    chip(RX_INF.rango === '30d' && !RX_INF.desde, '30d', '30 d\u00edas') +
                    chip(RX_INF.rango === '90d' && !RX_INF.desde, '90d', '90 d\u00edas') +
                    chip(RX_INF.rango === 'mes' && !RX_INF.desde, 'mes', 'Mes actual') +
                    chip(RX_INF.rango === 'mes-1' && !RX_INF.desde, 'mes-1', 'Mes anterior') +
                    chip(RX_INF.rango === 'ano' && !RX_INF.desde, 'ano', 'Este a\u00f1o') +
                    chip(RX_INF.rango === 'ano-1' && !RX_INF.desde, 'ano-1', 'A\u00f1o anterior') +
                    chip(RX_INF.rango === 'todo' && !RX_INF.desde, 'todo', 'Todo') +
                    '</div></div>' +
                    '<div class="rgi-row"><span class="rgi-lb">Fechas</span><span class="rgi-rango">' +
                    '<input type="date" id="rgi-desde" class="filtro" title="Dia inicial (incluido)" value="' + esc(RX_INF.desde) + '"' + dis + '>' +
                    '<span class="sep">\u2192</span>' +
                    '<input type="date" id="rgi-hasta" class="filtro" title="Dia final (incluido)" value="' + esc(RX_INF.hasta) + '"' + dis + '>' +
                    ((RX_INF.desde || RX_INF.hasta) ? '<button type="button" class="mini" data-i="rango" data-v="hoy"' + dis + '>Quitar</button>' : '') +
                    '</span></div>');
                // Paso 3: objetos / filtros.
                const esGeo = rxInfEsDeGeocercas();
                let paso3;
                if (esGeo) {
                    const zs = rxInfZonasDisponibles();
                    const marcadas = (RX_INF.zonas || []).length;
                    paso3 = paso(3, 'Geocercas', '<div class="rgi-row"><span class="rgi-lb">Buscar</span>' +
                        '<span class="rgi-busca"><span class="rondo-usym">' + UIS.zone + '</span>' +
                        '<input type="text" id="rgi-zona-busca" class="filtro" placeholder="Buscar geocerca\u2026" value="' + esc(RX_INF.zonaBusca || '') + '"' + dis + '>' +
                        '<i id="rgi-zona-busca-n">' + (marcadas ? marcadas + ' marcada(s)' : zs.length + ' disponible(s)') + '</i></span>' +
                        (zs.length ? '<button type="button" class="mini" id="rgi-geos-todas"' + dis + '>todas</button>' +
                            '<button type="button" class="mini" id="rgi-geos-ninguna"' + dis + '>ninguna</button>' : '') + '</div>' +
                        '<div class="rgi-row"><span class="rgi-lb"></span><div class="rgi-chips rgi-zonas" id="rgi-zonas">' +
                        zs.map((z) => '<button type="button" class="rgi-chip' + (RX_INF.zonas.indexOf(z) >= 0 ? ' activo' : '') +
                            '" data-zona="' + esc(z) + '"' + dis + '>' + esc(z) + '</button>').join('') + '</div></div>' +
                        '<div class="rgi-row"><span class="rgi-lb"></span><span class="rgi-gen-hint">' +
                        esc(marcadas
                            ? ('Las filas se filtrar\u00e1n por las ' + marcadas + ' geocerca(s) marcada(s).')
                            : 'Sin marcar, salen todas las geocercas que traiga el informe.') +
                        '</span></div>');
                } else {
                    paso3 = paso(3, 'Alcance', '<div class="rgi-row"><span class="rgi-lb">Unidades</span><div class="rgi-chips">' +
                        '<button type="button" class="rgi-chip' + (RX_INF.alcance !== 'sel' ? ' activo' : '') + '" data-i="alcance" data-v="todas"' + dis + '>' +
                        'Toda la flota</button>' +
                        '<button type="button" class="rgi-chip' + (RX_INF.alcance === 'sel' ? ' activo' : '') + '" data-i="alcance" data-v="sel"' + dis +
                        (nUn ? ' title="Solo las ' + nUn + ' seleccionadas"' : ' title="Ning\u00fan unidad seleccionada"') + '>' +
                        'Solo seleccionadas (' + nUn + ')</button></div></div>' +
                        '<div class="rgi-row"><span class="rgi-lb"></span><span class="rgi-gen-hint">' +
                        esc(esFuel
                            ? 'Se recorre el historial de cada unidad; con flotas grandes acota el periodo o las unidades.'
                            : 'La plantilla se ejecuta unidad por unidad y por trozos; el resultado se une.') + '</span></div>');
                }
                // Paso 4a: opciones del reporte de combustible (umbral, ventana
                // y estado del motor). Solo cuando la plantilla es la integrada.
                let pasoFuel = '';
                if (esFuel) {
                    const desc = RX_INF.fuel._desc || null;
                    const usarPlat = rxFuelUsaPlataforma();
                    const fSrc = (val, txt) => '<button type="button" class="rgi-chip' +
                        (RX_INF.fuel.fuente === val ? ' activo' : '') + '" data-fuelsrc="' + esc(val) + '"' + dis + '>' + esc(txt) + '</button>';
                    const filaFuente = '<div class="rgi-row"><span class="rgi-lb">Fuente</span><div class="rgi-chips">' +
                        fSrc('plataforma', 'Plataforma (descargas)') + fSrc('sensor', 'Sensor (propio)') + '</div></div>' +
                        '<div class="rgi-row"><span class="rgi-lb"></span><span class="rgi-gen-hint">' +
                        esc(desc
                            ? ('Descargas calculadas por el informe "' + desc.tpl.nombre + '" de la plataforma (su sensor de nivel).')
                            : 'No se encontro una plantilla de combustible en la plataforma: se usara el detector propio del sensor.') +
                        '</span></div>';
                    const fOption = (val, txt) => '<button type="button" class="rgi-chip' +
                        (RX_INF.fuel.motor === val ? ' activo' : '') + '" data-fuelmotor="' + esc(val) + '"' + dis + '>' + esc(txt) + '</button>';
                    // El filtro por marca (unidades con sensor, p. ej. "(SC)")
                    // aplica a LAS DOS fuentes: plataforma y sensor propio.
                    const filaMarca = '<div class="rgi-row"><span class="rgi-lb">Sensor</span>' +
                        '<span class="rgi-busca" style="flex:0 0 auto"><span class="rondo-usym">' + UIS.filter + '</span>' +
                        '<input type="text" id="rgi-fuel-marca" class="filtro" style="min-width:96px" placeholder="(SC)" value="' + esc(RX_INF.fuel.marca || '') + '" title="Solo se revisan unidades cuyo nombre contenga esta marca" ' + dis + '>' +
                        '<i>' + esc(String(nUnMarca)) + '/' + esc(String(nBase)) + '</i></span>' +
                        (usarPlat ? '' : '<span class="rgi-num">clave <input type="text" id="rgi-fuel-sensor" style="width:96px" placeholder="auto" value="' + esc(RX_INF.fuel.sensor || '') + '" title="Clave o nombre exacto del parametro de nivel (si la autodeteccion falla)" ' + dis + '></span>') +
                        '<span class="rgi-gen-hint">' + esc(usarPlat
                            ? 'Solo se barren las unidades marcadas (ej. "(SC)"). La plataforma mide TODOS los sensores de combustible de la unidad.'
                            : 'Solo se barren las unidades marcadas (ej. "(SC)"). "clave" fuerza el parametro de nivel si el sensor tiene otro nombre.') +
                        '</span></div>';
                    const opcionesSensor = usarPlat ? '' :
                        ('<div class="rgi-row"><span class="rgi-lb">Caida</span>' +
                        '<span class="rgi-num"><input type="number" min="1" step="1" id="rgi-fuel-litros" value="' + esc(String(RX_INF.fuel.litros)) + '"' + dis + ' disabled> litros</span>' +
                        '<span class="rgi-num">meseta 30 min / confirmación 15 min</span>' +
                        '<span class="rgi-num">parada a <input type="number" min="0" max="40" step="1" id="rgi-fuel-vel" value="' + esc(String(RX_INF.fuel.vel)) + '"' + dis + ' disabled> km/h</span></div>' +
                        '<div class="rgi-row"><span class="rgi-lb">Calibrar</span>' +
                        '<span class="rgi-num">defectuoso si recorre <input type="number" min="1" max="2000" step="1" id="rgi-fuel-km" value="' + esc(String(RX_INF.fuel.km)) + '"' + dis + '> km sin bajar</span>' +
                        '<span class="rgi-num">consumo min <input type="number" min="0" max="100" step="0.1" id="rgi-fuel-l100" value="' + esc(String(RX_INF.fuel.l100)) + '"' + dis + '> L/100km</span></div>' +
                        '<div class="rgi-row"><span class="rgi-lb">Motor</span><div class="rgi-chips">' +
                        fOption('todos', 'Da igual') + fOption('on', 'Encendido') + fOption('off', 'Apagado') + '</div></div>' +
                        '<div class="rgi-row"><span class="rgi-lb"></span><span class="rgi-gen-hint">' +
                        esc('Cuenta la caida de nivel con la unidad totalmente detenida (motor encendido o apagado). Criterio fijo de robo: 25 L, meseta de 30 min, confirmacion de 15 min y confianza 5/7. La pestana Sensores marca los sensores defectuosos o alterados.') +
                        '</span></div>');
                    const opcionesPlat = !usarPlat ? '' :
                        ('<div class="rgi-row"><span class="rgi-lb">Robo</span>' +
                        '<span class="rgi-num">desde <input type="number" min="1" step="1" id="rgi-fuel-litros" value="' + esc(String(RX_INF.fuel.litros)) + '"' + dis + ' disabled> litros</span>' +
                        '<span class="rgi-num">a <input type="number" min="0.5" step="0.5" id="rgi-fuel-tasa" value="' + esc(String(RX_INF.fuel.tasa)) + '"' + dis + ' disabled> L/min o m\u00e1s</span>' +
                        '<span class="rgi-num">parada a <input type="number" min="0" max="40" step="1" id="rgi-fuel-vel" value="' + esc(String(RX_INF.fuel.vel)) + '"' + dis + ' disabled> km/h</span></div>' +
                        '<div class="rgi-row"><span class="rgi-lb"></span><span class="rgi-gen-hint">' +
                        esc('Rondo une los sensores (IZQ, DER y DIESEL TOTAL son el mismo evento) y descarta lo que no es robo: sensor que cae a 0, unidad en movimiento y bajadas lentas (consumo, equipo de fr\u00edo o fuga). Lo descartado queda en su pesta\u00f1a, con el motivo.') +
                        '</span></div>');
                    const filaRecup = '<div class="rgi-row"><span class="rgi-lb">Recuperaci\u00f3n</span>' +
                        '<span class="rgi-num">si el nivel vuelve en <input type="number" min="2" max="180" step="1" id="rgi-fuel-recup" value="' + esc(String(RX_INF.fuel.recuperaMin)) + '"' + dis + ' disabled> min se descarta</span>' +
                        (usarPlat ? '<button type="button" class="rgi-chip' + (RX_INF.fuel.recuperaPlat ? ' activo' : '') + '" id="rgi-fuel-recup-plat"' + dis +
                            ' title="Lee el historial del sensor despues de cada descarga y descarta la que vuelve al nivel o el trasvase entre tanques (mas lento)">Verificar en el historial</button>' : '<span class="rgi-gen-hint">Se descarta tambien el trasvase: un tanque baja y el otro sube lo mismo.</span>') +
                        '</div>';
                    const cn = RX_INF.carn;
                    const opcionesCarn = !tpl.carnada ? '' :
                        ('<div class="rgi-row"><span class="rgi-lb">Carnada</span>' +
                        '<span class="rgi-num">convergen <input type="number" min="1" max="50" step="1" id="rgi-carn-min" value="' + esc(String(cn.minCarnada)) + '"' + dis + '> o m\u00e1s unidades</span>' +
                        '<span class="rgi-num">a <input type="number" min="5" max="500" step="5" id="rgi-carn-radio" value="' + esc(String(cn.radio)) + '"' + dis + '> m</span>' +
                        '<span class="rgi-num">unir puntos a <input type="number" min="10" max="2000" step="10" id="rgi-carn-unir" value="' + esc(String(cn.unir)) + '"' + dis + '> m</span></div>' +
                        '<div class="rgi-row"><span class="rgi-lb">Llegadas</span><div class="rgi-chips">' +
                        '<button type="button" class="rgi-chip' + (cn.llegadas ? ' activo' : '') + '" id="rgi-carn-lleg"' + dis +
                        ' title="Pide el historial de TODA la flota para contar las unidades que se detuvieron en cada punto (lento)">Contrastar con el historial</button>' +
                        '<button type="button" class="rgi-chip' + (cn.geoDescarta ? ' activo' : '') + '" id="rgi-carn-geodesc"' + dis +
                        ' title="Descarta las p\u00e9rdidas dentro de una geocerca (patio, planta, taller): ahi el consumo es normal">Fuera de geocercas</button>' +
                        '<span class="rgi-num">base si llegan mas de <input type="number" min="1" max="200" step="1" id="rgi-carn-max" value="' + esc(String(cn.maxUnid)) + '"' + dis + '> unidades</span></div>' +
                        (cn.llegadas ? '<span class="rgi-num">los <input type="number" min="1" max="60" step="1" id="rgi-carn-top" value="' + esc(String(cn.topPuntos)) + '"' + dis + '> puntos con m\u00e1s p\u00e9rdida</span>' +
                        '<span class="rgi-num">\u00b1<input type="number" min="1" max="72" step="1" id="rgi-carn-vent" value="' + esc(String(cn.ventanaH)) + '"' + dis + '> h</span>' : '') + '</div>' +
                        '<div class="rgi-row"><span class="rgi-lb"></span><span class="rgi-gen-hint">' +
                        esc('Un punto solo se marca si hay p\u00e9rdida de combustible Y convergencia de unidades carnada (las marcadas con el sensor, ej. "(SC)"). Sin el historial solo cuentan las p\u00e9rdidas; con \u00e9l tambi\u00e9n las unidades que se detuvieron all\u00ed sin perder (m\u00e1s lento: pide el historial de cada unidad).') +
                        '</span></div>');
                    pasoFuel = paso(4, tpl.carnada ? 'Convergencia con carnada' : 'Perdida de combustible', filaFuente + filaMarca + opcionesSensor + opcionesPlat + filaRecup + opcionesCarn);
                }
                // Paso 4: filtros de la plantilla (todo lo que admite, menos
                // los ajustes de formato). Es lo que antes no se podia tocar.
                const filtrosKeys = rxInfFiltrosDe(RX_INF.decl);
                const ajustesKeys = rxInfAjustesDe(RX_INF.decl);
                const tablasDecl = rxInfTablasDe(RX_INF.decl);
                let pasoFiltros = '';
                if (tpl && !esFuel && (filtrosKeys.length || ajustesKeys.length || tablasDecl.length > 1)) {
                    const campoFiltro = (k) => '<label class="rgi-filtro">' +
                        '<b>' + esc(k) + '</b>' +
                        '<input type="text" class="filtro" data-filtro="' + esc(k) + '" value="' +
                        esc(rxInfFiltroValor(RX_INF.decl, k)) + '" placeholder="' + esc(rxInfFiltroPista(k)) + '"' + dis + '></label>';
                    const nSel = Object.keys(RX_INF.tablasSel || {}).filter((k) => RX_INF.tablasSel[k]).length;
                    const filaTablas = (tablasDecl.length > 1)
                        ? '<div class="rgi-row"><span class="rgi-lb">Tablas</span><div class="rgi-chips">' +
                          tablasDecl.map((t) => '<button type="button" class="rgi-chip' +
                              ((!nSel || RX_INF.tablasSel[t.n]) ? ' activo' : '') + '" data-tabsel="' + esc(t.n) + '"' + dis +
                              ' title="Calcular o no esta tabla (la plataforma solo calcula las marcadas)">' + esc(t.l) + '</button>').join('') +
                          (nSel ? '<button type="button" class="mini" id="rgi-tabsel-todas"' + dis + '>todas</button>' : '') +
                          '</div></div>' +
                          '<div class="rgi-row"><span class="rgi-lb"></span><span class="rgi-gen-hint">' +
                          esc('Calcular solo las tablas que necesitas acelera el informe: la plataforma no hace el resto.') + '</span></div>'
                        : '';
                    pasoFiltros = paso(4, 'Filtros y variables de la plantilla',
                        filaTablas +
                        (filtrosKeys.length ? '<div class="rgi-filtros">' + filtrosKeys.map(campoFiltro).join('') + '</div>' +
                            '<div class="rgi-row"><span class="rgi-lb"></span><span class="rgi-gen-hint">' +
                            esc('Aceptan ids o nombres separados por comas (ej. "CDOS.4286, 105").') + '</span></div>' : '') +
                        (ajustesKeys.length ? '<div class="rgi-row"><span class="rgi-lb">Ajustes</span><span class="rgi-gen-hint">' +
                            esc('Formato y c\u00e1lculo de la plantilla (direcciones, horas, unidades de medida). No filtran filas: cambian c\u00f3mo se muestran.') +
                            '</span></div><div class="rgi-filtros">' + ajustesKeys.map(campoFiltro).join('') + '</div>' : ''));
                }
                const nRes = (esFuel || pasoFiltros) ? 5 : 4;
                // Avisos.
                const avisos = [];
                if (RX_INF.alcance === 'sel' && !nUn && !esGeo) avisos.push(esc('No hay unidades seleccionadas: usa "Toda la flota" o selecciona unidades en la lista.'));
                if (RX_INF.meta && RX_INF.meta.fallos) avisos.push(esc(RX_INF.meta.fallos + ' trozo(s) fallaron: ' + ((RX_INF.meta.errores || [])[0] || 'error desconocido')));
                if (RX_INF.meta && RX_INF.meta.recortado) avisos.push(esc('Se ejecutaron ' + RX_INF_MAX_OBJETOS + ' objetos como m\u00e1ximo. Marca en el paso 3 las geocercas que te interesen para ajustarlo.'));
                if (RX_INF.meta && RX_INF.meta.bloqueado) avisos.push(esc('La plataforma est\u00e1 rechazando la ejecuci\u00f3n (' + RX_INF.meta.fallos + ' trozos seguidos con el mismo error). Se ha parado.'));
                if (RX_INF.meta && RX_INF.meta.lleno) avisos.push(esc('Se alcanz\u00f3 el tope de ' + Math.round(RX_INF_MAX_FILAS / 1000) + 'k filas: acorta el periodo.'));
                if (hay) {
                    const vacias = rxInfColumnasVacias(v.cols, v.filas);
                    if (!esFuel && vacias.length && vacias.length < v.cols.length) {
                        avisos.push(esc('Columnas sin datos: ' + vacias.slice(0, 4).join(', ') +
                            '. Suele ser que a la plantilla le falta un filtro que solo puedes poner en la plataforma.'));
                    }
                }
                // Combustible sin sensor: se avisa y se ofrece la plantilla de
                // combustible de la plataforma como respaldo.
                if (esFuel && RX_INF.fuelSinSensor) {
                    const ft = rxFuelTplCombustible(plantillas);
                    avisos.push(esc('Ninguna unidad del alcance publica nivel de combustible (sensor). Prueba otras unidades o ejecuta una plantilla de combustible.') +
                        (ft ? ' <button type="button" class="mini" id="rgi-fuel-tpl" data-tpl="' + esc(rxInfClave(ft)) + '">usar "' + esc(ft.nombre) + '"</button>' : ''));
                }
                // Sensores defectuosos/alterados (no bajan caminando).
                if (esFuel && RX_INF.meta && RX_INF.meta.sensoresFallo) {
                    avisos.push(esc(RX_INF.meta.sensoresFallo + ' sensor(es) defectuoso(s) o alterado(s): recorre km y el nivel no baja. Mira la pesta\u00f1a "Sensores".'));
                }
                // Fuente plataforma: se dice que plantilla del operador calculo
                // las descargas.
                if (esFuel && RX_INF.fuelPlat) {
                    avisos.push(esc('Descargas calculadas por la plataforma (plantilla "' + RX_INF.fuelPlat + '").'));
                    const mm = RX_INF.meta || {};
                    if (mm.robos != null && mm.unidos != null) {
                        avisos.push(esc(mm.crudos + ' fila(s) de la plataforma = ' + mm.unidos + ' evento(s) \u00fanico(s) (los sensores de una misma unidad se unen).'));
                        if (!mm.robos && !mm.sospechas && mm.descartados) {
                            avisos.push(esc('Ninguna descarga parece robo: las ' + mm.descartados + ' detectadas se descartaron (pesta\u00f1a "Descartados", con el motivo).'));
                        }
                    }
                }
                if (esCarn && RX_INF.meta && RX_INF.meta.carn && RX_INF.meta.carnMeta) {
                    const c = RX_INF.meta.carnMeta;
                    if (!c.puntos) {
                        avisos.push(esc('Ning\u00fan punto re\u00fane p\u00e9rdida y convergencia (' + c.eventos + ' p\u00e9rdida(s) con aspecto de robo, ' + c.descartados +
                            ' descartada(s), ' + (c.geoDescartadas || 0) + ' fuera de geocercas y ' + (c.bases || 0) + ' base(s)). Ampl\u00eda el periodo, baja el m\u00ednimo de unidades o contrasta con el historial.'));
                    }
                    if (c.llegadasTruncado) avisos.push(esc(c.llegadasTruncado + ' ventana(s) del historial se truncaron: las llegadas pueden estar incompletas.'));
                }
                if (RX_INF.diag && RX_INF.diag.error) {
                    avisos.push('Ultimo intento: ' + esc(RX_INF.diag.enviado
                        ? ('plantilla ' + RX_INF.diag.enviado.reportTemplateId + ', objeto ' + RX_INF.diag.enviado.reportObjectId +
                            ', secundario "' + RX_INF.diag.enviado.reportObjectSecId + '"')
                        : 'sin datos') + ' \u00b7 ' +
                        '<button type="button" class="mini" id="rgi-diag">ver detalle</button>');
                }
                // Se ejecuto y no llego nada: no es un fallo de red, es que la
                // plataforma no tiene filas para ese objeto/periodo. Se dice
                // con que objeto se probo, que es el dato que hace falta.
                if (!hay && RX_INF.meta && RX_INF.diag && RX_INF.diag.enviado && !RX_INF.diag.error) {
                    avisos.push(esc('La plataforma ejecut\u00f3 la plantilla pero no devolvi\u00f3 filas (objeto ' +
                        RX_INF.diag.enviado.reportObjectId + ', secundario "' + RX_INF.diag.enviado.reportObjectSecId +
                        '"). Prueba otro periodo u otra geocerca.'));
                }
                // Los modelos que se probaron y que contesto la plataforma a
                // cada uno: sin esto, un informe vacio no se puede diagnosticar.
                if (!hay && RX_INF.intentos && RX_INF.intentos.length) {
                    const vista = {};
                    const lista = [];
                    RX_INF.intentos.forEach((it) => {
                        const k = it.objeto + '/' + it.secundario;
                        if (vista[k]) return;
                        vista[k] = 1;
                        const cod = (String(it.error || '').match(/code \d+/) || [])[0];
                        lista.push(k + ' \u2192 ' + (it.error ? (cod || 'error') : (it.filas + ' fila(s)')));
                    });
                    avisos.push('Modelos probados: ' + esc(lista.slice(0, 10).join(' \u00b7 ')));
                }
                // Boton generar / cancelar.
                const r = rangoS();
                const nTrozos = Math.min(RX_INF_MAX_TROZOS, rxGeoInfTrozos(r.desde, r.hasta, RX_INF_DIAS_TROZO * 86400).length);
                const ejecutar = busy
                    ? '<button type="button" class="rgi-btn gen busy" id="rgi-cancel">' +
                      '<span class="rondo-usym">' + UIS.close + '</span><b>Cancelar</b><i>conserva lo ya calculado</i></button>'
                    : '<button type="button" class="rgi-btn gen' + (tpl ? ' pulsa' : '') + '" id="rgi-ejecutar"' + (tpl ? '' : ' disabled') + '>' +
                      '<span class="rondo-usym">' + UIS.play + '</span><b>' + (hay ? 'Volver a ejecutar' : 'Ejecutar informe') + '</b>' +
                      '<i>' + esc(esFuel ? ('historial unidad por unidad') : (nTrozos + ' trozos de ' + RX_INF_DIAS_TROZO + ' d\u00edas')) + '</i></button>';
                const barraEjec = '<div class="rgi-generar">' + ejecutar +
                    '<span class="rgi-gen-hint">' + esc(tpl
                        ? (busy ? 'Calculando\u2026 puedes cancelar cuando quieras.'
                            : (esFuel ? 'Se descarga el historial de cada unidad y se detectan las caidas; puede tardar en flotas grandes.'
                                : 'La plataforma calcula cada trozo; el resultado se guarda en este navegador.'))
                        : 'Selecciona una plantilla para empezar.') + '</span></div>';
                // Progreso dentro del cuerpo.
                const prog = RX_INF.prog && RX_INF.prog.activo
                    ? '<div class="rgi-carga" id="rgi-prog" style="display:flex">' +
                      '<span id="rgi-prog-t">' + esc(RX_INF.prog.txt || 'Calculando\u2026') + '</span>' +
                      '<span class="rgi-barra"><i id="rgi-prog-b" style="width:' +
                        Math.max(2, RX_INF.prog.pct || 0) + '%"></i></span></div>'
                    : '';
                // Resultados: pestanas de tabla, filtro de unidades tipo
                // Excel, selector de columnas y filtro de texto.
                let barraVista = '';
                if (hay) {
                    const tabs = (RX_INF.tablas && RX_INF.tablas.length > 1)
                        ? '<div class="rgi-row"><span class="rgi-lb">Tabla</span><div class="rgi-chips rgi-tabs">' +
                          RX_INF.tablas.map((t) => '<button type="button" class="rgi-chip' +
                              (((RX_INF.tablaSel == null && t === RX_INF.tablas[0]) || RX_INF.tablaSel === t.idx) ? ' activo' : '') +
                              '" data-tab="' + esc(String(t.idx)) + '"' + dis + '>' + esc(t.label || t.name || ('Tabla ' + t.idx)) +
                              '<i>' + (t.filas || []).length + '</i></button>').join('') + '</div></div>' : '';
                    // Unidades presentes en la tabla activa (como un Excel).
                    let unis = '';
                    if (v.iUni >= 0) {
                        const setU = {};
                        (RX_INF.filas || []).forEach((f) => {
                            const u = String(f[v.iUni] == null ? '' : f[v.iUni]).trim();
                            if (u) setU[u] = 1;
                        });
                        let lista = Object.keys(setU).sort((a, b) => String(a).localeCompare(String(b), 'es'));
                        const q = norm(RX_INF.uniBusca || '');
                        if (q) lista = lista.filter((u) => norm(u).indexOf(q) >= 0);
                        const marcadas = Object.keys(RX_INF.uniSel || {}).filter((k) => RX_INF.uniSel[k]).length;
                        unis = '<div class="rgi-row"><span class="rgi-lb">Unidades</span><span class="rgi-busca">' +
                            '<span class="rondo-usym">' + UIS.filter + '</span>' +
                            '<input type="text" id="rgi-uni-busca" class="filtro" placeholder="Buscar unidad\u2026" value="' + esc(RX_INF.uniBusca || '') + '"' + dis + '>' +
                            '<i>' + (marcadas ? (marcadas + ' de ' + Object.keys(setU).length) : Object.keys(setU).length) + '</i></span>' +
                            (marcadas ? '<button type="button" class="mini" id="rgi-uni-limpiar"' + dis + '>limpiar</button>' : '') + '</div>' +
                            '<div class="rgi-row"><span class="rgi-lb"></span><div class="rgi-unis" id="rgi-unis">' +
                            lista.map((u) => '<button type="button" class="rgi-chip' + (RX_INF.uniSel[u] ? ' activo' : '') +
                                '" data-uni="' + esc(u) + '"' + dis + '>' + esc(u) + '</button>').join('') +
                            '</div></div>';
                    }
                    // Columnas: se pueden ocultar (como un Excel).
                    const colsVis = '<div class="rgi-row"><span class="rgi-lb">Columnas</span><div class="rgi-unis">' +
                        (v.cols || []).map((c, i) => '<button type="button" class="rgi-chip' +
                            (RX_INF.colsOcultas[i] ? '' : ' activo') + '" data-colvis="' + i + '"' + dis +
                            ' title="Mostrar u ocultar esta columna">' + esc(c) + '</button>').join('') + '</div></div>';
                    barraVista = paso(nRes, 'Resultados', tabs + unis + colsVis +
                        '<div class="rgi-row"><span class="rgi-lb">Ver</span><div class="rgi-chips">' +
                        '<button type="button" class="rgi-chip' + (RX_INF.vista !== 'unidad' ? ' activo' : '') + '" data-i="vista" data-v="filas"' + dis + '>Filas</button>' +
                        '<button type="button" class="rgi-chip' + (RX_INF.vista === 'unidad' ? ' activo' : '') + '" data-i="vista" data-v="unidad"' + dis + '>Resumen por unidad</button>' +
                        (v.iUni >= 0 ? '<button type="button" class="rgi-chip' + (RX_INF.conductor ? ' activo' : '') + '" id="rgi-conductor"' + dis +
                            ' title="Anade el conductor asignado a cada unidad (dato actual de la plataforma)">+ Conductor</button>' : '') +
                        '</div><span class="rgi-busca" style="margin-left:auto"><span class="rondo-usym">' + UIS.filter + '</span>' +
                        '<input type="text" id="rgi-q" class="filtro" placeholder="Filtrar filas\u2026" value="' + esc(RX_INF.q || '') + '"' + dis + '></span></div>');
                }
                const kpis = hay ? '<div class="rgi-kpis">' +
                    '<div class="rgi-kpi ok"><b>' + v.total + '</b><span>' + (esFuel ? 'Eventos' : 'Filas') + '</span></div>' +
                    (v.iUni >= 0 ? '<div class="rgi-kpi"><b>' + v.unidades + '</b><span>Unidades</span></div>' : '') +
                    (v.iZona >= 0 ? '<div class="rgi-kpi"><b>' + v.zonas + '</b><span>Geocercas</span></div>' : '') +
                    (esFuel && v.meta.carn && v.meta.carnMeta
                        ? '<div class="rgi-kpi vivo"><b>' + v.meta.carnMeta.puntos + '</b><span>Puntos marcados</span></div>' +
                          '<div class="rgi-kpi"><b>' + v.meta.carnMeta.alta + '</b><span>Sospecha alta</span></div>' +
                          '<div class="rgi-kpi"><b>' + esc(rxInfFmt(Math.round(v.meta.carnMeta.litrosPuntos))) + ' L</b><span>En los puntos</span></div>' +
                          '<div class="rgi-kpi"><b>' + v.meta.carnMeta.eventos + '</b><span>P\u00e9rdidas con aspecto de robo</span></div>'
                        : (esFuel && v.meta.robos != null
                        ? '<div class="rgi-kpi vivo"><b>' + v.meta.robos + '</b><span>Robos probables</span></div>' +
                          '<div class="rgi-kpi"><b>' + v.meta.sospechas + '</b><span>Sospechosos</span></div>' +
                          '<div class="rgi-kpi"><b>' + esc(rxInfFmt(Math.round(v.meta.litrosRobo || 0))) + ' L</b><span>En robos y sospechas</span></div>' +
                          '<div class="rgi-kpi"><b>' + v.meta.descartados + '</b><span>Descartados</span></div>'
                        : (esFuel
                            ? '<div class="rgi-kpi"><b>' + esc(String(RX_INF.fuel.litros)) + ' L/' + esc(String(RX_INF.fuel.min)) + 'm</b><span>Umbral</span></div>'
                            : '<div class="rgi-kpi"><b>' + v.meta.trozos + '</b><span>Trozos</span></div>'))) +
                    (esFuel && v.meta.sensoresFallo ? '<div class="rgi-kpi vivo"><b>' + v.meta.sensoresFallo + '</b><span>Sensores mal</span></div>' : '') +
                    '<div class="rgi-kpi"><b>' + Math.round(v.meta.ms / 1000) + ' s</b><span>Calculo</span></div>' +
                    (v.meta.cacheados ? '<div class="rgi-kpi"><b>' + v.meta.cacheados + '</b><span>En cache</span></div>' : '') +
                    (v.meta.fallos ? '<div class="rgi-kpi"><b>' + v.meta.fallos + '</b><span>Trozos con error</span></div>' : '') +
                    '</div>' : '';
                const tabla = hay
                    ? '<div class="rgi-prev">' + rxInfTablaHTML(v.cols, v.filas, 60) +
                      (v.total > 60 ? '<p class="rgi-more">Primeras 60 filas de ' + v.total + '. El CSV lleva todas.</p>' : '') +
                      (v.cols.length > 14 ? '<p class="rgi-more">La vista previa muestra 14 de ' + v.cols.length +
                          ' columnas; el PDF y el CSV llevan todas las visibles.</p>' : '') + '</div>'
                    : '<p class="rgi-more">Sin resultados todav\u00eda. Elige plantilla y p\u00e9riodo y pulsa "Ejecutar informe".</p>';
                const resumen = hay ? '<p class="rgi-res">' + esc(rxInfResumenLinea(v)) + '</p>' : '';
                const salidas = hay ? '<div class="rgi-io">' +
                    '<button type="button" class="rgi-btn primary" id="rgi-pdf"' + dis + ' title="Reporte imprimible">' +
                    '<span class="rondo-usym">' + UIS.export + '</span><b>PDF</b><i>reporte listo para imprimir</i></button>' +
                    '<button type="button" class="rgi-btn" id="rgi-csv"' + dis + ' title="' + (RX_INF.vista === 'unidad' ? 'Resumen por unidad' : 'Filas tal cual') + '">' +
                    '<span class="rondo-usym">' + UIS.csv + '</span><b>CSV</b><i>' + (RX_INF.vista === 'unidad' ? 'por unidad' : 'evento a evento') + '</i></button>' +
                    '<button type="button" class="rgi-btn" id="rgi-md"' + dis + ' title="Texto para pegar">' +
                    '<span class="rondo-usym">' + UIS.copy + '</span><b>Markdown</b><i>texto para pegar</i></button>' +
                    ((esFuel && RX_INF.incidencias && RX_INF.incidencias.length)
                        ? '<button type="button" class="rgi-btn" id="rgi-incidencias"' + dis + ' title="Una hoja por incidencia con grafica y mapa">' +
                          '<span class="rondo-usym">' + UIS.riesgo + '</span><b>Incidencias</b><i>' +
                          RX_INF.incidencias.length + ' hoja(s)</i></button>'
                        : '') +
                    ((esCarn && RX_CARN.res && RX_CARN.res.puntos && RX_CARN.res.puntos.length)
                        ? '<button type="button" class="rgi-btn" id="rgi-carn-csv"' + dis + ' title="Perdidas y llegadas de cada punto en un solo archivo">' +
                          '<span class="rondo-usym">' + UIS.csv + '</span><b>Datos por punto</b><i>p\u00e9rdidas y llegadas</i></button>' +
                          '<button type="button" class="rgi-btn" id="rgi-carn-geo"' + dis + ' title="Crea una geocerca de Rondo (c\u00edrculo) en cada punto">' +
                          '<span class="rondo-usym">' + UIS.zone + '</span><b>Crear geocercas</b><i>vigilar los puntos</i></button>'
                        : '') +
                    '</div>' +
                    '<div class="rgi-row"><span class="rgi-lb"></span>' +
                    '<button type="button" class="mini" id="rgi-cache-limpiar"' + dis + '>' +
                    '<span class="rondo-usym">' + UIS.clear + '</span> Vaciar resultados guardados</button></div>' : '';
                return '<div class="rgi">' + hero + paso1 + prog +
                    ((avisos.length) ? '<div class="rgi-aviso">' + avisos.join(' ') + '</div>' : '') +
                    paso2 + paso3 + pasoFuel + pasoFiltros + barraEjec +
                    (hay ? barraVista + '<div id="rgi-dyn">' + kpis + resumen + tabla + '</div>' + salidas : '<div id="rgi-dyn">' + tabla + '</div>') +
                    '</div>';
            };
            const pinta = () => {
                const mio = ++pintaN;
                if (mio !== pintaN) return;
                const v = rxInfVista();
                setHtml(box, cuerpo());
                try { rxInfPintaMapa(v); } catch (_) { /* sin mapa */ }
            };
            const pintaResultados = () => {
                const dyn = byId('rgi-dyn');
                if (!dyn) return;
                const v = rxInfVista();
                dyn.innerHTML = '<div class="rgi-kpis">' +
                    '<div class="rgi-kpi ok"><b>' + v.total + '</b><span>Filas</span></div>' +
                    (v.iUni >= 0 ? '<div class="rgi-kpi"><b>' + v.unidades + '</b><span>Unidades</span></div>' : '') +
                    (v.iZona >= 0 ? '<div class="rgi-kpi"><b>' + v.zonas + '</b><span>Geocercas</span></div>' : '') +
                    '</div><p class="rgi-res">' + esc(rxInfResumenLinea(v)) + '</p>' +
                    '<div class="rgi-prev">' + rxInfTablaHTML(v.cols, v.filas, 60) +
                    (v.cols.length > 14 ? '<p class="rgi-more">La vista previa muestra 14 de ' + v.cols.length +
                        ' columnas; el PDF y el CSV llevan todas las visibles.</p>' : '') + '</div>';
                try { rxInfPintaMapa(v); } catch (_) { /* noop */ }
            };
            const cargarTpl = async () => {
                RX_INF._buscando = true;
                pinta();
                let ok = true;
                try { plantillas = await rxInfPlantillas(); } catch (_) { plantillas = []; ok = false; }
                // La plantilla integrada de combustible va primero: es el
                // "reporte extra" del dialogo.
                plantillas = [RX_FUEL_TPL, RX_CARN_TPL].concat(plantillas);
                RX_INF._cargadas = true;
                // La lista cambio: la busqueda de la plantilla de descargas se
                // rehace.
                RX_INF.fuel._desc = undefined;
                if (!RX_INF.tpl && plantillas.length) { RX_INF.tpl = plantillas[0]; rxInfFiltrosCargar(); }
                RX_INF._buscando = false;
                pinta();
                if (plantillas.length > 1 && !ok) adviceWarn('Sin plantillas', 'No se pudieron leer las plantillas de la plataforma.');
                if (RX_INF.tpl) declara();
            };
            // Lee lo que declara la plantilla (columnas, tipo, filtros).
            const declara = async () => {
                if (!RX_INF.tpl) return;
                // La plantilla integrada no se lee de la plataforma: se busca
                // una plantilla de descargas (nivel de combustible) del
                // operador para usar SU deteccion.
                if (rxFuelEsTpl(RX_INF.tpl)) {
                    RX_INF.decl = null; RX_INF._declKey = 'fuel';
                    try { await rxFuelTplDescarga(plantillas); } catch (_) { /* noop */ }
                    pinta();
                    return;
                }
                const t = RX_INF.tpl;
                const key = 'decl|' + rxInfClave(t);
                if (RX_INF._declKey === key) return;
                RX_INF.decl = null;
                let info = null;
                try { info = rxInfPlantillaInfo(await rxInfDatosPlantilla(t), t.id); } catch (_) { info = null; }
                if (RX_INF.tpl && rxInfClave(RX_INF.tpl) !== rxInfClave(t)) return;
                RX_INF.decl = info;
                RX_INF._declKey = key;
                // Con la declaracion se saben los filtros: se precargan los
                // items (grupos/conductores/remolques) para poder resolverlos
                // por nombre, no solo por id.
                try { if (info) await rxInfPrecargaItems(info); } catch (_) { /* noop */ }
                if (RX_INF.tpl && rxInfClave(RX_INF.tpl) !== rxInfClave(t)) return;
                pinta();
            };
            const ejecutar = async () => {
                leeFechas();
                if (!RX_INF.tpl) { adviceWarn('Sin plantilla', 'Elige una plantilla del informe.'); return; }
                if (RX_INF._buscando) return;
                const r = rangoS();
                if (!(r.hasta > r.desde)) { adviceWarn('Rango inv\u00e1lido', 'El fin debe ser posterior al inicio.'); return; }
                const esFuel = rxFuelEsTpl(RX_INF.tpl);
                const esGeo = rxInfEsDeGeocercas();
                const sel = (!esGeo && RX_INF.alcance === 'sel') ? unidadesSel() : null;
                if (!esFuel && !esGeo && RX_INF.alcance === 'sel' && (!sel || !sel.length)) {
                    adviceWarn('Sin unidades', 'Selecciona unidades en la lista o elige "Toda la flota".');
                    return;
                }
                RX_INF.fuelSinSensor = false;
                RX_INF._buscando = true;
                RX_INF._token = { cancelado: false };
                RX_INF.prog = { activo: true, hechas: 0, total: 0, filas: 0, txt: 'Preparando\u2026', pct: 4 };
                pinta();
                setProg(4, 'Preparando\u2026');
                let res;
                try {
                    if (esFuel && RX_INF.tpl && RX_INF.tpl.carnada) {
                        // Convergencia con carnada: perdidas depuradas + puntos.
                        const usar = rxFuelUsaPlataforma();
                        const desc = RX_INF.fuel._desc;
                        RX_INF.zonas = []; RX_INF.eco = ''; RX_INF.filtros = {};
                        let defThefts = null;
                        if (usar) {
                            try {
                                const datos = await rxInfDatosPlantilla(desc.tpl);
                                defThefts = rxInfDefSoloTablas(datos, desc.tpl.id, ['unit_thefts']);
                            } catch (_) { defThefts = null; }
                        }
                        const baseUn = (RX_INF.alcance === 'sel') ? (sel || []) : rxFuelUnidadesTodas(r.desde);
                        const listaUn = rxFuelFiltraMarca(baseUn, RX_INF.fuel.marca);
                        if (!listaUn.length) {
                            RX_INF._buscando = false; finProg();
                            adviceWarn('Sin unidades', RX_INF.fuel.marca
                                ? ('Ninguna unidad coincide con la marca "' + RX_INF.fuel.marca + '".')
                                : 'No hay unidades que revisar en ese periodo.');
                            pinta();
                            return;
                        }
                        res = await carnCorre({
                            usarPlat: !!(usar && defThefts), tpl: usar ? desc.tpl : null, def: defThefts, lista: listaUn,
                            flota: (RX_INF.alcance === 'sel') ? (sel || []) : rxFuelUnidadesTodas(r.desde),
                            desde: r.desde, hasta: r.hasta, cfgFuel: RX_INF.fuel,
                            cfgCarn: Object.assign({}, RX_INF.carn, { vel: RX_INF.fuel.vel }),
                            onFase: (pct, txt) => {
                                RX_INF.prog = { activo: true, hechas: 0, total: 0, filas: 0, txt: txt, pct: pct };
                                setProg(pct, txt);
                            },
                            token: RX_INF._token
                        });
                        RX_INF.fuelPlat = (usar && defThefts) ? desc.tpl.nombre : '';
                    } else if (esFuel && rxFuelUsaPlataforma()) {
                        // Descargas detectadas por la plataforma: se ejecuta SU
                        // plantilla SOLO con la tabla de descargas y POR UNIDAD,
                        // y se arman las filas con unidad, ubicacion, fecha/hora
                        // y duracion.
                        const desc = RX_INF.fuel._desc;
                        RX_INF.zonas = []; RX_INF.eco = ''; RX_INF.filtros = {};
                        let defThefts = null;
                        try {
                            const datos = await rxInfDatosPlantilla(desc.tpl);
                            defThefts = rxInfDefSoloTablas(datos, desc.tpl.id, ['unit_thefts']);
                        } catch (_) { defThefts = null; }
                        const baseUn = (RX_INF.alcance === 'sel') ? (sel || []) : rxFuelUnidadesTodas(r.desde);
                        const listaUn = rxFuelFiltraMarca(baseUn, RX_INF.fuel.marca);
                        if (!listaUn.length) {
                            RX_INF._buscando = false; finProg();
                            adviceWarn('Sin unidades', RX_INF.fuel.marca
                                ? ('Ninguna unidad coincide con la marca "' + RX_INF.fuel.marca + '".')
                                : 'No hay unidades que revisar en ese periodo.');
                            pinta();
                            return;
                        }
                        const prog = (h, t, filas, eco) => {
                            RX_INF.prog = { activo: true, hechas: h, total: t, filas: filas, txt: '', pct: 6 + Math.round((h / Math.max(1, t)) * 90) };
                            setProg(RX_INF.prog.pct,
                                'Plataforma \u00b7 ' + desc.tpl.nombre + ' \u00b7 ' + h + '/' + t +
                                (eco ? ' \u00b7 ' + eco : '') + (filas ? ' \u00b7 ' + filas + ' descarga(s)' : ''));
                            const dyn = byId('rgi-dyn');
                            if (dyn) { const p = dyn.querySelector('.rgi-kpi b'); if (p) p.textContent = String(filas); }
                        };
                        res = defThefts
                            ? await rxFuelCorrePlataforma(desc.tpl, listaUn, r.desde, r.hasta, defThefts, prog, RX_INF._token, RX_INF.fuel)
                            : await rxInfCorre(desc.tpl, r.desde, r.hasta, listaUn, prog, RX_INF._token, 'flota');
                        RX_INF.fuelPlat = desc.tpl.nombre;
                    } else if (esFuel) {
                        const base = (RX_INF.alcance === 'sel') ? (sel || []) : rxFuelUnidadesTodas(r.desde);
                        // Filtro por marca de sensor: evita barrer la flota
                        // entera; con "(SC)" solo se consultan esas unidades.
                        const lista = rxFuelFiltraMarca(base, RX_INF.fuel.marca);
                        if (!lista.length) {
                            RX_INF._buscando = false; finProg();
                            adviceWarn('Sin unidades', RX_INF.fuel.marca
                                ? ('Ninguna unidad coincide con la marca "' + RX_INF.fuel.marca + '".')
                                : 'No hay unidades que revisar en ese periodo.');
                            pinta();
                            return;
                        }
                        // El filtro de geocercas es de las plantillas de la
                        // plataforma: en combustible no aplica.
                        RX_INF.zonas = []; RX_INF.eco = '';
                        RX_INF.fuelPlat = '';
                        res = await rxFuelCorre(lista, r.desde, r.hasta, RX_INF.fuel, (h, t, filas, eco) => {
                            RX_INF.prog = { activo: true, hechas: h, total: t, filas: filas, txt: '', pct: 6 + Math.round((h / Math.max(1, t)) * 90) };
                            setProg(RX_INF.prog.pct,
                                'Combustible \u00b7 ' + h + '/' + t + (eco ? ' \u00b7 ' + eco : '') +
                                (filas ? ' \u00b7 ' + filas + ' perdida(s)' : ''));
                            const dyn = byId('rgi-dyn');
                            if (dyn) { const p = dyn.querySelector('.rgi-kpi b'); if (p) p.textContent = String(filas); }
                        }, RX_INF._token);
                    } else {
                        res = await rxInfCorre(RX_INF.tpl, r.desde, r.hasta, sel, (h, t, filas, eco) => {
                            RX_INF.prog = { activo: true, hechas: h, total: t, filas: filas, txt: '', pct: 6 + Math.round((h / Math.max(1, t)) * 90) };
                            setProg(RX_INF.prog.pct,
                                (RX_INF.tpl ? RX_INF.tpl.nombre + ' \u00b7 ' : '') + h + '/' + t +
                                (eco ? ' \u00b7 ' + eco : '') + (filas ? ' \u00b7 ' + filas + ' fila(s)' : ''));
                            const dyn = byId('rgi-dyn');
                            if (dyn) { const p = dyn.querySelector('.rgi-kpi b'); if (p) p.textContent = String(filas); }
                        }, RX_INF._token);
                    }
                } catch (e) {
                    res = { cols: RX_INF.cols, filas: RX_INF.filas, trozos: 0, hechos: 0, objetos: 0, fallos: 1, errores: [(e && e.message) || e], cacheados: 0, ms: 0, cancelado: false };
                }
                RX_INF._buscando = false;
                finProg();
                RX_INF.cols = res.cols || [];
                RX_INF.filas = res.filas || [];
                RX_INF.tablas = res.tablas || [];
                // v8.17: detalle por incidencia (serie, traza, chofer) para las
                // hojas con grafica y mapa, la vista y el PDF.
                RX_INF.incidencias = Array.isArray(res.incidencias) ? res.incidencias : [];
                RX_INF.tablaSel = (RX_INF.tablas[0] && RX_INF.tablas[0].idx != null) ? RX_INF.tablas[0].idx : null;
                // Las unidades y las columnas de un informe nuevo no tienen
                // por que ser las del anterior: se limpia la seleccion.
                RX_INF.uniSel = {};
                RX_INF.colsOcultas = {};
                if (esFuel) RX_INF.fuelSinSensor = (res.conSensor === 0 && res.sinSensor > 0);
                const v = rxInfVista();
                RX_INF.meta = {
                    filas: RX_INF.filas.length, unidades: v.unidades, trozos: res.trozos, objetos: res.objetos,
                    ms: res.ms, fallos: res.fallos, errores: res.errores, cacheados: res.cacheados,
                    lleno: res.lleno, bloqueado: res.bloqueado, recortado: res.recortado,
                    conSensor: res.conSensor, sinSensor: res.sinSensor, sensoresFallo: res.sensoresFallo,
                    robos: res.robos, sospechas: res.sospechas, descartados: res.descartados,
                    litrosRobo: res.litrosRobo, lugares: res.lugares, crudos: res.crudos, unidos: res.unidos,
                    carn: !!res.carn, carnMeta: res.carn ? res.meta : null
                };
                pinta();
                if (res.cancelado) advice('Informe cancelado', RX_INF.filas.length + ' fila(s) hasta donde lleg\u00f3 (quedan guardadas).');
                else if (esFuel && res.conSensor === 0 && res.sinSensor > 0 && !RX_INF.filas.length) {
                    adviceWarn('Sin sensor de combustible', 'Ninguna unidad del alcance publica nivel de combustible. Usa una plantilla de combustible de la plataforma.');
                } else if (res.carn) {
                    const mc = res.meta;
                    adviceOk('Convergencia con carnada', mc.puntos + ' punto(s) marcado(s): ' + mc.alta + ' alta(s), ' + mc.media + ' media(s), ' + mc.baja +
                        ' baja(s) \u00b7 ' + rxInfFmt(Math.round(mc.litrosPuntos)) + ' L' + (res.fallos ? ' \u00b7 ' + res.fallos + ' error(es)' : '') +
                        ' \u00b7 ' + Math.round(res.ms / 1000) + ' s');
                } else if (esFuel && res.robos != null) {
                    adviceOk('Perdidas de combustible', res.robos + ' robo(s) probable(s), ' + res.sospechas + ' sospechoso(s), ' +
                        res.descartados + ' descartado(s)' + (res.fallos ? ' \u00b7 ' + res.fallos + ' error(es)' : '') +
                        ' \u00b7 ' + Math.round(res.ms / 1000) + ' s');
                } else adviceOk(esFuel ? 'Perdidas de combustible' : 'Informe generado', RX_INF.filas.length + (esFuel ? ' perdida(s)' : ' fila(s)') +
                    ' de ' + (RX_INF.tpl ? RX_INF.tpl.nombre : '') +
                    (res.fallos ? ' \u00b7 ' + res.fallos + ' error(es)' : '') + ' \u00b7 ' + Math.round(res.ms / 1000) + ' s');
            };
            box.addEventListener('click', async (ev) => {
                const btn = ev.target.closest && ev.target.closest('button');
                if (btn && box.contains(btn)) {
                    if (btn.id === 'rgi-ejecutar') { ejecutar(); return; }
                    if (btn.id === 'rgi-cancel') {
                        if (RX_INF._token) RX_INF._token.cancelado = true;
                        setProg(99, 'Cancelando\u2026');
                        return;
                    }
                    if (btn.id === 'rgi-tpl-cargar') { await cargarTpl(); return; }
                    // Respaldo: ejecutar la plantilla de combustible de la
                    // plataforma cuando ninguna unidad publica sensor.
                    if (btn.id === 'rgi-fuel-tpl') {
                        const t = rxInfTplDeClave(btn.dataset.tpl || '');
                        const ft = t ? (plantillas.filter((x) => rxInfClave(x) === rxInfClave(t))[0] || t) : null;
                        if (ft) {
                            RX_INF.tpl = ft;
                            RX_INF.cols = []; RX_INF.filas = []; RX_INF.meta = null;
                            RX_INF.fuelSinSensor = false;
                            rxInfFiltrosCargar();
                            pinta();
                            ejecutar();
                        }
                        return;
                    }
                    if (btn.id === 'rgi-diag') {
                        const det = { ultimo: RX_INF.diag, intentos: RX_INF.intentos || [] };
                        try { await navigator.clipboard.writeText(JSON.stringify(det, null, 1)); } catch (_) { /* noop */ }
                        console.log('[Rondo] intentos de informe', det);
                        advice('Detalle copiado', 'Tambi\u00e9n est\u00e1 en la consola del navegador.');
                        return;
                    }
                    if (btn.id === 'rgi-cache-limpiar') {
                        rxInfCacheLimpiar();
                        RX_INF.cols = []; RX_INF.filas = []; RX_INF.meta = null;
                        adviceOk('Resultados guardados vaciados', 'La pr\u00f3xima ejecuci\u00f3n los vuelve a calcular.');
                        pinta();
                        return;
                    }
                    if (btn.id === 'rgi-carn-lleg') {
                        if (RX_INF._buscando) return;
                        RX_INF.carn.llegadas = !RX_INF.carn.llegadas;
                        pinta();
                        return;
                    }
                    if (btn.id === 'rgi-fuel-recup-plat') {
                        if (RX_INF._buscando) return;
                        RX_INF.fuel.recuperaPlat = !RX_INF.fuel.recuperaPlat;
                        pinta();
                        return;
                    }
                    if (btn.id === 'rgi-carn-geodesc') {
                        if (RX_INF._buscando) return;
                        RX_INF.carn.geoDescarta = !RX_INF.carn.geoDescarta;
                        pinta();
                        return;
                    }
                    if (btn.id === 'rgi-carn-csv') {
                        if (!RX_CARN.res) return;
                        rxInfDescarga(carnCSVDatos(RX_CARN.res), 'rondo_convergencia_carnada_' + new Date().toISOString().slice(0, 10) + '.csv', 'text/csv;charset=utf-8;');
                        adviceOk('Datos por punto exportados', RX_CARN.res.puntos.length + ' punto(s)');
                        return;
                    }
                    if (btn.id === 'rgi-carn-geo') {
                        if (!RX_CARN.res || !RX_CARN.res.puntos.length) return;
                        const n = carnCreaGeocercas(RX_CARN.res.puntos, RX_CARN.res.cfg.radio, 30);
                        if (n) adviceOk('Geocercas creadas', n + ' geocerca(s) de Rondo en los puntos (c\u00edrculos de ' + RX_CARN.res.cfg.radio + ' m).');
                        else adviceWarn('Sin geocercas nuevas', 'No se pudo crear ninguna (l\u00edmite de geocercas de la app o puntos ya creados).');
                        return;
                    }
                    if (btn.id === 'rgi-incidencias') {
                        if (!RX_INF.incidencias || !RX_INF.incidencias.length) {
                            adviceWarn('Sin incidencias', 'Ejecuta primero el informe de combustible.');
                            return;
                        }
                        const sub = ((RX_INF.tpl && RX_INF.tpl.nombre) || 'Perdida de combustible') +
                            (RX_INF.desde || RX_INF.hasta ? (' \u00b7 ' + (RX_INF.desde || '') + ' \u2192 ' + (RX_INF.hasta || 'hoy')) : '');
                        abrirDialogo({
                            titulo: 'Incidencias de combustible',
                            icon: UIS.riesgo,
                            html: rxFuelIncidenciasHTML(RX_INF.incidencias, { portada: true, subtitulo: sub }),
                            okText: 'Cerrar', cancel: false, ancho: 940
                        });
                        return;
                    }
                    if (btn.id === 'rgi-pdf' && RX_INF.tpl && RX_INF.tpl.carnada && RX_CARN.res) {                        try {
                            rxImprimirHTML(carnHTML(RX_CARN.res));
                            advice('Reporte listo', 'Elige "Guardar como PDF" en el di\u00e1logo de impresi\u00f3n.');
                        } catch (e) {
                            adviceErr('No se pudo preparar el reporte', (e && e.message) || 'error inesperado');
                        }
                        return;
                    }
                    if (btn.id === 'rgi-pdf' || btn.id === 'rgi-csv' || btn.id === 'rgi-md') {
                        leeFechas();
                        const v = rxInfVista();
                        if (!v.cols.length) { adviceWarn('Sin resultados', 'Ejecuta primero el informe.'); return; }
                        const titulo = 'Informe: ' + ((RX_INF.tpl && RX_INF.tpl.nombre) || 'plantilla');
                        const sub = (RX_INF.desde || '') + ' \u2192 ' + (RX_INF.hasta || 'hoy') +
                            ' \u00b7 ' + (RX_INF.vista === 'unidad' ? 'resumen por unidad' : 'filas');
                        const rec = rxInfRecortaVisible(v.cols, v.filas);
                        if (btn.id === 'rgi-pdf') {
                            // Si algo del documento falla, se dice: antes el
                            // boton no hacia nada y no habia forma de saberlo.
                            try {
                                rxImprimirHTML(rxInfHTML({
                                    titulo: titulo, subtitulo: sub, cols: rec.cols, filas: rec.filas,
                                    mapa: rxInfMapaHTML(v, 660, 240),
                                    meta: Object.assign({}, v.meta, { unidades: v.unidades }),
                                    resumen: rxInfResumenLinea(v),
                                    esFuel: rxFuelEsTpl(RX_INF.tpl),
                                    incidenciasHtml: rxFuelEsTpl(RX_INF.tpl) ? rxFuelIncidenciasHTML(RX_INF.incidencias) : ''
                                }));
                                advice('Reporte listo', 'Elige "Guardar como PDF" en el di\u00e1logo de impresi\u00f3n.');
                            } catch (e) {
                                adviceErr('No se pudo preparar el reporte', (e && e.message) || 'error inesperado');
                            }
                            return;
                        }
                        if (btn.id === 'rgi-csv') {
                            rxInfDescarga(rxInfCSVTexto(rec.cols, rec.filas, [
                                'Informe', (RX_INF.tpl && RX_INF.tpl.nombre) || '',
                                'Desde', RX_INF.desde || '', 'Hasta', RX_INF.hasta || '',
                                'Vista', RX_INF.vista, 'Generado', rxFechaHora(Date.now(), true)
                            ]), rxInfNombreArchivo(RX_INF.tpl, RX_INF.vista, '.csv'), 'text/csv;charset=utf-8;');
                            adviceOk('Informe exportado', v.filas.length + ' fila(s) en CSV');
                            return;
                        }
                        const L = ['# ' + titulo, '', '- ' + sub, '- ' + rxInfResumenLinea(v), '',
                            '| ' + rec.cols.slice(0, 14).join(' | ') + ' |',
                            '| ' + rec.cols.slice(0, 14).map(() => '---').join(' | ') + ' |'];
                        for (const f of rec.filas.slice(0, 500)) {
                            L.push('| ' + rec.cols.slice(0, 14).map((c, i) => String(f[i] == null ? '-' : f[i]).replace(/\|/g, '/')).join(' | ') + ' |');
                        }
                        const txt = L.join('\n');
                        if (typeof rxReplayDescargar === 'function') rxReplayDescargar(rxInfNombreArchivo(RX_INF.tpl, RX_INF.vista, '.md'), txt, 'text/markdown;charset=utf-8;');
                        else rxInfDescarga(txt, rxInfNombreArchivo(RX_INF.tpl, RX_INF.vista, '.md'), 'text/markdown;charset=utf-8;');
                        adviceOk('Informe exportado', v.filas.length + ' fila(s)');
                        return;
                    }
                }
                // Ejecutar una plantilla concreta desde su tarjeta.
                const rb = ev.target.closest && ev.target.closest('[data-tplrun]');
                if (rb && box.contains(rb)) {
                    const t = rxInfTplDeClave(rb.dataset.tplrun);
                    if (t) {
                        RX_INF.tpl = plantillas.filter((x) => rxInfClave(x) === rxInfClave(t))[0] || t;
                        rxInfFiltrosCargar();
                        ejecutar();
                    }
                    return;
                }
                // Elegir plantilla: se lee lo que declara y se repinta.
                const tb = ev.target.closest && ev.target.closest('[data-tpl]');
                if (tb && box.contains(tb)) {
                    if (RX_INF._buscando) return;
                    const t = rxInfTplDeClave(tb.dataset.tpl);
                    if (t) {
                        RX_INF.tpl = plantillas.filter((x) => rxInfClave(x) === rxInfClave(t))[0] || t;
                        rxInfFiltrosCargar();
                        // Cambiar de plantilla invalida lo calculado y los
                        // filtros que dependian de sus columnas.
                        RX_INF.cols = []; RX_INF.filas = []; RX_INF.meta = null;
                        RX_INF.zonas = []; RX_INF.eco = ''; RX_INF.orden = null;
                        RX_INF.decl = null; RX_INF._declKey = ''; RX_INF.tablasSel = {};
                    }
                    pinta();
                    if (t) declara();
                    return;
                }
                // Marcar geocercas (plantillas de geocercas).
                const zb = ev.target.closest && ev.target.closest('[data-zona]');
                if (zb && box.contains(zb)) {
                    if (RX_INF._buscando) return;
                    const z = zb.dataset.zona;
                    const i = RX_INF.zonas.indexOf(z);
                    if (i >= 0) RX_INF.zonas.splice(i, 1); else RX_INF.zonas.push(z);
                    pinta();
                    return;
                }
                if (ev.target.closest && ev.target.closest('#rgi-geos-todas')) {
                    if (RX_INF._buscando) return;
                    RX_INF.zonas = rxInfZonasDisponibles();
                    pinta();
                    return;
                }
                if (ev.target.closest && ev.target.closest('#rgi-geos-ninguna')) {
                    if (RX_INF._buscando) return;
                    RX_INF.zonas = [];
                    pinta();
                    return;
                }
                // Ordenar por cabecera de la tabla de resultados.
                const th = ev.target.closest && ev.target.closest('th.ord');
                if (th && box.contains(th)) {
                    const c = Number(th.dataset.col);
                    if (isFinite(c)) {
                        if (RX_INF.orden && RX_INF.orden.col === c) RX_INF.orden.dir = -RX_INF.orden.dir;
                        else RX_INF.orden = { col: c, dir: 1 };
                        pinta();
                    }
                    return;
                }
                // Cambiar de tabla (pestanas): la activa pasa a ser la vista.
                const tb2 = ev.target.closest && ev.target.closest('[data-tab]');
                if (tb2 && box.contains(tb2)) {
                    if (RX_INF._buscando) return;
                    const idxTab = Number(tb2.dataset.tab);
                    const t = (RX_INF.tablas || []).filter((x) => x.idx === idxTab)[0];
                    if (t) {
                        RX_INF.tablaSel = idxTab;
                        RX_INF.cols = t.cols;
                        RX_INF.filas = t.filas;
                        RX_INF.orden = null;
                        pinta();
                    }
                    return;
                }
                // Marcar/desmarcar una unidad (filtro tipo Excel).
                const ub2 = ev.target.closest && ev.target.closest('[data-uni]');
                if (ub2 && box.contains(ub2)) {
                    if (RX_INF._buscando) return;
                    const u = ub2.dataset.uni;
                    if (RX_INF.uniSel[u]) delete RX_INF.uniSel[u]; else RX_INF.uniSel[u] = 1;
                    pintaResultados();
                    return;
                }
                if (ev.target.closest && ev.target.closest('#rgi-conductor')) {
                    if (RX_INF._buscando) return;
                    if (RX_INF.conductor) { RX_INF.conductor = null; pinta(); return; }
                    if (!RX_INF.tpl) return;
                    RX_INF.conductor = { cargando: 1 };
                    pinta();
                    const mapa = await rxInfCargaConductores(RX_INF.tpl.rid);
                    RX_INF.conductor = (mapa && Object.keys(mapa).length) ? mapa : null;
                    if (!RX_INF.conductor) adviceWarn('Sin conductores', 'La plataforma no devolvio asignaciones unidad-conductor.');
                    pinta();
                    return;
                }
                if (ev.target.closest && ev.target.closest('#rgi-uni-limpiar')) {
                    if (RX_INF._buscando) return;
                    RX_INF.uniSel = {};
                    pintaResultados();
                    return;
                }
                // Mostrar u ocultar una columna.
                const cb = ev.target.closest && ev.target.closest('[data-colvis]');
                if (cb && box.contains(cb)) {
                    if (RX_INF._buscando) return;
                    const i = Number(cb.dataset.colvis);
                    if (RX_INF.colsOcultas[i]) delete RX_INF.colsOcultas[i]; else RX_INF.colsOcultas[i] = 1;
                    pinta();
                    return;
                }
                const b = ev.target.closest && ev.target.closest('[data-i]');
                if (!b || !box.contains(b)) return;
                if (RX_INF._buscando) return;
                if (b.dataset.i === 'rango') { RX_INF.rango = b.dataset.v; RX_INF.desde = ''; RX_INF.hasta = ''; }
                else RX_INF[b.dataset.i] = b.dataset.v;
                pinta();
            });
            // Tablas de la plantilla que se calculan (chips propios).
            box.addEventListener('click', (ev) => {
                if (ev.target.closest && ev.target.closest('#rgi-tabsel-todas')) {
                    if (RX_INF._buscando) return;
                    RX_INF.tablasSel = {};
                    pinta();
                    return;
                }
                const tsb = ev.target.closest && ev.target.closest('[data-tabsel]');
                if (!tsb || !box.contains(tsb)) return;
                if (RX_INF._buscando) return;
                const nm = tsb.dataset.tabsel;
                const todas = rxInfTablasDe(RX_INF.decl).map((t) => t.n);
                // Sin seleccion = todas activas: la primera pulsacion deja solo la pulsada.
                const act = Object.keys(RX_INF.tablasSel || {}).filter((k) => RX_INF.tablasSel[k]);
                if (!act.length) { RX_INF.tablasSel = {}; RX_INF.tablasSel[nm] = 1; }
                else if (RX_INF.tablasSel[nm]) { delete RX_INF.tablasSel[nm]; }
                else { RX_INF.tablasSel[nm] = 1; }
                const act2 = Object.keys(RX_INF.tablasSel).filter((k) => RX_INF.tablasSel[k]);
                if (act2.length === todas.length) RX_INF.tablasSel = {};
                pinta();
            });
            // Estado del motor del reporte de combustible (chips propios).
            box.addEventListener('click', (ev) => {
                const fm = ev.target.closest && ev.target.closest('[data-fuelmotor]');
                if (!fm || !box.contains(fm)) return;
                if (RX_INF._buscando) return;
                RX_INF.fuel.motor = fm.dataset.fuelmotor || 'todos';
                pinta();
            });
            // Fuente del reporte de combustible: plataforma o sensor propio.
            box.addEventListener('click', (ev) => {
                const fs = ev.target.closest && ev.target.closest('[data-fuelsrc]');
                if (!fs || !box.contains(fs)) return;
                if (RX_INF._buscando) return;
                RX_INF.fuel.fuente = fs.dataset.fuelsrc || 'plataforma';
                if (RX_INF.fuel.fuente === 'plataforma' && !RX_INF.fuel._desc) {
                    adviceWarn('Sin plantilla de plataforma', 'No se encontro una plantilla de combustible; se usara el sensor propio.');
                }
                pinta();
            });
            box.addEventListener('change', (ev) => {
                const t = ev.target;
                if (t && t.dataset && t.dataset.filtro) { rxInfFiltrosGuardar(); return; }
            });
            box.addEventListener('input', (ev) => {
                const t = ev.target;
                if (!t) return;
                if (t.id === 'rgi-buscar') {
                    RX_INF.busca = t.value || '';
                    // Solo se repinta la lista: el input no pierde el foco.
                    const cont = byId('rgi-lista');
                    if (cont) {
                        cont.innerHTML = listaTpl().map((x) => '<div class="rgi-tpl' +
                            (rxInfClave(x) === rxInfClave(RX_INF.tpl) ? ' activo' : '') + '">' +
                            '<button type="button" class="rgi-tpl-sel" data-tpl="' + esc(rxInfClave(x)) + '">' +
                            '<b>' + esc(x.nombre) + '</b><i>' + esc(tplSub(x)) + '</i></button></div>').join('');
                    }
                    const n = byId('rgi-busca-n');
                    if (n) n.textContent = listaTpl().length + '/' + plantillas.length;
                    return;
                }
                if (t.id === 'rgi-zona-busca') {
                    RX_INF.zonaBusca = t.value || '';
                    const cont = byId('rgi-zonas');
                    if (cont) {
                        cont.innerHTML = rxInfZonasDisponibles().map((z) => '<button type="button" class="rgi-chip' +
                            (RX_INF.zonas.indexOf(z) >= 0 ? ' activo' : '') + '" data-zona="' + esc(z) + '">' + esc(z) + '</button>').join('');
                    }
                    const n = byId('rgi-zona-busca-n');
                    if (n) n.textContent = String(rxInfZonasDisponibles().length);
                    return;
                }
                if (t.id === 'rgi-eco') { RX_INF.eco = t.value || ''; pintaResultados(); return; }
                if (t.id === 'rgi-q') { RX_INF.q = t.value || ''; pintaResultados(); return; }
                if (t.id === 'rgi-fuel-litros') { RX_INF.fuel.litros = Math.max(1, Number(t.value) || RX_INF.fuel.litros); return; }
                if (t.id === 'rgi-fuel-min') { RX_INF.fuel.min = clamp(Number(t.value) || RX_INF.fuel.min, 1, 60); return; }
                if (t.id === 'rgi-carn-max') { RX_INF.carn.maxUnid = clamp(Math.round(Number(t.value) || RX_INF.carn.maxUnid), 1, 200); return; }
                if (t.id === 'rgi-carn-min') { RX_INF.carn.minCarnada = clamp(Math.round(Number(t.value) || RX_INF.carn.minCarnada), 1, 50); return; }
                if (t.id === 'rgi-carn-radio') { RX_INF.carn.radio = clamp(Number(t.value) || RX_INF.carn.radio, 5, 500); return; }
                if (t.id === 'rgi-carn-unir') { RX_INF.carn.unir = clamp(Number(t.value) || RX_INF.carn.unir, 10, 2000); return; }
                if (t.id === 'rgi-carn-top') { RX_INF.carn.topPuntos = clamp(Math.round(Number(t.value) || RX_INF.carn.topPuntos), 1, 60); return; }
                if (t.id === 'rgi-carn-vent') { RX_INF.carn.ventanaH = clamp(Number(t.value) || RX_INF.carn.ventanaH, 1, 72); return; }
                if (t.id === 'rgi-fuel-recup') { RX_INF.fuel.recuperaMin = clamp(Math.round(Number(t.value) || RX_INF.fuel.recuperaMin), 2, 180); return; }
                if (t.id === 'rgi-fuel-tasa') { RX_INF.fuel.tasa = clamp(Number(t.value) || RX_INF.fuel.tasa, 0.5, 1000); return; }
                if (t.id === 'rgi-fuel-vel') { RX_INF.fuel.vel = clamp(Number(t.value) || 0, 0, 40); return; }
                if (t.id === 'rgi-fuel-km') { RX_INF.fuel.km = clamp(Number(t.value) || RX_INF.fuel.km, 1, 2000); return; }
                if (t.id === 'rgi-fuel-l100') { RX_INF.fuel.l100 = clamp(Number(t.value) || 0, 0, 100); return; }
                if (t.id === 'rgi-fuel-sensor') { RX_INF.fuel.sensor = t.value || ''; return; }
                if (t.id === 'rgi-fuel-marca') {
                    RX_INF.fuel.marca = t.value || '';
                    // Solo se repinta el contador, para no perder el foco.
                    const base = (RX_INF.alcance === 'sel') ? unidadesSel() : rxFuelUnidadesTodas(0);
                    const n = byId('rgi-fuel-marca');
                    const cont = n && n.parentNode && n.parentNode.querySelector('i');
                    if (cont) cont.textContent = rxFuelFiltraMarca(base, RX_INF.fuel.marca).length + '/' + base.length;
                    return;
                }
                if (t.dataset && t.dataset.filtro) { RX_INF.filtros[t.dataset.filtro] = t.value || ''; return; }
                if (t.id === 'rgi-uni-busca') {
                    // Solo se repinta la lista: el campo no pierde el foco.
                    RX_INF.uniBusca = t.value || '';
                    const cont = byId('rgi-unis');
                    if (cont) {
                        const v = rxInfVista();
                        const setU = {};
                        (RX_INF.filas || []).forEach((f) => {
                            const u = String(f[v.iUni] == null ? '' : f[v.iUni]).trim();
                            if (u) setU[u] = 1;
                        });
                        const q = norm(RX_INF.uniBusca || '');
                        cont.innerHTML = Object.keys(setU).sort((a, b) => String(a).localeCompare(String(b), 'es'))
                            .filter((u) => !q || norm(u).indexOf(q) >= 0)
                            .map((u) => '<button type="button" class="rgi-chip' + (RX_INF.uniSel[u] ? ' activo' : '') +
                                '" data-uni="' + esc(u) + '">' + esc(u) + '</button>').join('');
                    }
                    return;
                }
            });
            cargarTpl();
        }
    });
}
