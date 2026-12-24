# 📌 MEMORIA COMPLETA DEL PROYECTO Y CHAT — MONITOR USDT

**ID de Conversación Original:** `2e600698-e7a6-4cab-8a54-69d79a70e9c8`  
**Dominio en Producción:** `https://monitorusdt.com`  
**Repositorio GitHub:** `https://github.com/franyeralb-ai/monitorusdt.git`  
**Carpeta Local de Trabajo:** `c:\Users\Franyer Alb\Desktop\Contaduria Clientes P2P`  
**Carpeta Clon de GitHub Desktop:** `C:\Users\Franyer Alb\Documents\GitHub\monitorusdt`

---

## 1. Arquitectura y Reglas del Sistema (`MONITOR USDT`)

1. **Roles de Acceso y Registro Autónomo de Comerciantes:**
   - **👑 Admin Supremo (`ADMIN`):** Clave maestra `09009001009` (configurable por `ADMIN_PASSWORD`). Puede ver y gestionar a todos los **Comerciantes** (incluyendo Nombre y Apellido, Nombre de Comerciante, Correo y Clave), crear **Clientes**, configurar sus propias APIs de Binance, ver su saldo de Billetera de Fondos (`💰 Fondos: XX,XXX.XX USDT`) e iniciar/finalizar ciclos en **Compra Banesco** y **Compra BDV**.
   - **🛡️ Comerciante (`MERCHANT`):** Espacio de trabajo 100% aislado e independiente (`getWorkspace` en `server.js`).
     - Puede **registrarse por sí mismo desde la pantalla de inicio** (`POST /api/auth/register-merchant`) ingresando: **Nombre y Apellido**, **Nombre de Comerciante**, **Correo electrónico** y **Contraseña**, sin necesidad de que el Admin lo cree manualmente.
     - Configura sus propias APIs de Binance, ve su propio saldo de Fondos, crea sus propios clientes y gestiona sus propios ciclos de Banesco y BDV.
   - **👤 Cliente (`CLIENT`):** Entra con su clave asignada por su Comerciante o Admin. Ve únicamente sus compras en curso (`⏱️ MIS COMPRAS EN CURSO`) y su historial de ciclos completados.

2. **Portada de Inicio Dual (Comerciantes y Clientes):**
   - Presentación integral en [public/index.html](file:///c:/Users/Franyer%20Alb/Desktop/Contaduria%20Clientes%20P2P/public/index.html) dirigida tanto a **Comerciantes P2P** como a **Clientes**, con acceso directo con clave y botón `🛡️ Registrarme como Comerciante`.

3. **Fórmula Contable Vigente (El Cliente Cubre la Comisión de Binance, % Seleccionable y Recargo Manual +Bs/USDT para Admin y Comerciantes):**
   - **Recargo Manual `🔒 +Bs/USDT` (Admin Supremo y Comerciantes, Oculto al Cliente):** Tanto el **Admin Supremo** como los **Comerciantes** pueden escribir manualmente cualquier monto en Bs./USDT (`0`, `0,50`, `1`, `2`, `3`, etc.) al iniciar un ciclo, al editar un ciclo en curso, o directamente sobre **cualquier factura guardada en el historial** (botón `🔒 +Bs/USDT`). El sistema guarda la tasa real original de cada compra (`realUnitPrice` / `realAmountUsdt`) y recalcula cada orden (`unitPrice = realUnitPrice + spread`, `amountUsdt = totalVes / unitPrice`, `netUsdt = amountUsdt - commissionUsdt`, `commissionVes = commissionUsdt * unitPrice`), re-sumando todos los totales para que la tabla, KPIs, Excel (`.xls`) y Factura Fiscal (`.png`) cuadren al 100%, y permitiendo cambiarlo o volver a `0` sin perder los datos reales.
   - **USDT Brutos Comprados (`totalUsdtGross`):** Suma exacta de los USDT comprados en las órdenes P2P del ciclo.
   - **USDT Netos Comprados (`totalUsdtNet`):** `totalUsdtGross - totalCommissionUsdt` (descontando la comisión de Binance, que cubre el cliente).
   - **Comisión x Servicio Íntegra para el Operador (`0.425%`, `0.325%` o `0.2%` seleccionable):** Se calcula el porcentaje elegido sobre los USDT Netos Comprados (`totalMyCommissionUsdt = totalUsdtNet * (serviceFeePercent / 100)`), quedando 100% libre para el operador. Puede elegirse al iniciar el ciclo, editarse en vivo durante el ciclo y modificarse incluso en facturas ya finalizadas (`POST /api/cycle/history-update`).
   - **Enviar al Cliente (`totalClientUsdt`):** `totalUsdtNet - totalMyCommissionUsdt`.
   - **Visibilidad y Auditoría de Ganancia Extra (`🔒 +Bs/USDT`):**
     - Cada operador (`ADMIN` y `MERCHANT`) ve su propia ganancia extra (`totalSpreadProfitUsdt` / `totalSpreadProfitVes`) y ganancia real combinada (`totalRealProfitUsdt`) en sus KPIs, historial y fusión — siempre **100% oculto para el Cliente** (ni en UI, ni en Factura Fiscal `.png`, ni en Excel `.xls`, ni en JSON de la API).
     - Además, el **Admin Supremo** visualiza en tiempo real la ganancia extra acumulada (`🔒 Extra Comerciantes` en la barra superior + columna `🔒 Ganancia +Bs/USDT` + desglose factura por factura `📊 +Bs` dentro de `🛡️ Comerciantes`) de todos los Comerciantes registrados (sin doble conteo en facturas fusionadas e incluyendo ciclos en curso).

4. **Fusión de Facturas y Clientes Compartidos Multi-Comerciante:**
   - **🔀 Fusión de 2 Facturas (`POST /api/cycle/merge`):** Los operadores pueden fusionar dos facturas finalizadas del historial en una sola factura unificada (eligiendo el `%` de comisión y si conservar o reemplazar las originales).
   - **🤝 Clientes Compartidos (`POST /api/clients/share` y `POST /api/clients/link`):** Varios comerciantes pueden compartir un mismo cliente (compartiéndolo desde el dueño o vinculándolo con su clave de acceso). Cada comerciante mantiene sus APIs y ciclos aislados, pero cuando dos o más comerciantes le suben Bs. al mismo cliente simultáneamente, el cliente lleva el control independiente de cada ciclo (por comerciante y banco) en tiempo real.

5. **Ciclos por Monto Meta en Bs. (`targetVes`) y Cierre Automático:**
   - Al iniciar un ciclo para un cliente se puede indicar el **Monto de Bs. a Comprar (`Cantidad total`)**.
   - El sistema pagina de **50 en 50 órdenes (hasta 50 páginas = 2.500 órdenes)** en la API oficial de Binance (`/sapi/v1/c2c/orderMatch/listUserOrderHistory`), contabiliza cronológicamente desde `startTime` hasta cubrir exactamente el `100%` de `targetVes` (prorrateando la última orden si se pasa del monto) y **finaliza y guarda automáticamente el ciclo** mostrando `✅ CICLO DE COMPRA COMPLETADO`.

6. **Reportes y Facturación:**
   - **📊 Excel (`.xls`):** Reporte contable detallado orden por orden.
   - **🧾 Factura Estilo Fiscal (`.png` de alta resolución):** Genera y descarga al instante el comprobante fiscal con el logo oficial de **MONITOR USDT**, N° de Control Fiscal, Cliente, Banco (`BANESCO` / `BANCO DE VENEZUELA`), Fecha/Hora de Inicio y Cierre, y los 5 recuadros KPI.

---

## 2. Protección Anticaídas de Datos al hacer `git push` (`preserve-data.js` + `seed.enc`)

Para que **nunca se borren usuarios, comerciantes, clientes, APIs ni ciclos** cuando Render despliega una actualización desde GitHub:
- El archivo [`preserve-data.js`](file:///c:/Users/Franyer%20Alb/Desktop/Contaduria%20Clientes%20P2P/preserve-data.js) descarga automáticamente el estado en vivo desde `https://monitorusdt.com/api/admin/seed`, lo fusiona sin perder nada con `data.json` y genera el respaldo cifrado [`seed.enc`](file:///c:/Users/Franyer%20Alb/Desktop/Contaduria%20Clientes%20P2P/seed.enc) (AES-256-GCM).
- Cada vez que el servidor inicia en Render, fusiona automáticamente `seed.enc` con su base de datos activa (`mergeSeedOnStartup`).

### Comandos Rápidos para Futuras Modificaciones
```powershell
node preserve-data.js
Copy-Item -Path "server.js","seed.enc" -Destination "C:\Users\Franyer Alb\Documents\GitHub\monitorusdt\" -Force
Copy-Item -Path "public\*" -Destination "C:\Users\Franyer Alb\Documents\GitHub\monitorusdt\public\" -Force
```
*(Si algún día abres un chat nuevo en Antigravity, solo dile: **"Lee el archivo `MEMORIA_DEL_CHAT_MONITOR_USDT.md`"** y tendrá todo el contexto al instante).*
