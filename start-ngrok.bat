@echo off
echo ================================================
echo   GeoTracker - Build e iniciar para teste ngrok
echo ================================================
echo.

echo [1/5] Instalando dependencias do servidor...
cd server && npm install
cd ..

echo.
echo [2/5] Instalando e buildando o CLIENT...
cd client && npm install && npm run build
cd ..

echo.
echo [3/5] Instalando e buildando o ADMIN...
cd admin && npm install && npm run build
cd ..

echo.
echo [4/5] Iniciando servidor na porta 3005...
echo.
echo  Acesse depois de rodar o ngrok:
echo  - Site dos usuarios: https://NGROK_URL/
echo  - Painel admin:      https://NGROK_URL/admin
echo.
echo  Em outro terminal rode: ngrok http 3005
echo.
echo ================================================
cd server && npm start
