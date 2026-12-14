# Frontend de NetoMeters

La interfaz usa Next.js, React, Tailwind, Recharts y Leaflet. El navegador accede a FastAPI por el proxy `/api` en el mismo origen. El backend protege las operaciones con sesiones y permisos por empresa.

Consulta el [README del proyecto](../readme.md) para levantar el frontend, la API y PostgreSQL con Docker Compose. Para desarrollar fuera de Docker, inicia el backend en el puerto 8000 y ejecuta `npm ci` y `npm run dev` desde este directorio. Define `BACKEND_URL` al iniciar Next.js si el backend usa otra dirección.

El tablero incluye medidores, análisis, reportes, alarmas y configuración. Los administradores de empresa gestionan servicios, usuarios, medidores y reglas de alarma en Configuración.

`docs/database/README.md` conserva la propuesta de diseño anterior a la implementación. El esquema operativo se encuentra en `backend/infra/` y se resume en el README del proyecto.
