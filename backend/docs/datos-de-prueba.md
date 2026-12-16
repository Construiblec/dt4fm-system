# Datos de prueba ocultos

Los registros marcados como de prueba no se muestran a los usuarios reales. No se borran: los usuarios de prueba siguen viéndolos.

## Marca en OpenMAINT (paso manual)

1. Crear un atributo booleano `IsTest` en las clases `Site`, `Employee` y `Team`.
2. Marcar `IsTest=true` en los registros de prueba (por ejemplo, el edificio «P - Prueba», id 1456213).
3. Dar permiso de lectura de `IsTest` al rol de la cuenta de servicio y comprobar que en el log no aparece el aviso «No se pudo leer IsTest».

Sin el atributo (o sin permiso) no se oculta nada por marca: el backend avisa en el log y sigue funcionando.

## Reglas

- Un usuario es de prueba si su `Employee` tiene `IsTest=true`.
- Se oculta lo que cuelga de un edificio de prueba (correctivos, preventivos y, por su unidad, limpiezas y supervisiones), los empleados de prueba y los de equipos de prueba.
- El edificio de `OPENMAINT_IOT_FALLBACK_SITE_ID` se trata siempre como de prueba, esté o no marcado y aunque falle la lectura de `IsTest`; así sus correctivos de alarmas IoT quedan ocultos.
- Al asignar, cada área lista solo sus equipos (`Limp`/`Mant` + `Multi`); lo de prueba sale en ambas sin importar el equipo, solo para usuarios de prueba.
- `/integrations/v1` no tiene usuario: siempre oculta los datos de prueba.
- Los detalles por id de vistas de supervisión, coordinación e integraciones responden 404 a usuarios reales cuando el registro es de prueba.
- Los endpoints «mis …» (incidentes, limpiezas y preventivos propios) y las rutas de trabajo del técnico o reportante no cambian.

## Implementación

`TestDataVisibilityService` (`src/integrations/openmaint/`) consulta con la sesión de servicio los ids con `IsTest=true`, los cachea 5 minutos y expone filtros de CMDBuild y helpers en memoria.

- Filtro por edificio o unidad: por cada id oculto, `isnull OR notequal`, para no perder registros sin valor.
- Limpiezas y supervisiones solo referencian `Unit`, así que se excluyen las unidades de edificios de prueba. Con más de 30 unidades no caben en el filtro: se quitan de cada página en memoria y `meta.total` puede incluirlas.
- Si una lectura falla se conserva lo último leído (vacío si nunca hubo datos) y se reintenta a los 30 segundos.
