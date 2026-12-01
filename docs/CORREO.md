# Alertas por correo

Rondo puede enviar cada alerta aceptada a una lista de correos usando una API
gratuita. El envio es inmediato (al momento de la alerta), sin servidores
propios y sin salir del navegador.

## Que se envia

- Solo las alertas que superan el **filtro de reglas** y la **severidad minima**
  configuradas.
- Por defecto: **solo robo de combustible** y severidad **alta**.
- El correo incluye: **vehiculo, fecha, hora, incidencia, datos de la
  incidencia y chofer**, ademas de zona y coordenadas.
- Para el robo de combustible se adjuntan como imagenes la **grafica del nivel
  antes/durante/despues** (QuickChart) y el **mapa de la incidencia** (mapa
  estatico), con enlaces a OpenStreetMap y Google Maps.
- El **chofer** sale del registro local de Ajustes > Avisos > Choferes (la
  cuenta de Wialon de esta flota no tiene conductores). Si no hay registro,
  dice `Sin chofer registrado`.
- Hay un **tope por hora** (20 por defecto) para no inundar el buzon. Si se
  alcanza, la alerta sigue en el panel pero no se envia.

No depende de la voz, del pitido ni del modo No molestar: el correo es para la
oficina y sale aunque el equipo local este en silencio.

## Proveedores

### Brevo (recomendado)

Gratis: 300 correos por dia, destinatarios libres y envio por API.

1. Crea una cuenta en <https://www.brevo.com>.
2. En **Settings > Senders & IP**, agrega y **verifica** el correo remitente
   (por ejemplo `alertas@tuempresa.com`). Brevo manda un enlace de confirmacion.
3. En **Settings > SMTP & API > API Keys**, crea una API key (empieza por
   `xkeysib-`).
4. En Rondo: **Ajustes > Avisos > Correo**:
   - Proveedor: `Brevo`.
   - API key: la que acabas de crear.
   - Remitente verificado: el correo del paso 2.
   - Destinatarios: los correos que quieras, separados por comas.
5. Pulsa **Probar correo** y revisa la bandeja (y spam).

### FormSubmit (sin cuenta)

Gratis y sin registro, pero el **primer envio** pide al destinatario confirmar
el correo; hasta que confirme no llegan los siguientes.

1. En Rondo: **Ajustes > Avisos > Correo**:
   - Proveedor: `FormSubmit`.
   - Destinatarios: los correos que quieras.
   - Remitente: opcional; se usa como respuesta. Si se deja vacio se usa el
     primer destinatario.
2. Pulsa **Probar correo** y confirma el mensaje que llega al buzon.

FormSubmit es practico para salir del paso, pero Brevo es mas fiable para uso
diario y permite mas destinatarios.

## Seguridad y privacidad

- La API key se guarda en el `localStorage` de **este navegador** (igual que la
  key de IA) y solo se envia al endpoint del proveedor elegido.
- El contenido del correo incluye datos de la flota (unidad, coordenadas,
  litros). Viaja al proveedor que elijas; no pasa por Rondo.
- No se envia nada si el correo esta apagado o no hay destinatarios validos.

## Problemas frecuentes

| Sintoma | Causa probable |
| --- | --- |
| `falta la API key de Brevo` | la key esta vacia o no se guardo |
| `falta el remitente verificado` | Brevo exige un remitente verificado |
| HTTP 401 | API key incorrecta o revocada |
| HTTP 400 con `sender` | el remitente no esta verificado en Brevo |
| No llega nada | revisa spam; en FormSubmit confirma el primer correo |
| `tope de N correos por hora` | baja el volumen o sube el tope en Ajustes |

El estado del ultimo envio y el ultimo error aparecen bajo el boton de prueba.
