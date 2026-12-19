# Pendientes — solo preview

- [x] Seguridad H1, escritura directa de roles (19/12/2026, aprobado por el dueño): migración `0019_user_roles_privilege_ceiling` aplicada en la base compartida (mismo techo que update-user/create-user). 26 comprobaciones en base local desechable; roles reales intactos. Reversión en `.lovable/drafts/user_roles_ceiling_rollback.sql`. En preview, sin publicar: «activar/desactivar» en Usuarios y «quitar de la clínica» en Configuración avisan cuando la base rechaza el cambio. Falta QA con sesiones reales en Clínica Demo.

- [x] Seguridad H1 (19/12/2026, aprobado por el dueño): techo de privilegios en `update-user` y `create-user` (regla única en `_shared/userManagementScope.ts`), desplegadas. 31 pruebas de la regla y 60 comprobaciones de punta a punta contra un servidor falso (`.lovable/drafts/user_scope_handler_test/run.ts`); en producción solo verificado el rechazo sin sesión. Falta QA con sesiones reales en Clínica Demo.

- [x] Seguridad H3 (19/12/2026, aprobado por el dueño): migración `0018_appointments_rpc_authorization` aplicada en la base compartida. Las cuatro funciones de turnos exigen sesión, clínica y rol (`can_manage_appointment`) y ya no son ejecutables sin sesión. 50 comprobaciones en base local desechable; en la base real, verificado el rechazo sin sesión y conteos intactos. Falta QA con sesiones reales en Clínica Demo. Reversión en `.lovable/drafts/appointments_authz_rollback.sql`.

- [x] Correo: cambiar únicamente los dos «podés enviar» por «puedes enviar» en los diálogos de información y próximos turnos. Solo preview, sin publicar.
- [x] Video demo puntual: entregado MP4 20 segundos, 1920×1080, sin audio, con datos ficticios y pantallas reconstruidas desde fuente. Salvedades: día dentro de grilla semanal y combinación de interacción de profesional con cambio de estado administrativo; no es captura de un flujo real con un único rol. No generar videos adicionales. El contador del chat principal no desglosa el render delegado.

- [x] Horarios con vigencia, Paso 2/4: sección «Cambios programados» en /availability (programar, editar, borrar con confirmación; validaciones de fechas, superposición y huecos; solo admin/dueño) y sincronización de la versión base al guardar la plantilla actual. Pruebas automáticas y revisión en navegador con datos simulados (escritorio y 360). Falta QA con sesión real en Clínica Demo. Solo preview, sin publicar.
- [x] Horarios con vigencia, Paso 3/4 (app): resolutor único por fecha conectado en reprogramación, validación al editar turno, reportes Operativo y Productividad, plantilla de /availability y diálogo Editar profesional; turnos afectados (conteo, listado y aviso al guardar). Pruebas y navegador con datos simulados. Solo preview, sin publicar.
- [x] Copiar Horario (/copy-schedule): copia el horario base de un profesional a uno o varios destinos (versión base + `practitioner_availability`), con confirmación, bloqueo si el origen no tiene horario y reporte por destino; no lee ni modifica cambios programados. Solo admin/dueño. Pruebas y navegador con datos simulados. Falta QA con sesión real en Clínica Demo. Solo preview, sin publicar.
- [x] Horarios con vigencia, Paso 4/4: QA general. Correcciones: la validación de horario al editar un turno no se ejecutaba (ahora sí, con el resolutor); un horario ya iniciado sin fecha de fin impedía programar el siguiente (botón «Fecha de fin»); editar un cambio no puede alcanzar la versión base; la grilla de reprogramación marca «Fuera de horario» los días que el horario vigente no trabaja. Solo preview, sin publicar.
- [x] Horarios con vigencia (servidor): migración `0009_availability_resolver_by_date` aplicada el 19/12/2026 con aprobación del dueño, junto con la publicación. Las validaciones de turno leen el horario vigente por fecha; `practitioner_availability` queda como legado de solo escritura.

- [x] Login: Paso 1 (app en preview). El paso de perfil reintenta una vez y nunca cierra la sesión; pantalla «No pudimos preparar tu cuenta» con Reintentar/Cerrar sesión; email normalizado en el login. Pruebas automáticas y reproducción descartable en base local OK. Sin publicar.
- [x] Login: Paso 2 (18/12/2026, aprobado por el dueño) — migración aplicada (`drizzle/migrations/0008_ensure_public_user_by_account.sql`: perfil por cuenta, emails en minúsculas, vinculación sin distinguir mayúsculas) y funciones ensure-public-user, create-user y update-user desplegadas. Perfiles y roles idénticos antes y después (17 perfiles, 35 roles). Reversión escrita en `.lovable/drafts/ensure_public_user_rollback.sql`.
- [x] Login: comprobación con email en mayúsculas hecha por el dueño por SQL (un solo perfil, minúsculas, nombre sin pisar; limpieza a 17 perfiles / 35 roles). No se creó ninguna cuenta de prueba.
- [x] Pie público: TikTok se menciona una sola vez («AgendixPro en TikTok»), enlace sin cambios, ES y EN. Solo preview, sin publicar.
- [ ] Login: Paso 3 — publicar la app. Bloqueado: OK del dueño.

- [x] Sitemap en producción: /kinesiologia sumado a la fuente de verdad `scripts/generate-sitemap.ts` (el generador la borraba del XML en cada build). Publicado y verificado en vivo: 8 URLs con /kinesiologia y home 200.

- [x] Reportes: 5ª pestaña «Pacientes por profesional» (pacientes distintos por profesional y tratamiento, subtotal por profesional, total del período; tandas de 1000). Conteo contrastado con SQL en Clínica Demo (50/234/4/7); pruebas pasan. No se pudo abrir con sesión de la Clínica Demo en la prueba automática. Solo preview, sin publicar.
- [x] Reportes Operativo, Productividad, Tratamientos y Cumplimiento: traer turnos/evoluciones con fetchAllRows (tandas de 1000) sin cambiar cálculos. QA solo con datos simulados y Clínica Demo (nunca CTAK). Solo preview, sin publicar.

- [x] Redes sociales en el pie público (Instagram, Facebook, TikTok, YouTube): URLs exactas, icono o nombre, pestaña nueva y etiqueta accesible; verificado en home, /kinesiologia y /pricing, escritorio y móvil 360, ES y EN. Solo preview, sin publicar.

- [x] Páginas públicas: home general (ES/EN, pregunta frecuente generalizada), nueva /kinesiologia solo con texto (sin video), título SEO de /pricing general y WhatsApp real en su botón, sitemap, llms.txt y pie de página. Pruebas y revisión escritorio/móvil ES/EN OK; solo preview, sin publicar.

- [x] Corregir banner profesional atascado: ocultar sin profesional, montar solo para health_pro e invalidar consultas obsoletas. Nueve pruebas pasan; preview con sesión propia verificado al cambiar semana y recargar, desktop/móvil sin errores. No se probó una sesión health_pro real ni se modificaron datos; sin publicar.

- [x] Imagen social de marca 1200×630 (42 KB): subida y HTTPS público HTTP 200; metadatos estáticos y compartidos verificados sin duplicados en home, precios y contacto; sin publicar.

- [x] Aplicar los pies aprobados de recordatorio e información y desplegar únicamente las funciones de email compartidas; render verificado sin enviar emails.
- [x] Informar todos los cambios actuales no publicados, sin publicarlos: permisos/textos de recepción, fechas del sitemap y documentación interna.
- [x] Auto-hospedar fuente Inter (400/500/600/700), quitar Google Fonts y verificar cero requests.
- [x] Recordatorios: selector de canal + acciones.
- [x] Testimonios de CTAK (Telma) en la home, ES/EN. Solo preview, sin publicar.
- [x] No-show con cargo (is_charged): agenda, detalle, reporte y sugerencia. Solo preview.
- [x] Fase 2 Configuración: limpieza de controles falsos (preview).
- [x] Corregir /unsubscribe: página informativa para enlaces antiguos, sin llamar a funciones eliminadas ni simular una baja; verificada en desktop/móvil.
- [x] Textos del recordatorio WhatsApp/email: copy exacto aprobado con «avísanos», enlace al teléfono existente de la clínica; variantes verificadas sin enviar emails.
- [x] Publicación previa verificada: producción devuelve HTTP 200 y sirve index-Be_E1rzD.js; recepción y fechas nuevas del sitemap siguen sin publicar.
- [x] Auditoría de Configuración (fase 1, solo informe, sin cambios).
- [x] Roles de plataforma (trigger+backfill), invisibilidad super_admin, mención legal soporte, voseo responde

- [x] Mensaje WhatsApp «próximos turnos»: cada línea en formato «Mié 21/10/2026 • 15:00 • Lic. Tomás Ibarra • ATM» (día abreviado, fecha con año, tratamiento incluido); pie del diálogo «Enviar próximos turnos» en tuteo. Solo preview, sin publicar.

## Lista de espera v1 (4 pasos, QA tras cada uno, sin publicar hasta OK explícito)
- [x] Paso 1: modelo de datos (`waitlist_entries`, `waitlist_offers`, RLS por clínica y rol). Migraciones 0010 y 0011; reversión en `.lovable/drafts/waitlist_rollback.sql`.
- [x] Paso 2: panel «Lista de espera» en la agenda (botón en la cabecera; al lado de la grilla en pantallas anchas, arriba en las angostas). Lista por profesional en orden de cola, anotar, editar preferencia/notas y retirar (status 'removed'). Sin botón de ofrecer ni correos. Probado con pruebas automáticas y en navegador con datos simulados; no se abrió con sesión real. Solo preview, sin publicar.
- [x] Paso 3: oferta manual. Botón «Ofrecer» con diálogo y validaciones (email, autorización, horario vigente, excepciones, capacidad con turnos y ofertas pendientes), correo de oferta (plantilla `waitlist-offer`, función `send-waitlist-offer` desplegada), «Confirmar» / «Rechazó» / «Cancelar oferta» y caducidad a las 2 horas con contador de silencios. Migración `0012_waitlist_offer_flow` aplicada (estado `cancelled` y 4 funciones `waitlist_*`); reversión en `.lovable/drafts/waitlist_offers_rollback.sql`; prueba local de la base en `.lovable/drafts/waitlist_offers_test/`. No se envió ningún correo real ni se probó con sesión real. App sin publicar.
- [ ] Decisión del dueño: a qué casilla debe llegar la respuesta del paciente. Hoy va al email de quien hizo la oferta porque la clínica no tiene un email propio cargado.
- [x] Paso 4: indicador «En espera» en la cabecera de la agenda (un botón por profesional con la cantidad; abre su lista; una sola consulta de conteos por clínica), pestaña «Lista de espera» en Reportes (huecos recuperados, tiempo medio de respuesta, caducadas, rechazadas, detalle por profesional; mismo filtro de período y profesional) e historial de ofertas anteriores en cada fila del panel. QA general con datos simulados en navegador (16 comprobaciones) y pruebas automáticas. No se probó con sesión real. Solo preview, sin publicar.
- [ ] Decisión del dueño: regla de privacidad que oculta al profesional los nombres de pacientes que nunca atendió (aparecen como «Paciente» y no puede ofrecerles).
- [x] Casilla de respuesta de la clínica: columna `clinics.contact_email` (migración 0014, ya en la base compartida), `send-waitlist-offer` responde a ese email y cae al de quien ofreció si falta (función ya desplegada), campo «Email de la clínica» y aviso en la configuración (solo preview). Probado con pruebas automáticas y en navegador con una clínica simulada; no se envió ningún correo real.
- [x] Privacidad del profesional en su lista de espera: función `waitlist_entry_patients` (migración 0015, ya en la base compartida) y lectura en `waitlistStorage.ts` (solo preview). Probado en PostgreSQL local con las políticas reales de pacientes (17 comprobaciones) y con pruebas automáticas; no se probó con la sesión de un profesional real.
- [ ] Publicar la lista de espera (pasos 2 a 4), la ronda de voseo y el campo «Email de la clínica». Bloqueado: OK explícito del dueño.

- [x] Voseo → tuteo neutro (19/12/2026, solo texto): 15 archivos de la app y de los correos; funciones send-appointment-email y preview-transactional-email desplegadas. Barrido final sin voseo en src/, supabase/functions/, public/llms.txt e index.html. App sin publicar.
- [ ] Voseo en mensajes de la base (`validate_and_update_appointment`: «Elegí otro.» y «Elegí otro horario.»). Bloqueado: requiere una migración sobre la validación de turnos en producción; espera aprobación del dueño.

- [x] Recordatorios automáticos por email, Paso 1/4 (19/12/2026): modelo de datos aplicado (`0016_auto_email_reminders_data_model`): interruptor nuevo por clínica (apagado), horario de silencio, fecha de autorización, marca de rebotes y `auto_reminder_log` con reserva única por turno y tipo. Sin interfaz, sin revisor, ningún correo sale. Reversión en `.lovable/drafts/auto_reminders_step1_rollback.sql`.
- [x] Recordatorios automáticos, Paso 2/4 (19/12/2026): revisor `auto-email-reminders` desplegado y programado cada 30 minutos (minutos 03 y 33; credencial administrada), migración `0017_auto_email_reminders_reviewer_support` aplicada (resultado «failed», reserva que exige interruptor encendido y turno no cancelado, marca de rebote), `handle-email-events` marca el email inválido al primer rebote permanente. QA real en la Clínica Demo con limpieza completa; interruptor apagado en todas las clínicas. Reversión en `.lovable/drafts/auto_reminders_step2_rollback.sql`. App sin publicar.
- [ ] Recordatorios automáticos, Paso 3/4 (interfaz de configuración: interruptor, horario de silencio). Bloqueado: OK del dueño.
- [x] Auditoría H2 (19/12/2026): feriados. Migración `0020_holiday_calendar_write_scope` aplicada: globales solo super_admin, de clínica solo admin/dueño, lectura solo con sesión, anónimos sin permisos de tabla. Editar y borrar feriado avisan si la base rechaza (`src/utils/holidayStorage.ts`), en preview sin publicar. Reversión en `.lovable/drafts/holiday_calendar_rollback.sql`.
