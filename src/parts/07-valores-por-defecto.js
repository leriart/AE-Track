    /* ============================ VALORES POR DEFECTO ============================ */
    const DEFAULTS = Object.freeze({
        pollMs: 10000,
        offlineMin: 5,
        gpsMin: 15,
        stopMin: 30,
        zonaMin: 20,
        descoMin: 25,
        velMax: 110,
        cooldownMin: 45,
        // v6.0.11: regla "exceso de velocidad sostenido". A diferencia de
        // `velocidad` (instantanea), exige mantener la velocidad por encima
        // del umbral durante N minutos, asi que no avisa por picos puntuales.
        velSostenidaKmh: 90,
        velSostenidaMin: 5,
        voice: true,
        voiceLang: 'es-MX',
        voiceVoice: '',         // nombre exacto de la voz del navegador (opcional)
        vozMotor: 'online',     // 'web' (navegador) | 'online' (StreamElements) | 'google'. Por defecto online: la Web Speech API no suena en muchos Linux.
        vozOnline: 'Mia',       // voz online (StreamElements/Polly)
        vozVolumen: 1,          // volumen 0..1
        vozTest: 'Aviso de prueba de Rondo. Unidad 1234 sin senal hace cinco minutos.', // frase del boton Probar voz

        // ── IA de razonamiento ───────────────────────────────────────────
        // El user mete su API key (se guarda en localStorage, prefijo
        // rondo.api.*, nunca sale del navegador salvo al endpoint del
        // proveedor). La IA se invoca manualmente desde el boton
        // "Analizar con IA" en cada aviso. Devuelve veredicto:
        //   {verdict:'falso_positivo'|'normal'|'sospechoso'|'critico',
        //    resumen:'...', recomendaciones:['...']}
        iaHabilitada: false,    // requiere API key para activarse
        iaProveedor: 'deepseek', // 'deepseek'|'nvidia'|'kimi'|'moonshot'|'minimax'|'custom'
        iaApiKey: '',           // API key (NUNCA sale del navegador salvo al endpoint)
        iaEndpoint: '',         // opcional: override del endpoint (util para Kimi.ai vs Moonshot)
        iaModelo: '',           // opcional: override del modelo (si vacio, usa el del proveedor)
        iaTemperature: '',      // opcional: '' = omitir (usa el default del modelo)
        iaMaxTokens: '',        // opcional: '' = omitir (usa el default del modelo)
        iaRadioPoisM: 250,      // radio (m) para pedir POIs a Overpass
        iaTimeoutS: 25,         // timeout para la llamada a la IA
        // v5.14: analisis en lote y resumen narrativo del informe.
        iaBatchMax: 25,         // tope de avisos que envia aiAnalizarLote en una sola llamada
        iaResumenInforme: true, // anadir bloque "## Resumen IA" al informe Markdown diario
        iaLimiteDiario: 200,    // tope blando de llamadas IA/dia (cache + colas)
        iaCacheTTL: 21600,      // TTL del cache de respuestas IA (s, 6h por defecto)
        // v6.0.11: topes del contexto que se manda a la IA (unidades y
        // geocercas). Antes estaban fijos en el codigo; ahora son ajustables
        // para ampliar o recortar el alcance del chat/analisis de flota.
        iaMaxUnidades: 120,     // unidades incluidas en el contexto de la IA
        iaMaxGeocercas: 1200,   // geocercas incluidas en el contexto de la IA
        // v6.0.9: la IA amplia el contexto consultando la API de Wialon
        // (campos personalizados e historial de las unidades mencionadas en
        // la pregunta). Solo lectura. El reporte del servidor es opcional
        // porque puede interferir con los reportes de la propia plataforma.
        iaContextoAPI: true,
        iaReporteServidor: false,
        beep: true,
        beepVol: 0.06,
        desktop: false,
        toastSeg: 12,
        severidadMin: 'bajo',
        watchAll: false,
        autoOpen: false,
        loadZones: true,
        geocode: true,
        historico: true,
        // v6.0.7: busqueda de lugares/municipios. Pais ISO (por defecto Mexico)
        // y sesgo por cercania a la unidad para no traer resultados en ingles
        // ni de otros paises.
        geoPais: 'mx',
        geoBiasKm: 200,
        verificar: false,
        verifSeg: 6,
        theme: 'oscuro',
        density: 'normal',
        acento: '#850D22',
        // v6.0.14: heredar el color de acento del skin de la plataforma
        // (AE-Track/Wialon) para que el panel combine con la pagina. Opt-in.
        temaPlataforma: false,
        // v6.9.1: reestiliza la pagina de la plataforma con la paleta de Rondo
        // (experimental, opt-in). Cubre acento, superficies, texto y bordes; se
        // aplica con !important sobre :root,html,body y respeta el tema claro/oscuro.
        estiloPagina: false,
        // Capa de rendimiento sobre la plataforma: menos repintado y
        // composicion (fuera desenfoques, filas/listas fuera de pantalla no se
        // pintan, imagenes diferidas, transiciones baratas). No toca la red ni
        // el JS de la plataforma; se apaga desde Ajustes.
        rendimientoPagina: true,
        // v8.18: abre el monitoreo en modo ligero (mapa Canvas 2D y lista
        // virtualizada) al iniciar. Opt-in: apagado por defecto.
        modoLigero: false,
        idiomaPlataforma: false,
        escalaUI: 1,
        contornos: true,
        contornoHoras: 24,
        mostrarCoords: false,
        panelLado: 'derecha',
        panelAncho: 460,
        panelVisible: false,
        ocultarAlClicFuera: true,
        confirmarCierre: true,
        osrm: true,
        overpass: false,
        desvioM: 250,
        desvioMin: 5,
        retornoM: 400,
        retornoPct: 25,
        giroGrados: 130,
        giroMin: 3,
        demoraBaseMin: 30,
        trazado: true,
        trazadoMax: 500,
        partidaHoras: 6,
        paradaMin: 15,
        // Replay: un hueco de reporte >= N min con la posicion practicamente
        // igual se interpreta como parada con el motor apagado (la unidad
        // dejo de reportar). Sirve para clasificar las paradas cuando la
        // instalacion no expone un sensor de motor.
        replayGapMin: 15,
        // Opciones del reporte PDF del recorrido (checkboxes de la pestana
        // Replay). Cada clave decide si esa parte aparece en el PDF.
        replayReporte: Object.freeze({
            mapa: true, kpis: true, paradas: true, eventos: true,
            puntos: true, coords: true, soloOff: false
        }),
        historialHoras: 168,
        analizarAuto: true,
        autoRuta: false,
        autoRutaModo: 'osrm',
        caravanaM: 300,
        caravanaCercaM: 2000,
        // Zonas de riesgo. Por defecto URL vac\u00eda: Rondo no intenta cargar nada
        // hasta que el usuario pegue una URL en Ajustes > Riesgo.
        riesgoUrl: '',
        riesgoFormato: 'auto',   // 'csv' | 'json' | 'auto'
        riesgoMinScore: 1,
        riesgoRadioMul: 1,
        // v5.14: regla predictiva de aproximacion a zona de riesgo. Avisa
        // ANTES de que la unidad llegue a la zona (no despues como
        // riesgoSinSenal). Pensado para horarios nocturnos y ventanas de
        // alto riesgo (deshuesaderos, lotes, etc).
        riesgoPredictMinScore: 4,         // score minimo de la zona para disparar
        riesgoPredictBufferM: 500,        // metros extra de anticipacion mas alla del radio
        riesgoPredictNocturno: false,     // si true, solo dispara de noche
        riesgoPredictNocturnoDesde: '22:00',
        riesgoPredictNocturnoHasta: '05:00',
        riesgoPredictVelMin: 5,           // km/h: ignorar unidades detenidas
        riesgoPredictCooldownS: 300,      // segundos entre alertas repetidas por misma unidad+zona
        // v5.14.4: regla "detenida en geocerca". Dispara una sola vez
        // por episodio (cuando la unidad lleva N min parada dentro de
        // una geocerca). Si la unidad se mueve o sale de la geocerca,
        // rearma para volver a avisar en el siguiente episodio.
        geocercaDetenidoMin: 5,          // minutos detenido dentro de geocerca para alertar
        // v6.0.2: segundos que debe sostenerse un cambio de geocerca antes de
        // avisar ENTER/EXIT. Evita el parpadeo de avisos cuando el GPS oscila
        // en el borde de una geocerca.
        geocercaEstableSeg: 15,
        // v6.12: "Alerta de geocercas" (pestana Zonas > Geocercas). Cada
        // geocerca lleva SU PROPIA alerta, editable desde la campana de su
        // tarjeta: a quien vigila, con que gravedad y si dispara al pasar,
        // al detenerse o al detenerse con el motor apagado.
        // porZona: nombre de la geocerca -> ajustes; reglas.geoAlerta es el
        // interruptor maestro de todas ellas.
        geoAlertas: Object.freeze({
            // nombre de la geocerca -> { on, alcance, severidad, disparo,
            // minMin, motorMin, estableSeg, cooldownS }
            porZona: Object.freeze({}),
            // 'vigiladas' (solo la lista vigilada) | 'todas'
            alcance: 'vigiladas',
            // 'bajo' | 'medio' | 'alto' | 'critico'
            severidad: 'medio',
            // 'paso' (solo pasar) | 'detenida' | 'motor' (parada + motor apagado)
            disparo: 'paso',
            // minutos parada dentro para el disparador 'detenida'
            minMin: 2,
            // minutos sin reportar posicion = motor apagado (estimado)
            motorMin: 15,
            // histeresis: segundos dentro antes de dar la entrada
            estableSeg: 20,
            // 0 = usar el cooldown global de alertas
            cooldownS: 0
        }),
        // v8.3: deteccion PROPIA de robo/perdida de combustible (fragmento 56).
        // v8.15: calibracion crudo->litros y alerta EN VIVO (fragmento 61);
        // ver docs/COMBUSTIBLE.md. Apagada por defecto: se enciende en
        // Ajustes > Reglas > Combustible en vivo. Los tunables del informe
        // son los de COMB_DEF; los del vivo, los de COMB_VIVO_DEF.
        combustible: Object.freeze({
            // interruptor maestro del algoritmo propio
            on: false,
            // delta (L) por debajo del cual la caida es solo ruido
            litrosMin: 3,
            // ventana (min) para medir una caida
            ventanaMin: 2,
            // L/min: por encima y en menos de 5 s es un escalon de sensor
            ritmoMax: 60,
            // radio (m) para contar unidades carnada en el mismo punto
            radioM: 30,
            // si el nivel vuelve en menos de N min fue salpicadura/rebote
            reversionMin: 5,
            // +/- min para marcar un llenado contiguo
            llenadoMin: 30,
            // L/min: por debajo y sostenido es fuga (no un trasvase)
            fugaRitmo: 2,
            // duracion minima (s) para hablar de fuga
            fugaMinSeg: 1800,
            // capacidad tipica del tanque para filtrar deltas imposibles
            capacidadL: 400,
            // banda de ruido minima (L) si la serie es muy plana
            bandaMin: 0.5,
            // sigmas de MAD que forman la banda de ruido
            bandaK: 3,
            // 0 = la convergencia no filtra por hora (solo radio)
            convVentanaMin: 0,
            // ── v8.15: ALERTA EN VIVO ─────────────────────────────────────
            // Vigila el nivel de combustible mientras Rondo corre y avisa en
            // cuanto detecta un escalon sostenido con la unidad parada.
            // Requiere `on`. `alcance`: 'vigiladas' (lista seleccionada) o
            // 'flota' (todas las unidades con sensor de combustible).
            vivo: true,
            alcance: 'vigiladas',
            // cada cuanto se consulta la API (s)
            seg: 60,
            // unidades por ciclo cuando el alcance es 'flota' (rotacion)
            lote: 8,
            // caida minima (L) para avisar
            litrosVivo: 25,
            // umbral = max(litrosVivo, ruidoK * sigma del sensor)
            ruidoK: 6,
            // minutos de meseta estable antes del escalon
            antMin: 30,
            // minutos de meseta estable despues (confirmacion)
            postMin: 15,
            // desviacion maxima (L) dentro de una meseta
            estabL: 3,
            // km/h por encima de esto la unidad se movia
            velMax: 3,
            // si el nivel vuelve antes de N min, no fue perdida
            recuperaMinVivo: 120,
            // subida (L) que delata un repostaje cercano
            repostajeL: 15,
            // tope de cordura para el total de tanques (L)
            capacidadVivo: 900,
            // puntaje minimo 0-7 para avisar
            puntajeMin: 5,
            // horas minimas entre dos avisos de la misma unidad
            cooldownVivoMin: 180,
            // un evento mas viejo que N min ya no se avisa (evita alarmas
            // de historial al arrancar)
            recenciaMin: 180,
            // minutos de historial que se bajan al arrancar cada unidad (la
            // deteccion necesita 30 min de meseta + 15 de confirmacion)
            arranqueMin: 120
        }),
        // v8.16: alertas por correo con una API gratuita. Apagado por defecto.
        // La API key vive en el localStorage de este navegador, igual que la de
        // IA; solo se envia al endpoint del proveedor elegido.
        correo: Object.freeze({
            on: false,
            // 'brevo' (300/dia, destinatarios libres) o 'formsubmit' (sin cuenta)
            proveedor: 'brevo',
            apiKey: '',
            // remitente verificado en Brevo (obligatorio para Brevo)
            remitente: '',
            nombreRemitente: 'Rondo',
            // lista separada por comas, punto y coma o espacios
            destinatarios: '',
            // 'combustible' | 'combustible+riesgo' | 'todas'
            reglas: 'combustible',
            // severidad minima: bajo | medio | alto | critico
            sevMin: 'alto',
            // tope de correos por hora (evita inundar el buzon)
            maxHora: 20,
            asuntoPrefijo: '[Rondo]'
        }),
        // v8.17: registro local de choferes para el informe y el correo.
        // Una linea por asignacion: ECO, Nombre, desde, hasta (fechas ISO
        // opcionales). Se usa el chofer vigente a la hora del evento; si la
        // plataforma devuelve un conductor actual, se usa como respaldo.
        choferes: '',
        // v5.15: tolerancia de desvio por municipio. Mientras la unidad siga
        // DENTRO de un municipio por el que pasa su ruta (o una de sus
        // paradas), el desvio no se marca hasta desvioMunicipioM metros.
        desvioMunicipio: true,
        desvioMunicipioM: 3000,
        // v5.15: radio (m) para considerar "llego" a cada parada del plan.
        paradaLlegadaM: 150,
        // v6.13: las geocercas dibujadas en Rondo viven en la sesion. Con
        // esto a true se guardan tambien en localStorage y sobreviven a
        // cerrar el navegador (si no, se pierden al recargar).
        geolocalRecordar: false,
        // v5.14.7: checkbox del chat IA. false = solo vigiladas (default,
        // mas enfocado), true = toda la flota que reporta en la plataforma.
        chatTodaFlota: false,
        horario: Object.freeze({ on: true, desde: '06:00', hasta: '23:00' }),
        reglas: Object.freeze({
            offline: true,
            gpsPerdido: true,
            detenido: true,
            zona: true,
            geocerca: true,
            destino: false,
            desconexion: true,
            velocidad: false,
            // v6.0.11: exceso sostenido (velocidad por encima del umbral
            // durante velSostenidaMin minutos). Apagada por defecto.
            velocidadSostenida: false,
            desvio: false,
            retorno: false,
            giroU: false,
            demoraBase: false,
            riesgoSinSenal: true,
            // v5.14: alerta predictiva cuando una unidad en movimiento se
            // aproxima a una zona de alto riesgo. Apagada por defecto
            // para no generar ruido; se recomienda activarla en flotas
            // con paradas recurrentes cerca de deshuesaderos/lotes.
            riesgoPredict: false,
            // v5.14.4: alerta "detenida en geocerca". Cuando una unidad
            // lleva >= X min detenida DENTRO de una geocerca (no fuera,
            // no en movimiento), avisa con el texto literal pedido:
            // "La unidad X se encuentra detenida en la geocerca Y".
            geocercaDetenido: true,
            // v6.12: alerta de geocercas (seleccion de geocercas + gravedad
            // + disparador). Se configura en la pestana Zonas > Geocercas;
            // aqui solo el interruptor, igual que las demas reglas.
            geoAlerta: false
        })
    });

