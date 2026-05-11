# Deploy na VPS

## Estrutura
- `server/` → API + WebSocket (porta 3005)
- `client/` → Site que os usuários acessam (porta 5173 ou Nginx)
- `admin/`  → Painel admin (porta 5174 ou Nginx)

---

## 1. Instalar dependências na VPS

```bash
# Node.js 20+
curl -fsSL https://deb.nodesource.com/setup_20.x | sudo -E bash -
sudo apt-get install -y nodejs

# PM2 para manter o servidor rodando
npm install -g pm2
```

---

## 2. Subir os arquivos para a VPS

```bash
# No seu computador (substitua user@IP pelo seu)
scp -r geo-tracker user@SEU_IP:/home/user/
```

---

## 3. Configurar o servidor

```bash
cd geo-tracker/server
cp .env.example .env
nano .env
# Edite: ADMIN_PASSWORD=suasenhaforte

npm install
pm2 start index.js --name geo-tracker-server
pm2 save
pm2 startup
```

---

## 4. Build do client (site dos usuários)

```bash
cd geo-tracker/client
cp .env.example .env
nano .env
# VITE_SERVER_URL=http://SEU_IP_VPS:3005

npm install
npm run build
# Pasta dist/ gerada
```

---

## 5. Build do admin

```bash
cd geo-tracker/admin
cp .env.example .env
nano .env
# VITE_SERVER_URL=http://SEU_IP_VPS:3005

npm install
npm run build
# Pasta dist/ gerada
```

---

## 6. Nginx (recomendado)

```bash
sudo apt install nginx
```

Crie `/etc/nginx/sites-available/geotracker`:

```nginx
# Site dos usuários
server {
    listen 80;
    server_name seudominio.com;

    root /home/user/geo-tracker/client/dist;
    index index.html;

    location / {
        try_files $uri $uri/ /index.html;
    }
}

# Painel admin
server {
    listen 80;
    server_name admin.seudominio.com;

    root /home/user/geo-tracker/admin/dist;
    index index.html;

    location / {
        try_files $uri $uri/ /index.html;
    }
}

# WebSocket server (proxy)
server {
    listen 80;
    server_name api.seudominio.com;

    location / {
        proxy_pass http://localhost:3005;
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection "upgrade";
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header Host $host;
    }
}
```

```bash
sudo ln -s /etc/nginx/sites-available/geotracker /etc/nginx/sites-enabled/
sudo nginx -t
sudo systemctl reload nginx
```

---

## Sem domínio (apenas IP)

Se não tiver domínio, use diretamente:
- Client: `http://SEU_IP` (sirva o dist/ via nginx na porta 80)
- Admin: `http://SEU_IP:5174` (rode `npm run preview` ou sirva via nginx)
- Server: `http://SEU_IP:3005`

Lembre de liberar as portas no firewall:
```bash
sudo ufw allow 80
sudo ufw allow 3005
sudo ufw allow 5174
```

---

## Variáveis de ambiente

| Arquivo | Variável | Valor |
|---|---|---|
| `server/.env` | `ADMIN_PASSWORD` | Sua senha |
| `server/.env` | `PORT` | 3005 |
| `client/.env` | `VITE_SERVER_URL` | URL do servidor |
| `admin/.env` | `VITE_SERVER_URL` | URL do servidor |
