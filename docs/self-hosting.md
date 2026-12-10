# Self-hosting

## On a server

```bash
npx browserdock serve --remote --public-url https://browsers.example.com
```

`--remote` binds `0.0.0.0`, runs sessions headless, requires a token for everything, stops idle sessions after 30 minutes, and only lets agents upload files sent through the API (not files from the server's disk). On first start it prints an admin token; set `BROWSERDOCK_ADMIN_TOKEN` (16+ characters) to choose it yourself.

Put it behind HTTPS. WebSockets carry the live view and CDP, so the proxy must allow upgrades and long-lived connections:

```caddy
browsers.example.com {
  reverse_proxy 127.0.0.1:9700
}
```

```nginx
location / {
  proxy_pass http://127.0.0.1:9700;
  proxy_http_version 1.1;
  proxy_set_header Upgrade $http_upgrade;
  proxy_set_header Connection "upgrade";
  proxy_set_header Host $host;
  proxy_set_header X-Forwarded-Proto $scheme;
  proxy_read_timeout 3600s;
  client_max_body_size 200m;
}
```

Set `--public-url` so connect URLs, debugger URLs and share links use the public address.

## Docker

```bash
docker build -t browserdock .
docker run -p 9700:9700 -v browserdock-data:/data \
  -e BROWSERDOCK_ADMIN_TOKEN=change-me-to-something-long \
  --shm-size 2g browserdock
```

The image includes Chromium and ffmpeg. Release builds are published to `ghcr.io/<owner>/browserdock`.

## Kubernetes (Helm)

```bash
helm install browserdock ./charts/browserdock \
  --set publicUrl=https://browsers.example.com \
  --set ingress.enabled=true \
  --set ingress.hosts[0].host=browsers.example.com \
  --set limits.maxSessions=20
kubectl get secret browserdock -o jsonpath='{.data.admin-token}' | base64 -d
```

The chart creates a Deployment (one replica; sessions live in the pod), a Service, a PVC for profiles and recordings, a Secret with the admin token, an in-memory `/dev/shm`, and an optional Ingress. Pass CAPTCHA, search and proxy settings through `env` and `envFrom`. For more capacity, run several releases behind your own routing; sessions are not shared between pods.

## Teams

| Role | Can |
| --- | --- |
| `viewer` | Watch sessions, recordings and logs |
| `operator` | Also start and drive sessions, record, change network rules, connect over CDP/Selenium, create share links |
| `admin` | Everything, plus manage tokens |

```bash
browserdock token create "Priya" --role operator   # prints the token once
browserdock token list
browserdock token revoke <id>
```

Teammates sign in to the app with their token. Several people can watch a session; one controls it at a time, and everyone sees who.

**Share links** give access to one session without a token:

```bash
browserdock share research --control --ttl 4
```

## Security notes

- Local mode binds `127.0.0.1` and rejects requests whose `Host` or `Origin` isn't local (DNS-rebinding protection). There is no sign-in, so any program on the machine can use it.
- With auth, every request needs a token, a login cookie, a share link, or (for `/cdp` and `/webdriver`) the session's signing key. Tokens and share links are stored as SHA-256 hashes; cross-site writes are rejected.
- Use container isolation (ideally gVisor or Kata on Linux) when agents may visit hostile sites.
