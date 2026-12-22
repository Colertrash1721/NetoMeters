# NetoMeters

Plataforma multiempresa para registrar medidores de electricidad, agua y gas, recibir lecturas HTTP y reportes UDP de gas y consultar consumos, históricos, alarmas y reportes.

## Arranque

~~~bash
docker compose up -d --build --wait
~~~

- Abre [NetoMeters](http://localhost:3000), selecciona **Regístrate** y crea tu empresa con los servicios que utilizará.
- Guarda el código de recuperación. En **Configuración → Usuarios** puedes crear operadores, visualizadores y administradores.
- En **Configuración → Medidores**, registra el primer equipo y guarda su token individual.
- Consulta la API en [Swagger](http://localhost:8000/docs) o descarga [OpenAPI](http://localhost:8000/openapi.json).

Compose genera los secretos y Alembic aplica las migraciones al iniciar. PostgreSQL escucha en la red interna. Al reiniciar o recrear los servicios, Compose reutiliza los volúmenes de datos, credenciales y estado. `docker compose down` conserva los volúmenes. `docker compose down -v` los elimina.

Copia `.env.example` a `.env` si quieres cambiar puertos o restricciones de origen. El primer build descarga las imágenes y dependencias. Los módulos funcionan sin servicios auxiliares. El mapa base obtiene teselas de OpenStreetMap cuando hay medidores geolocalizados y acceso a Internet.

### Administración global y datos iniciales

~~~bash
docker compose exec backend /app/entrypoint.sh python -m infra.admin superadmin admin@tu-dominio.com
docker compose exec backend /app/entrypoint.sh python -m infra.admin demo demo@tu-dominio.com
~~~

Introduce una contraseña cuando se solicite y guarda el código de recuperación. El comando `superadmin` crea una cuenta que puede listar, suspender y reactivar empresas desde su tablero. El comando opcional `demo` carga lecturas y alarmas en una empresa independiente. Las empresas registradas desde la web empiezan con datos vacíos.

## Arquitectura

| Carpeta | Responsabilidad |
| --- | --- |
| `backend/modules/` | Autenticación, empresas, usuarios, medidores, ingestión, alertas, análisis y reportes. |
| `backend/infra/` | SQLAlchemy, migraciones Alembic, conexión PostgreSQL y aprovisionamiento. |
| `backend/test/` | Pruebas de validación y del ciclo de empresas y dispositivos. |
| `frontend/src/app/` | Rutas Next.js y acceso a FastAPI mediante el proxy del mismo origen. |
| `frontend/src/components/` | Formularios, tablero, mapas Leaflet, gráficos Recharts y tablas. |
| `frontend/src/services/` | Cliente HTTP, tipos y presentación. |

FastAPI y Pydantic validan las entradas. En cada petición el servidor obtiene la empresa y el rol de la sesión. El registro crea la empresa y su primer administrador en la misma transacción. El administrador de empresa gestiona su organización, usuarios, medidores y alarmas. Operadores y visualizadores tienen acceso a los módulos de lectura. El superadministrador usa una cuenta sin empresa para operar a nivel global.

Las contraseñas usan Argon2id. Los JWT de acceso duran 15 minutos y se vinculan a sesiones revocables. El navegador usa cookies HttpOnly y SameSite Strict. Los clientes HTTP pueden enviar el JWT como `Authorization: Bearer` y renovar con el campo `refresh_token`. La renovación rota el token. El cierre de sesión, la revocación y el cambio de contraseña invalidan sesiones. La recuperación funciona con códigos de un solo uso. Un administrador puede emitir códigos de 30 minutos para sus usuarios activos.

### Modelo relacional

| Tablas | Datos |
| --- | --- |
| `companies`, `company_services`, `meter_types` | Empresa, contacto, datos fiscales y servicios habilitados. |
| `users`, `roles`, `permissions`, `sessions`, `password_recovery` | Identidades, permisos, sesiones y hashes de recuperación. |
| `meters`, `meter_configurations`, `device_credentials` | Ubicación, instalación, estado, origen, opciones y hash del token. |
| `meter_readings` | Medidor, instante de medición y recepción, métrica, valor, unidad y metadatos. |
| `alerts`, `alert_rules` | Alarmas persistidas y reglas por empresa o medidor. |
| `report_activity`, `audit_logs` | Programación, resultados, exportaciones y operaciones administrativas. |

Las lecturas tienen una restricción única por medidor, métrica e instante, y un índice que permite consultar ventanas históricas. El código visible del medidor es único dentro de su empresa. Los usuarios revocados y medidores retirados conservan sus referencias históricas.

## API

| Ruta | Operaciones |
| --- | --- |
| `/api/auth/{register,login,refresh,logout,recover}` | POST para registro, inicio de sesión, renovación, cierre y recuperación. |
| `/api/auth/me` | GET de usuario, empresa y servicios. |
| `/api/company` | GET y PUT de empresa y servicios. |
| `/api/platform/companies`, `/api/platform/companies/{id}` | GET de empresas y PATCH para suspender o reactivar. |
| `/api/users`, `/api/users/{id}`, `/api/users/{id}/recovery` | GET y POST de usuarios, PUT de datos y rol, DELETE para revocar y POST para emitir un código. |
| `/api/meters`, `/api/meters/{id}`, `/api/meters/{id}/credential` | GET y POST de inventario, GET de detalle, PUT, DELETE y POST para rotar el token. |
| `/api/telemetry`, `/api/readings` | POST de lecturas y GET de históricos. |
| `/api/dashboard`, `/api/analysis` | GET de indicadores y agregados. |
| `/api/alerts`, `/api/alerts/{id}/resolve` | GET de alarmas y POST para resolver. |
| `/api/alert-rules`, `/api/alert-rules/{id}` | GET y POST de reglas y DELETE por ID. |
| `/api/reports/activity`, `/api/reports/activity/{id}` | GET de actividad, POST para registrar la exportación o programación y GET del resultado programado. |
| `/health` | GET de salud de la API y de la conexión con PostgreSQL. |

Los históricos permiten filtrar por `meter_id`, `service`, `measurement_type`, `location`, `start` inclusivo y `end` exclusivo. Los instantes incluyen zona horaria. Usa `limit` y `before_id` para paginar. Análisis acepta `service`, `days`, `end` y `zone`. Las fechas de agregación y de reportes se interpretan en Santo Domingo. El servidor genera reportes programados y muestra su descarga cuando estén listos.

Las reglas de límite se aplican a cada lectura. La detección de anomalías compara el incremento de consumo con el promedio de hasta 20 lecturas previas y requiere al menos cinco. La pérdida de comunicación se evalúa en segundo plano con un plazo inicial de una hora, configurable mediante una regla `offline` en segundos. Los registros de alarmas quedan disponibles para futuras integraciones de notificaciones.

## Conectar medidores por HTTP

1. Habilita el servicio y registra el equipo en **Configuración → Medidores**.
2. Copia el ID UUID y el token. Configura en la pasarela o el medidor la URL del servidor, por ejemplo `http://SERVIDOR:8000/api/telemetry` para una red local. En un despliegue con proxy TLS usa su URL HTTPS.
3. Si quieres limitar orígenes, registra la IP o CIDR en la ficha o configura una lista por servicio en `.env`. Al aplicar ambos filtros se exige coincidencia en los dos. La aplicación comprueba la IP de la conexión directa. Una URL en la ficha documenta el origen de un emisor HTTP.
4. Envía una solicitud por métrica. `consumption` es el incremento del intervalo. Si el dispositivo usa un contador acumulativo, calcula el incremento en la pasarela antes de enviarlo.

| Servicio | Métricas y unidades |
| --- | --- |
| Electricidad | `consumption` kWh, `voltage` V, `current` A, `power` kW, `power_factor` 1, `temperature` °C, `humidity` %. |
| Agua y gas | `consumption` m³, `flow` m³/h, `pressure` bar. |

~~~bash
curl -X POST http://localhost:8000/api/telemetry \
  -H "Authorization: Bearer ${DEVICE_TOKEN}" \
  -H 'Content-Type: application/json' \
  -d "{\"meter_id\":\"${METER_ID}\",\"timestamp\":\"$(date -u +%FT%TZ)\",\"measurement_type\":\"consumption\",\"value\":2.3,\"unit\":\"kWh\",\"metadata\":{\"gateway\":\"pasarela-1\"}}"
~~~

Si el mismo valor, unidad y metadatos llegan con una clave existente, la API devuelve el ID anterior y `duplicate: true`. Un contenido distinto para esa clave devuelve `409`. Una lectura inválida devuelve `422`. El token funciona solamente para el medidor al que se asignó.

| Variable | Uso |
| --- | --- |
| `WEB_PORT`, `API_PORT`, `API_BIND` | Puertos publicados y dirección de escucha de la API. |
| `ELECTRICITY_SOURCE_NETWORKS`, `WATER_SOURCE_NETWORKS`, `GAS_SOURCE_NETWORKS` | Listas opcionales de IP/CIDR separadas por espacios. |
| `JWT_SECRET` | Secreto opcional de 32 caracteres o más. Compose genera y conserva uno si queda vacío. |
| `SECURE_COOKIES` | Define `1` cuando la interfaz se sirve mediante HTTPS. |
| `DATABASE_URL`, `STATE_DIR` | Configuración interna de Python resuelta por Compose. |
| `BACKEND_URL` | Destino del proxy Next.js al compilar. Compose usa `http://backend:8000`. |

## Comunicación con medidores de gas ZYMSG

**El medidor inicia la comunicación.** Al pulsar un botón en NetoMeters, el navegador solicita a la API que guarde una orden. El receptor espera a que ese equipo envíe un reporte completo y válido a **UDP 20131**. Usa la ventana de escucha que se abre después del reporte para responder a la IP y al puerto de origen del paquete. Actualizar la página no despierta al medidor.

### Qué hace cada componente

| Componente | Función |
| --- | --- |
| Ficha del medidor → Comunicación física · Gas | Solicita consultas, compras y cambios de válvula. Consulta el historial cada 5 segundos mientras el componente está montado. |
| FastAPI y PostgreSQL | Validan la sesión, empresa, permisos y ruta. Guardan las órdenes en `gas_queries`. Una respuesta HTTP 202 indica que la solicitud fue aceptada. |
| `gas-udp` · `zymsg.py` | Escucha continuamente, identifica el equipo, guarda su actividad y responde desde el mismo socket UDP. |
| `backend/modules/gas_queries.py` | Gestiona consultas de lectura, orden de envío y asociación de respuestas. |
| `backend/modules/gas_credit.py` | Controla compras, válvulas, autorizaciones y verificación del resultado. |

El **simulador** calcula ejemplos sin transmitir. El **puerto serie AT** requiere un adaptador local conectado al navegador y no usa la cola UDP. Postman puede consultar la API HTTP con una sesión válida. Enviar una solicitud HTTP directamente a UDP 20131 no funciona.

### Detección, registro y actividad

1. Configure en el dispositivo la dirección del servidor y el puerto UDP 20131. Compruebe la publicación del puerto de `gas-udp`, el firewall y las restricciones de origen.
2. El receptor reconoce la cabecera de transporte de 8 bytes, cuyos bytes 4 y 5 pueden variar entre módulos. El reporte completo incluye el código de 14 dígitos, acumulado, compra, estado, alarmas, batería y señal. Dos medidores pueden compartir una IP.
3. Un reporte compatible con cabecera y número ASCII desconocido crea o actualiza una entrada en `gas_discoveries`. Los administradores de la empresa indicada por `FLEET_COMPANY_ID` la ven en **Configuración → Inventario global → Detectados sin registrar**. La pantalla se refresca cada **5 minutos** y permite actualizar manualmente. El receptor guarda el paquete procesado al llegar.
4. Al registrar, seleccione una empresa activa con gas y compruebe el origen. La primera lectura establece la referencia con consumo de intervalo cero. Los siguientes incrementos se calculan restando el acumulado anterior y dividiendo los litros entre 1 000 para obtener m³. El saldo mostrado es compra menos acumulado en litros, sin incluir sobregiro.
5. Los equipos registrados desde la bandeja conservan su vínculo en la base de datos. Para rutas estáticas, `ZYMSG_ROUTES` admite pares `numero=UUID_del_medidor` separados por espacios. `GAS_SOURCE_NETWORKS` y el origen configurado en la ficha pueden restringir los paquetes admitidos.

**Último reporte** indica la última transmisión completa procesada. **Última actividad** incluye también mensajes cortos o respuestas válidas. Un reporte sin cambios actualiza el contacto sin duplicar el consumo. La interfaz presenta las horas en `America/Santo_Domingo` (UTC−4). El sistema conserva los instantes en UTC. Para gas, el umbral mínimo de desconexión es **26 horas** desde el último contacto, con margen para el ciclo habitual de 24 horas. Ese umbral no controla el envío de comandos.

### Cómo se procesa la cola

```text
Administrador → API → PostgreSQL       Solicitud guardada en espera
Medidor → gas-udp                      Reporte completo válido
gas-udp → PostgreSQL                   Actualiza lectura y decide qué enviar
gas-udp → medidor                      Como máximo una orden en esa ventana
Medidor → gas-udp → PostgreSQL         Respuesta o estado posterior
API → interfaz                         Estado e historial actualizados
```

- Las órdenes en espera se conservan al reiniciar los contenedores. Se pueden cancelar antes del intento de envío. El receptor vuelve a comprobar los permisos y las condiciones del equipo antes de transmitir.
- Una operación física autorizada tiene prioridad. Si se transmite, las consultas esperan otro reporte. Si queda disponible la ventana, se selecciona la consulta pendiente más antigua. Una respuesta corta no abre otra ventana de despacho.
- Las consultas nuevas no caducan mientras esperan. No se admite otra consulta del mismo tipo mientras esté pendiente o en curso. Después de enviarla, el receptor espera hasta **20 segundos** y valida el origen, el código de operación y el identificador de trama (`FID`). La asociación de la respuesta en curso se mantiene en memoria. Reiniciar el receptor durante esos segundos puede dejar la consulta sin respuesta.
- Un reporte periódico puede contener los mismos datos que una consulta. La implementación actual exige una respuesta correlacionada para finalizar la consulta explícita.

**Ejemplo.** Hay una orden de cierre y dos consultas en cola, primero «Volumen comprado» y después «Estado y consumo». El primer reporte permite enviar el cierre. Un mensaje corto puede confirmar la posición. El segundo reporte permite consultar la compra y el tercero, el estado y consumo, si no surgen otras órdenes prioritarias. Con un reporte diario pueden transcurrir dos días entre el cierre y el envío de la última consulta.

### API y comandos

Las rutas parten de `/api/meters/{mid}`. Sustituya `{mid}` por el UUID interno del medidor y `{qid}` por el identificador de la orden. La ficha utiliza la sesión del administrador de la empresa propietaria.

| Método y ruta relativa | Uso |
| --- | --- |
| `GET gas-query` | Consultar vínculo, cola, última consulta e historial. |
| `POST gas-query` | Encolar una lectura. Por ejemplo, `{"kind":"period"}` solicita el intervalo configurado. |
| `POST gas-query/{qid}/cancel` | Cancelar una consulta en espera. |
| `GET gas-credit` | Ver habilitación, compra, acumulado, posición y operaciones físicas. |
| `POST gas-credit` | Solicitar una compra positiva en litros con la compra anterior como referencia. |
| `POST gas-valve` | Solicitar apertura o cierre. |
| `POST gas-credit/{qid}/approve` | Autorizar una operación en servicio, incluida una orden de válvula. |
| `POST gas-credit/{qid}/cancel` | Cancelar una compra o un cambio de válvula en espera. |

Las consultas envían el código y el FID. Los códigos hexadecimales son `02` estado y consumo, `0C` volumen comprado, `08` eventos de válvula, `06` intervalo, `07` horario, `0B` firmware, `0E` reloj y `0F` coeficiente de pulso. Consultar eventos con `08` no mueve la válvula. El control físico usa `04`. La compra usa `0C` con una cantidad adicional, a diferencia de la consulta de compra.

### Cómo interpretar una operación física

| Estado | Interpretación |
| --- | --- |
| `waiting` | Solicitud persistida. Espera un reporte válido y, cuando corresponda, autorización. |
| `attempted` | Se registró el intento antes de transmitir. Aún falta comprobar el resultado. |
| `confirmed` | El equipo reportó la posición o el volumen comprado esperado. |
| `review` | El valor observado difiere del objetivo. Se espera otra lectura y se bloquean nuevas operaciones físicas. |
| `changed` | Cambiaron las condiciones y se canceló el envío. |
| `cancelled` | Se canceló la solicitud antes de transmitir. |

La compra se verifica comparando el **total comprado** posterior con la suma de la compra anterior y los litros solicitados. El consumo puede variar durante la espera. Para abrir se exige válvula cerrada, saldo positivo y ausencia de alarmas o indicación de batería insuficiente. Una orden que pide la posición ya reportada se rechaza.

Una posición puede confirmarse mediante un reporte completo, una respuesta a la consulta de estado o un mensaje corto de estado (`09`). Como los mensajes cortos no contienen número de medidor, el receptor exige una única asociación reciente de IP, puerto y cabecera dentro de 15 minutos. Si hay FID no nulo, debe coincidir con la operación. Un mensaje de alarma (`0A`) por sí solo no confirma la posición.

### Autorización y límites de uso

En la ficha de un medidor ZYMSG, un administrador de su empresa puede solicitar una compra en litros o un cambio de válvula en **Comunicación física · Gas**. El simulador no transmite. El registro de un equipo por sí solo no habilita órdenes físicas.

- Configure por separado las listas de equipos aislados (`GAS_BENCH_ORIGINS`) y en servicio (`GAS_SERVICE_ORIGINS`). Cada entrada tiene el formato `numero=IP`, separada por espacios. La presencia en ambas listas bloquea las operaciones. Si se conecta al suministro un equipo de prueba, retire primero su autorización de banco y cancele las solicitudes pendientes. Recree backend y gas-udp tras cambios de configuración.
- Para equipos en servicio, otro administrador de la empresa debe confirmar que un técnico autorizado está presente y aprueba la operación. La autorización dura cinco minutos. Si no llega un reporte durante ese plazo, la solicitud sigue en cola y requiere otra autorización. La declaración de presencia no comprueba la ubicación del técnico.
- La IP y el número de equipo no autentican criptográficamente al emisor UDP. Para servicio real use una red privada autenticada, controles de acceso y el procedimiento de puesta en servicio del operador. No habilite en servicio equipos expuestos directamente a UDP público. La aplicación no valida la instalación ni sustituye los mecanismos de seguridad del equipo.
- El receptor espera un reporte completo desde la IP autorizada. Despacha como máximo una operación física por reporte y persiste el intento antes de transmitir. Una recarga puede provocar la apertura automática. El siguiente reporte compara el volumen comprado o la posición de la válvula con el objetivo. La coincidencia acredita el estado observado, no la causa del cambio. Si el resultado es incierto no se repite la orden. Revise en sitio y espere un nuevo reporte.
- El control diferido no sirve para emergencias. Una consulta de solo lectura puede permanecer en espera mientras haya una operación física lista para envío.

### Diagnóstico sin enviar órdenes

Desde el directorio del proyecto en el servidor, revise los contenedores y las últimas recepciones.

```bash
docker compose ps
docker compose logs --since 48h --tail 100 gas-udp
```

| Registro | Qué comprobar |
| --- | --- |
| `discovered` | Revisar la bandeja de equipos pendientes. |
| `baseline`, `recorded`, `unchanged` | El receptor aceptó un reporte completo. Revisar qué orden tenía prioridad. |
| `Physical operation attempted once` | Buscar el estado posterior antes de considerar otra operación. |
| `status`, `alarm`, `query answered` | Llegó un estado corto, una alarma o una respuesta de consulta, respectivamente. |
| `denied`, `disabled` | Verificar IP autorizada, empresa, servicio y estado del medidor. |
| `invalid`, `unsupported`, `unidentified` | Revisar formato, cabecera y asociación reciente del emisor. |

## Pruebas

~~~bash
cd backend
python -m venv .venv
.venv/bin/pip install -r requirements.txt
.venv/bin/python -m unittest discover -s test -v
~~~

Para ejecutar las pruebas de integración contra una instancia PostgreSQL de pruebas iniciada con Compose, ejecuta `NETOMETERS_TEST_URL=http://localhost:8000 .venv/bin/python -m unittest discover -s test -v` desde `backend/`. La suite crea empresas aisladas y conserva sus datos para inspección. Las comprobaciones de frontend son `npm run lint`, `npx tsc --noEmit` y `npm run build` desde `frontend/`.

Pruebas de integración sin dispositivos físicos desde la raíz del proyecto

```sh
PYTHONPATH=backend backend/.venv/bin/python tests/gas_activity.py
```

## Cómo se sincronizaron los commits de la PC y el servidor

Durante el despliegue se copiaron archivos al servidor antes de guardar los commits en la PC. Por eso el servidor mostraba archivos modificados y nuevos aunque el contenido coincidía. Ambas copias partían de `c9f2825`. La PC tenía tres commits adicionales.

| Commit | Cambios |
| --- | --- |
| `4eba443` | Inventario global, detección, actividad diaria y cola de consultas. |
| `209ee7e` | Compras y válvulas por UDP con autorización y verificación. |
| `0165c52` | Confirmación por estado y presentación de hora dominicana. |

### Procedimiento utilizado en ese despliegue

1. Comparamos por SSH los hashes SHA-256 de los 18 archivos afectados. Todos coincidían. El índice del servidor ya contenía esos archivos preparados para commit.
2. En la PC, `git pack-objects --revs --stdout` empaquetó los objetos necesarios para llegar a `0165c52`, excluyendo los ya alcanzables desde `c9f2825`. SSH transportó el paquete a `git unpack-objects` dentro del repositorio del servidor. Así se conservaron los identificadores originales sin crear commits duplicados.
3. En el servidor comprobamos que la rama activa era `main` y que la base era antecesora del destino con `git merge-base --is-ancestor`. Con `git diff --quiet` verificamos que los archivos rastreados coincidían con el índice. Con `git diff --cached --quiet 0165c52` comprobamos que ese índice ya representaba exactamente el árbol de destino.
4. Solo entonces usamos `git update-ref` para avanzar `refs/heads/main` al nuevo commit, exigiendo que el valor anterior siguiera siendo el esperado. Esto actualizó el historial conservando los archivos de trabajo y el índice.
5. Verificamos `git status -sb` y `git log -3 --oneline`. Ambas copias quedaron limpias y tres commits por delante de su referencia local `origin/main`. La transferencia directa no publicó nada en GitHub ni reinició Docker.

Este procedimiento fue excepcional. Si el contenido difiere, hay que revisar y preservar los cambios propios del servidor antes de sincronizar. Evite mover referencias manualmente como parte del despliegue habitual.

### Flujo habitual para las siguientes versiones

En la PC, revise los commits que va a publicar y suba la rama.

```bash
git status -sb
git log --oneline origin/main..main
git push origin main
```

En el servidor, compruebe que está en `main` y que el árbol está limpio antes de continuar. Si Git rechaza el avance directo, revise la divergencia antes de desplegar.

```bash
git status -sb
git fetch origin
git merge --ff-only origin/main
git status -sb
git log -1 --oneline
```

Un cambio exclusivo del README no requiere reconstruir servicios. Para cambios de aplicación, siga el procedimiento de arranque con Compose y compruebe el estado de los contenedores.

## Créditos

Steven Cruz · ESC-Group
