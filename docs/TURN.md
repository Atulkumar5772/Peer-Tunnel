# TURN Setup Guide

PeerTunnel normally connects two browsers **directly** using WebRTC hole punching with public STUN servers. That works on most home Wi-Fi and mobile networks, but strict corporate firewalls, symmetric NAT and some carrier-grade NAT (CGNAT) setups block direct paths. A **TURN relay** is the fallback for those networks: both peers send encrypted WebRTC traffic through the relay, which forwards it without being able to read the file.

TURN is **optional**. Without it, PeerTunnel still works on friendly networks — the app simply shows a "Direct Connection Failed" message when a direct path cannot be established.

## How PeerTunnel uses TURN

`GET /api/v1/ice` returns three public STUN servers plus one TURN entry when these environment variables are set:

| Variable | Example | Purpose |
| :--- | :--- | :--- |
| `TURN_URL` | `turn:turn.example.com:3478?transport=udp` | TURN server URI (use `turns:` for TLS on port 5349) |
| `TURN_USERNAME` | `peer` | Long-term credential username |
| `TURN_CREDENTIAL` | `strong-random-password` | Long-term credential password |

```bash
TURN_URL=turn:turn.example.com:3478?transport=udp \
TURN_USERNAME=peer \
TURN_CREDENTIAL=strong-random-password \
npm start
```

In `docker-compose.yml`, add the same three variables under `services.peertunnel.environment` (or use an `env_file`). On Render or another platform, add them as secret environment variables. Restart the server after changing them — the values are read from the environment on each `/api/v1/ice` request.

The response includes `data.hasTurnFallback: true` and the TURN entry whenever `TURN_URL` is present:

```bash
curl -s http://localhost:5000/api/v1/ice
# {"success":true,"data":{"iceServers":[{"urls":"stun:..."},...,{"urls":"turn:turn.example.com:3478?transport=udp","username":"peer","credential":"..."}],"hasTurnFallback":true}}
```

## Option A — Managed TURN (fastest)

Services such as Metered, Twilio Network Traversal and Cloudflare Calls provide TURN credentials. Create a project, copy the TURN URI, username and credential into the environment variables above, restart PeerTunnel and verify with the `curl` command. Prefer providers or plans that issue **short-lived credentials** so static credentials never live in a browser session for long.

## Option B — Self-hosted coturn

Run [coturn](https://github.com/coturn/coturn) on a small VPS with a public IP. A minimal `/etc/turnserver.conf`:

```ini
listening-port=3478
fingerprint
lt-cred-mech
realm=peertunnel.example.com
user=peer:strong-random-password

# TLS (recommended when you have a domain + certificate)
# tls-listening-port=5349
# cert=/etc/letsencrypt/live/turn.example.com/fullchain.pem
# pkey=/etc/letsencrypt/live/turn.example.com/privkey.pem

no-multicast-peers
no-cli
no-tlsv1
no-tlsv1_1
```

Open the firewall for:

- `3478/udp` and `3478/tcp` (and `5349/tcp` if you enable TLS),
- the relay port range, for example `49160-49200/udp` (set `min-port=49160` / `max-port=49200` in `turnserver.conf`).

Docker example:

```bash
docker run -d --name coturn --network host \
  -v /etc/turnserver.conf:/etc/coturn/turnserver.conf:ro \
  coturn/coturn -c /etc/coturn/turnserver.conf
```

Then point PeerTunnel at it:

```bash
TURN_URL=turns:turn.example.com:5349?transport=tcp
TURN_USERNAME=peer
TURN_CREDENTIAL=strong-random-password
```

## Verify end-to-end

1. Restart PeerTunnel and request `/api/v1/ice` — `hasTurnFallback` must be `true` and the TURN entry must include the expected URL.
2. On a restrictive network (for example a phone hotspot with client isolation, or a corporate Wi-Fi), open a share link and confirm the status reaches "Connected!" and the transfer completes.
3. Check coturn logs (or your provider's dashboard) for an allocation from the peer's IP.

## Security and cost notes

- **TURN never sees plaintext.** WebRTC DataChannels are DTLS-encrypted end to end, and PeerTunnel adds its own AES-GCM-256 layer inside that. The TURN server forwards ciphertext; it cannot read files or derive the key.
- **The TURN operator sees metadata:** peer IP addresses, traffic volume and timing. Treat TURN credentials and logs as sensitive.
- **Credentials are served to browsers** over the same-origin `GET /api/v1/ice` endpoint (HTTPS only in production, `Cache-Control: no-store`). Anyone who can load the app can obtain them, so use quotas/limits on the TURN server and rotate credentials periodically.
- **TURN costs bandwidth.** It is only used when a direct path fails — ICE prefers host and server-reflexive candidates first. For a busy public deployment, monitor relay usage.
- **Never commit credentials.** Keep `TURN_*` values in `.env` (git-ignored), Docker secrets, or your platform's secret store.

## Limitations

- PeerTunnel does not generate short-lived TURN credentials itself; it passes through the static values you configure.
- Without TURN, transfers between strict-NAT or corporate-firewall peers will fail by design rather than silently falling back to a server upload. See the "Known Limitations" section in the README.
