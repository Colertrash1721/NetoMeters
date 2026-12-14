# Datos que debe manejar NetoMeter

> Propuesta histórica. Consulta el [modelo implementado](../../../readme.md#modelo-relacional) para conocer las tablas y capacidades disponibles.

Este documento propone el modelo relacional de NetoMeter para **Tablero, Medidores, Análisis, Reportes, Alarmas y Configuración**. La interfaz actual usa datos de demostración. Configuración guarda las preferencias de prueba en el navegador y Reportes guarda allí la actividad y las fechas previstas. El esquema siguiente describe la integración futura con PostgreSQL.

## Convenciones del modelo

- Usar `uuid` como identificador de las entidades que se administran desde el sistema. Para tablas de alto volumen, la clave puede incluir el identificador del medidor, la métrica y la fecha de lectura.
- Usar `timestamptz` para instantes y conservar las zonas horarias IANA por separado para presentación, horarios y límites de reportes. El valor inicial es `America/Santo_Domingo`.
- Guardar consumos, porcentajes, tarifas, importes y factores con `numeric`. Registrar la unidad y, cuando corresponda, el código de moneda ISO 4217. `kWh`, `m³` y `DOP` son ejemplos de la aplicación.
- Incluir `created_at` y `updated_at` en registros editables. Incluir `created_by` y `updated_by` donde sea necesario atribuir cambios.
- Usar `organization_id` para delimitar datos y permisos, incluso si la instalación empieza con una sola organización. Las relaciones entre entidades de la misma organización deben impedir referencias cruzadas.

## Organización, zonas y medidores

| Tabla | Datos que debe almacenar |
| --- | --- |
| `organizations` | ID, código, nombre, estado, moneda base y fechas de creación y actualización. |
| `zones` | ID, organización, código, nombre, descripción, zona superior opcional, dirección, latitud, longitud y estado. Código único por organización. |
| `service_types` | Código de servicio (`electricity`, `gas`, `water`), nombre y unidad de consumo predeterminada. |
| `meters` | ID, organización, código visible como `NT-001`, nombre, zona, servicio, fabricante, modelo, serie, fecha de instalación, coordenadas opcionales, estado de operación, monitoreo habilitado, intervalo de actualización opcional en segundos y fecha del último contacto. Código único por organización. Si se cambia un medidor de zona, conservar el historial de asignación para los reportes. |
| `meter_zone_assignments` | Medidor, zona, inicio y fin de vigencia. Evitar asignaciones activas superpuestas para el mismo medidor. |
| `meter_status_history` | Medidor, estado anterior, estado nuevo, fecha del cambio, motivo y origen. |
| `measurement_types` | Código, significado, unidad y clase de medición (incremental, acumulativa o instantánea). Incluir energía, volumen, caudal, voltaje, corriente, potencia, factor de potencia, temperatura y humedad según los servicios instalados. |
| `meter_readings` | Organización, medidor, métrica, hora de medición, hora de recepción, valor, unidad, calidad de lectura, fuente e identificador externo para deduplicación. Para una lectura de consumo por intervalo, registrar inicio y fin si se conocen. |

Ejemplos de estados operativos son activo, desconectado, en mantenimiento y retirado. El estado operativo del medidor puede coexistir con alarmas abiertas. El consumo se calcula sumando incrementos o restando lecturas acumulativas con reglas de reinicio y corrección explícitas.

## Configuración

| Ajuste en la pantalla | Datos del modelo |
| --- | --- |
| Información del sistema | `system_releases` puede registrar entorno, versión, identificador de despliegue, fecha de despliegue y revisión de esquema. Consultar versión de PostgreSQL, nombre público del servidor y salud a través de un endpoint de diagnóstico autorizado. |
| Idioma, zona horaria, tema y mantenimiento | `organization_settings` con organización única, configuración regional, zona IANA, tema predeterminado, mantenimiento habilitado y, si aplica, mensaje, inicio y fin. `user_preferences` puede guardar preferencias individuales de idioma, zona y tema. |
| Intervalo, umbral y retención | `organization_settings` con intervalo de actualización en segundos, umbral de consumo anormal como porcentaje y retención histórica en días. El ajuste por medidor se guarda en `meters` y hereda el general cuando su valor es nulo. |
| Notificaciones | `notification_settings` con organización, correo habilitado, avisos en la app habilitados y umbral crítico como porcentaje. `notification_recipients` lleva ID, organización, correo normalizado, estado, fecha de verificación y alcance opcional por zona, servicio o severidad. Evitar destinatarios duplicados para el mismo alcance. |
| Usuarios | `users` para identidad y `organization_memberships` para rol y acceso en cada organización. La desactivación de una membresía conserva sus registros históricos. |
| Integraciones | `integrations` con organización, tipo, nombre, habilitada, URL HTTPS cuando aplique, eventos suscritos, estado, último intento y referencia a la credencial. `integration_deliveries` para intentos, códigos de respuesta y reintentos. |
| Seguridad | `organization_security_policies` con organización, MFA obligatorio, minutos de inactividad, duración máxima de sesión y fecha de vigencia. La aplicación de estas políticas corresponde al servicio de autenticación. |
| Guardar cambios | `audit_events` con actor, entidad, acción, instante y cambios relevantes. Guardar ajustes y auditoría en una transacción. Usar una versión del registro o fecha de actualización para detectar ediciones simultáneas. |

Aplicar validación del lado servidor para porcentajes dentro del rango configurado, intervalos y retención positivos, zonas horarias válidas y correos normalizados. Mantener al menos una membresía administrativa activa. La retención requiere un proceso backend con reglas de archivo o eliminación por clase de dato.

## Usuarios, acceso y auditoría

| Tabla | Datos que debe almacenar |
| --- | --- |
| `users` | ID, nombre, correo normalizado, fecha de verificación, estado, proveedor de identidad, identificador externo, último acceso y fechas de creación y actualización. Si se autentica localmente, almacenar hash de contraseña. |
| `organization_memberships` | Organización, usuario, rol, estado, fechas de alta y desactivación. Una membresía única por usuario y organización. |
| `roles`, `permissions`, `role_permissions` | Roles iniciales administrador, operador y consulta. Permisos por capacidad para ver o gestionar medidores, resolver alarmas, exportar reportes y administrar configuración, usuarios y credenciales. |
| `membership_zones` | Membresía y zona para limitar el acceso cuando se habilite ese alcance. |
| `sessions` | Usuario, contexto de organización, emisión, último uso, expiración, revocación y referencia o hash del token de sesión si el proveedor de identidad no mantiene las sesiones. |
| `mfa_credentials` | Usuario, tipo de factor, nombre, alta y revocación. Guardar la clave pública o una referencia al secreto según el tipo de factor. Los códigos de recuperación se guardan con hash. |
| `api_credentials` | Organización, integración, etiqueta, prefijo visible, permisos, fechas de alta, expiración, último uso y revocación. Guardar hash de los tokens verificables y referencia a un gestor de secretos cuando el servidor deba recuperar el valor. |
| `audit_events` | Organización, actor, acción, entidad e ID, fecha, resultado, identificador de solicitud y campos modificados. Excluir contraseñas, tokens y otros secretos del detalle de auditoría. |

## Alarmas y entregas de notificaciones

| Tabla | Datos que debe almacenar |
| --- | --- |
| `alarm_rules` | Organización, nombre, métrica, operador de comparación, umbral, unidad, ventana de evaluación, severidad, alcance por medidor, zona o servicio, habilitada y vigencia. Documentar la línea base de las reglas que detectan desviaciones porcentuales. |
| `alarms` | Organización, código visible, regla, medidor, zona y servicio al detectar el evento, severidad, título, descripción, lectura asociada, umbral observado, estado, hora del evento y fechas de reconocimiento y resolución. También usuario y motivo de resolución cuando corresponda. |
| `alarm_status_events` | Alarma, estado anterior y nuevo, actor, fecha y comentario. Permite reconstruir abiertas, reconocidas y resueltas por período. |
| `notifications` | Organización, alarma o evento de origen, destinatario, canal, estado, programada para, enviada, entregada, leída y mensaje o referencia a la plantilla. |
| `notification_attempts` | Notificación, número de intento, proveedor, identificador externo, fecha, resultado y error depurado. |
| `integration_deliveries` | Integración, evento, referencia al contenido, clave de idempotencia, número de intento, estado, estado HTTP, próximo reintento y fechas de creación y finalización. |

Las alarmas activas, alertas informativas y resueltas se consultan por estado, severidad, zona y período. Las pruebas del frontend utilizan un corte fijo y la operación real debe basarse en los instantes de cada evento.

## Análisis, costos y reportes

| Tabla | Datos que debe almacenar |
| --- | --- |
| `tariffs` | Organización, servicio, zona o contrato aplicable, vigencia, moneda, unidad facturable, costo unitario y cargos fijos o tramos cuando existan. Definir una prioridad si coinciden tarifas de distinto alcance. |
| `consumption_targets` | Organización, servicio, zona o medidor, período de aplicación, meta, unidad, línea base y método de comparación. |
| `emission_factors` | Servicio, región, fuente, vigencia, valor y unidades de entrada y de CO₂e equivalente. |
| `report_definitions` | Código, tipo, nombre, descripción, versión y formatos disponibles. Los tipos iniciales son resumen general, consumo por zona e histórico. |
| `report_schedules` | Organización, definición, autor, zona, servicio, filtros de fechas absolutos o relativos, formato, fecha programada o regla de recurrencia, zona horaria, estado, próxima ejecución y destinatarios opcionales. |
| `report_runs` | Organización, definición, programación opcional, usuario, filtros efectivos, período, estado, inicio y final, tamaño, clave del objeto generado, vencimiento y error depurado. Incluir una clave de idempotencia para ejecuciones automáticas. |
| `report_events` | Ejecución, usuario, acción (solicitud, generación, descarga, error), fecha y resultado. Sirve para la actividad reciente y la última descarga. |
| `consumption_rollups` | Agregados opcionales por organización, medidor, servicio, métrica y ventana, con consumo total, recuento de lecturas, extremos y última fecha de cálculo. Mantener trazabilidad con las lecturas originales y recalcular ventanas afectadas por correcciones. |

El Tablero y Análisis consultan lecturas, agregados y alarmas para producir históricos, picos, distribuciones y rankings. El costo usa la tarifa vigente para cada lectura o intervalo. El ahorro y el CO₂e evitado requieren una base de comparación, cobertura de lecturas y parámetros vigentes. Un período sin lecturas debe distinguirse de un período con consumo igual a cero.

## Consultas e integridad

- Indexar lecturas por `(meter_id, measurement_type_id, measured_at)`. Para equipos con reintentos de ingestión, usar una restricción única para el identificador externo y su fuente. Evaluar particiones por fecha cuando crezca el volumen.
- Indexar medidores por organización, zona y servicio. Las alarmas requieren índices por organización, estado y fecha y por medidor y fecha. Buscar notificaciones y ejecuciones pendientes por estado y próxima fecha de intento.
- Referenciar la organización en todas las operaciones y comprobar los permisos antes de entregar exportaciones o consultar detalles. Restringir las descargas a vínculos autorizados con expiración.
- Guardar lecturas, eventos de alarma y auditoría con sus fechas de origen. Registrar los cambios de zona, reglas, tarifas y factores mediante vigencias para que los reportes históricos sigan siendo reproducibles.
