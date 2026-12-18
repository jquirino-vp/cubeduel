# Single-VPS Production Deployment Guide (with TURN Notes)

This guide deploys CubeDuel on a single Linux VPS (Ubuntu 24.04, 2+ vCPU, 4 GB RAM) behind HTTPS with WebRTC TURN traversal for players behind strict symmetric NATs or corporate firewalls.

## 1. Domain & DNS

Point two DNS A records to your VPS public IP:
- `cubeduel.example.com` (Web UI, REST API, Socket.IO)
- `rtc.cubeduel.example.com` (LiveKit signaling + embedded TURN/TLS)

## 2. Firewall Ports

Open these ports on the VPS firewall (`ufw` or cloud security group):
- `80/tcp`, `443/tcp`: Reverse proxy HTTPS (Caddy or Nginx + Certbot)
- `7881/tcp`: LiveKit WebRTC over TCP fallback
- `7882/udp` (or `50000-50200/udp`): LiveKit WebRTC UDP media
- `3478/udp`: STUN / TURN UDP
- `5349/tcp` (or `443/tcp` on `rtc.cubeduel.example.com`): TURN over TLS for strict firewalls

## 3. Environment Configuration

Copy `.env.example` to `.env` on the VPS and set production secrets:
- `JWT_SECRET`: 64-byte random hex string
- `COOKIE_SECURE=true`
- `CORS_ORIGIN=https://cubeduel.example.com`
- `DATABASE_URL=postgresql://cubeduel:<strong_pw>@postgres:5432/cubeduel?schema=public`
- `REDIS_URL=redis://redis:6379`
- `LIVEKIT_URL=wss://rtc.cubeduel.example.com`
- `LIVEKIT_API_KEY` & `LIVEKIT_API_SECRET` matching `livekit.yaml`
- `RATING_SYSTEM=elo` (or `glicko2`)
- `STORAGE_DRIVER=s3` (recommended for production clip storage) or `local` with mounted volume

## 4. Production LiveKit + TURN Configuration

Update `livekit.yaml` on the VPS to enable LiveKit's embedded TURN server (or connect an external `coturn` server):

```yaml
port: 7880
rtc:
  tcp_port: 7881
  udp_port: 7882
  use_external_ip: true
turn:
  enabled: true
  domain: rtc.cubeduel.example.com
  tls_port: 5349
  udp_port: 3478
  cert_file: /etc/letsencrypt/live/rtc.cubeduel.example.com/fullchain.pem
  key_file: /etc/letsencrypt/live/rtc.cubeduel.example.com/privkey.pem
keys:
  <LIVEKIT_API_KEY>: <LIVEKIT_API_SECRET>
```

> **Strict NAT / Enterprise Firewall Note**: Many university and office networks block all UDP traffic and non-443 TCP ports. Running TURN/TLS on port `443` on a dedicated `rtc.` hostname (or forwarding TLS SNI via HAProxy/Caddy) ensures WebRTC video still connects reliably when UDP is blocked.

## 5. Launch & Migrate

```bash
docker compose -f docker-compose.prod.yml up -d --build
docker compose -f docker-compose.prod.yml exec server npx prisma migrate deploy
docker compose -f docker-compose.prod.yml exec server npm --workspace=@cubeduel/server run db:seed
```

Verify health and observability metrics:
- `GET https://cubeduel.example.com/api/health`
- `GET https://cubeduel.example.com/api/metrics` (restrict to internal/admin network in Nginx/Caddy)
