# Cloudflare Worker Failover (VPS Utama -> Cadangan Vercel)

Skema Active-Passive Failover untuk `https://secretfess.my.id`:
- Traffic normal masuk ke **VPS** (`PRIMARY_ORIGIN`).
- Jika VPS mati, timeout (>3,5 detik), atau mengembalikan `502`/`503`/`504`/`52x`, Cloudflare Worker otomatis mengalihkan request yang sama (termasuk body `POST` seperti login admin, kirim menfess, dan webhook Telegram) ke **Vercel** (`FALLBACK_ORIGIN`).
- URL di browser pengguna tetap `https://secretfess.my.id` tanpa downtime.

## 1. Siapkan DNS di Cloudflare
Pastikan domain `secretfess.my.id` memakai nameserver Cloudflare, lalu buat record berikut:

| Tipe | Nama | Target | Proxy Status |
| :--- | :--- | :--- | :--- |
| `A` / `CNAME` | `vps` | IP Publik VPS (atau hostname Cloudflare Tunnel) | Proxied (Orange) atau DNS Only (SSL valid di VPS) |
| `CNAME` | `vercel` | `cname.vercel-dns.com` | DNS Only (Grey) agar SSL Vercel berjalan normal |
| `A` | `@` (`secretfess.my.id`) | `192.0.2.1` (dummy, seluruh request ditangani Worker) | Proxied (Orange) |
| `CNAME` | `www` | `secretfess.my.id` | Proxied (Orange) |

## 2. Tambahkan Domain Cadangan di Vercel
Di Vercel Dashboard -> Project `secretfess` -> **Settings -> Domains**:
- Tambahkan `vercel.secretfess.my.id` dan pastikan statusnya **Valid Configuration**.
- Biarkan `secretfess.my.id` atau cukup gunakan `vercel.secretfess.my.id` sebagai `FALLBACK_ORIGIN`.

## 3. Deploy Worker Failover
Ada 2 cara:

### Cara A: Via Wrangler CLI (direkomendasikan)
```bash
cd infra/cloudflare-failover
npx wrangler login
```
Uncomment bagian `routes` di `wrangler.toml`, lalu deploy:
```bash
npx wrangler deploy
```

### Cara B: Copy-Paste di Cloudflare Dashboard
1. Buka Cloudflare Dashboard -> **Workers & Pages** -> **Create Worker** (nama: `secretfess-failover`).
2. Copy seluruh isi `infra/cloudflare-failover/worker.js` ke editor Worker lalu klik **Deploy**.
3. Masuk ke tab **Settings -> Variables and Secrets**, tambahkan:
   - `PRIMARY_ORIGIN` = `https://vps.secretfess.my.id`
   - `FALLBACK_ORIGIN` = `https://vercel.secretfess.my.id`
   - `PRIMARY_TIMEOUT_MS` = `3500`
   - `SLOW_API_TIMEOUT_MS` = `9000`
4. Masuk ke tab **Settings -> Domains & Routes** -> tambahkan Route:
   - `secretfess.my.id/*`
   - `www.secretfess.my.id/*`

## 4. Sinkronisasi ENV & Cara Uji Failover
1. Unduh file `.env` dari Panel Maintenance (`Backup Environment Variables (Vercel)`) lalu pasang di VPS (`d:\secretfess` / `/var/www/secretfess/.env`) dan jalankan `npm run build && npm run start:vps` (atau PM2).
2. Cek header respons `https://secretfess.my.id`:
   - Saat VPS normal: header `X-Served-By: vps-primary`.
   - Saat VPS dimatikan (`pm2 stop secretfess`): muat ulang `https://secretfess.my.id`, halaman tetap terbuka normal dengan header `X-Served-By: vercel-fallback` dan `X-Failover-Reason: http-502` (atau `timeout`).
