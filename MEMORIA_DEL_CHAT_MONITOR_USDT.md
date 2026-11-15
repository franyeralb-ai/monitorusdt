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

3. **Fórmula Contable Vigente (El Cliente Cubre la Comisión de Binance):**
   - **USDT Brutos Comprados (`totalUsdtGross`):** Suma total de los USDT comprados en las órdenes P2P del ciclo.
   - **USDT Netos Comprados (`totalUsdtNet`):** `totalUsdtGross - totalCommissionUsdt` (descontando la comisión de Binance, que cubre el cliente).
   - **Comisión x Servicio Íntegra para el Operador (`0.425%`):** Se calcula el `0.425%` sobre los USDT Netos Comprados (`totalMyCommissionUsdt = totalUsdtNet * 0.00425`), quedando 100% libre para el operador sin descontarle la comisión de Binance.
   - **Enviar al Cliente (`totalClientUsdt`):** `totalUsdtNet - totalMyCommissionUsdt` (el cliente cubre tanto la comisión de Binance como la comisión de servicio del `0.425%`).

4. **Ciclos por Monto Meta en Bs. (`targetVes`) y Cierre Automático:**
   - Al iniciar un ciclo para un cliente se puede indicar el **Monto de Bs. a Comprar (`Cantidad total`)**.
   - El sistema pagina de **50 en 50 órdenes (hasta 50 páginas = 2.500 órdenes)** en la API oficial de Binance (`/sapi/v1/c2c/orderMatch/listUserOrderHistory`), contabiliza cronológicamente desde `startTime` hasta cubrir exactamente el `100%` de `targetVes` (prorrateando la última orden si se pasa del monto) y **finaliza y guarda automáticamente el ciclo** mostrando `✅ CICLO DE COMPRA COMPLETADO`.

5. **Reportes y Facturación:**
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
