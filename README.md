# Ventas por Portal (OTA) — Deploy en Vercel

Dashboard de ventas por portal (OTA) para cualquier empresa que use KonnectPro.
Se ingresa con el subdominio de la empresa, usuario y contraseña de KonnectPro.

## Estructura del proyecto
```
otareview/
├── api/
│   ├── login.js           ← proxy al signin de KonnectPro (entrega token)
│   └── report.js          ← proxy al reporte (usa el token de la sesión)
├── public/
│   ├── index.html
│   ├── script.js
│   └── style.css
├── vercel.json
└── README.md
```

## Cómo hacer el deploy

### 1. Instalar Vercel CLI
```bash
npm install -g vercel
```

### 2. Crear cuenta en vercel.com (gratis)
Entra a https://vercel.com y regístrate con GitHub o email.

### 3. Deploy desde esta carpeta
```bash
cd otareview
vercel
```
Seguir las preguntas:
- Set up and deploy? → Y
- Which scope? → tu cuenta
- Link to existing project? → N
- Project name? → otareview (o el que quieras)
- In which directory is your code? → . (punto, esta misma carpeta)

### 4. Variables de entorno
No se necesitan: el token y la API key se obtienen al iniciar sesión.

### 5. Acceder al dashboard
Vercel te entregará una URL tipo:
```
https://otareview-xxx.vercel.app
```
Esa URL se la pasas a tu contadora.

---

## Inicio de sesión

El dashboard pide subdominio (ej. `blinatal`), usuario y contraseña de KonnectPro.
`/api/login` lee la API key del sitio `https://<sub>.konnectpro.cl` (viene fija en su JS),
llama a `api-<sub>.konnectgo.cl/.../users/signin` y devuelve el `auth_token`, que se guarda en `sessionStorage` (se borra
al cerrar la pestaña). Cuando el token expira, el dashboard vuelve a pedir login.
La contraseña no se guarda en ningún lado.
