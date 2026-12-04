# Obelisk — ARK server panel

Obelisk is a simple, self-hosted web panel for running **ARK: Survival Ascended** and **ARK: Survival Evolved** dedicated servers and clusters on Linux.

Think Pelican / Pterodactyl, but built for one job only: no eggs, no Docker, no Wings. One install script, one service, everything managed from the browser.

## Features

- **ASA and ASE** – ASA runs through GE-Proton (downloaded automatically), ASE runs natively.
- **One-click servers** – pick a game, a map and a name; the panel picks free ports, downloads the game with SteamCMD and writes the config.
- **Clusters** – group servers into a cluster to allow character / dino / item transfers. Start, stop, restart, update and broadcast to the whole cluster at once.
- **Live console** – game log + panel/SteamCMD output streamed over websockets, with an RCON command line (history, quick commands).
- **Players** – see who is online, kick, ban, unban, broadcast messages.
- **Game settings form** – rates, breeding, structures, PvE/PvP… written to the INI files on every start so ARK can't overwrite them.
- **Config editor** – edit `GameUserSettings.ini` and `Game.ini` directly in the browser.
- **Mods** – CurseForge IDs (ASA) or Workshop IDs (ASE), drag-and-drop load order, and mod maps via a map mod ID.
- **Clone and copy** – clone a server (settings, config, mods, schedules) or copy settings to other servers or the whole cluster in one click.
- **File manager** – browse, edit, upload (drag & drop, folders), download, rename, delete, zip / unzip.
- **Backups** – manual and scheduled `.tar.gz` backups of the save data, an automatic backup before every game update, one-click restore (with automatic safety backup), retention and an optional offsite copy to a NAS or second disk.
- **Schedules** – daily restarts with in-game countdown, backups, update checks, broadcasts, RCON commands; per server or per cluster.
- **Auto-update** – detects new Steam builds, warns players, updates and restarts.
- **Crash recovery** – restarts crashed servers (with crash-loop protection), auto-starts servers on boot, optional memory limit per server (restart with warning) and out-of-memory protection for the host.
- **Survives panel restarts** – game servers keep running while the panel restarts or updates.
- **Multiple users**, login rate-limiting, CSRF protection.

## Requirements

- **Ubuntu Server 22.04 / 24.04** (or Debian 12) on **x86_64**
- **RAM:** ~12–16 GB per ASA server, ~6–8 GB per ASE server
- **Disk:** ~15 GB per ASA server + saves/backups (ASE ~25 GB). SSD strongly recommended.
- **CPU:** a modern CPU with good single-core performance

### Running on Proxmox

Use a **VM** (not an LXC container) with Ubuntu Server:

- **CPU type: `host`** – important! The default `kvm64`/`x86-64-v2-AES` CPU types can miss instructions ASA needs, which makes it crash on start.
- Give it enough RAM (see above) and a large enough disk, or add a second disk and use it as data folder during install.
- Enable the QEMU guest agent if you like (`apt install qemu-guest-agent`).

## Install

On a fresh Ubuntu Server, download the installer and run it:

```bash
curl -fsSL https://raw.githubusercontent.com/TimonNL2/obelisk-ark-panel/main/install.sh -o install.sh
sudo bash install.sh
```

Prefer a one-liner? This works too, but it can't ask questions (it uses the defaults: port 8080, data in `/var/lib/arkpanel`, user `admin` with a generated password that is printed at the end):

```bash
curl -fsSL https://raw.githubusercontent.com/TimonNL2/obelisk-ark-panel/main/install.sh | sudo bash
```

The installer:

1. installs the required packages and Node.js,
2. creates a system user `arkpanel`,
3. downloads the panel to `/opt/arkpanel` and builds it,
4. downloads SteamCMD and GE-Proton,
5. asks for the panel port, data folder and admin account,
6. installs and starts the `arkpanel` systemd service.

Then open `http://<server-ip>:8080` and log in.

Unattended install:

```bash
curl -fsSL https://raw.githubusercontent.com/TimonNL2/obelisk-ark-panel/main/install.sh | sudo ARKPANEL_YES=1 ARKPANEL_ADMIN_PASSWORD='choose-a-password' bash
```

Other variables: `ARKPANEL_PORT`, `ARKPANEL_DATA_DIR`, `ARKPANEL_ADMIN_USER`, `ARKPANEL_REPO`, `ARKPANEL_BRANCH`.

## First server

1. **Dashboard → New server**, choose ASA or ASE, a name and a map. Keep “Download the game files now” on.
2. Watch the download in the **Console** tab.
3. Click **Start**. ASA needs a few minutes to boot (longer the very first time). The status turns *Online* when RCON answers.
4. **Forward the game port (UDP)** of the server on your router to the VM (e.g. `7777/udp`). ASE also needs the next port (`7778/udp`) and its query port (`27015/udp`). The RCON port does not need to be forwarded.
5. Connect in-game with the address shown on the server page, or find the session name in the server browser.

## Clusters

1. **Clusters → New cluster**, choose the game.
2. Add servers with **different maps** to the cluster (*New server in this cluster*, or move existing servers).
3. Start them. The panel sets `-clusterid`, `-ClusterDirOverride` (a shared folder per cluster) and `-NoTransferFromFiltering` for you.

Each server in the cluster needs its own game port forwarded.

## Offsite backups (NAS or second disk)

Obelisk can copy every backup to a second location (Settings → Backups → Offsite copy). Mount the location under `/mnt`, `/media` or `/srv` first and make it writable for the `arkpanel` user.

**NAS via SMB (Windows share, Synology, TrueNAS, Unraid):**

```bash
sudo apt install cifs-utils
sudo mkdir -p /mnt/nas
printf 'username=NASUSER\npassword=NASPASSWORD\n' | sudo tee /etc/arkpanel/nas.cred >/dev/null
sudo chmod 600 /etc/arkpanel/nas.cred
echo '//NAS-IP/share/ark /mnt/nas cifs credentials=/etc/arkpanel/nas.cred,uid=arkpanel,gid=arkpanel,file_mode=0640,dir_mode=0750,_netdev,nofail 0 0' | sudo tee -a /etc/fstab
sudo mount -a
```

**NAS via NFS:** add `NAS-IP:/volume1/ark /mnt/nas nfs defaults,_netdev,nofail 0 0` to `/etc/fstab` (after `sudo apt install nfs-common`), run `sudo mount -a` and make sure the export is writable for the `arkpanel` user.

**Second disk in Proxmox:** add a disk to the VM, format and mount it (e.g. on `/mnt/backup`), then run `sudo chown arkpanel:arkpanel /mnt/backup`.

Then enter the folder in the panel, click **Test**, turn it on and click **Copy existing backups now**. Tip: Proxmox Backup Server snapshots of the whole VM are a good extra layer.

## Commands

```bash
sudo arkpanel status              # is the panel running?
sudo arkpanel logs                # follow the panel log
sudo arkpanel restart             # restart the panel (game servers keep running)
sudo arkpanel update              # update to the latest version
sudo arkpanel reset-password admin
sudo arkpanel reset-2fa admin      # lost phone and recovery codes
sudo arkpanel enable-https         # or disable-https
sudo arkpanel create-user friend
sudo arkpanel stop-servers        # save + stop all game servers
sudo arkpanel uninstall
```

You can also update the panel from **Settings → About & update**.

## Security

- **Runs unprivileged.** The panel and all game servers run as the `arkpanel` system user, never as root.
- **Sandboxed with systemd.** No privilege escalation, no Linux capabilities, a read-only operating system (including the panel's own code), write access only to the data folder, `/tmp` and backup mounts, and other users' processes are invisible. Kernel settings, modules, logs and cgroups are protected.
- **Game servers and mods can't reach root.** The code in `/opt/arkpanel` belongs to root and is read-only for the panel and everything it starts. Updates download a fresh copy into a root-only folder, build it there and swap it in; the update button only leaves a request for the root `arkpanel-update` service, which fetches the official version from the address in the root-owned config.
- **Two-factor login (TOTP)** with any authenticator app, single-use recovery codes and replay protection. Lost your phone: `sudo arkpanel reset-2fa <user>`.
- **Sessions** end after 14 days without use and always after 60 days; see and sign out your sessions under My account. Logging out, changing a password or deleting a user closes open consoles immediately.
- **Login protection** per IP address and per account (locks for 15 minutes after 30 failures, also from many addresses).
- **Activity log** of logins (also failed ones) and every change, with user and IP address (Settings → Activity log). Passwords and file contents are never written to it.
- **Built-in HTTPS** with a self-signed certificate (offered by the installer, or `sudo arkpanel enable-https`), `__Host-` session cookie, TLS 1.2+.
- **Database snapshots** every hour (last 48 kept) in `<data>/db-snapshots`.
- **Private files.** The data folder and code are `750`, the database `600`, the config file `640`.
- **Firewall (optional, offered by the installer).** Only SSH (rate-limited), the panel port and the game ports are open. RCON stays closed to the outside.
- **Web panel:**
  - strict Content-Security-Policy and other security headers
  - httpOnly + SameSite=Strict session cookies, and a CSRF header on every change
  - login rate limiting, and logins take the same time whether or not the username exists
  - bcrypt password hashes
  - WebSockets only from the panel's own origin
  - every file manager path is locked inside its server folder, symlinks included (archives store links, never the files they point to)
  - only tiny requests are read before login, and slow or stuck connections are closed (no memory exhaustion without an account)
  - passwords are only sent to the settings page that needs them, and are never passed on the command line (installer and `arkpanel` ask for them instead)
- **Verified downloads.** GE-Proton is checked against its published SHA-512 checksum. Everything is downloaded over HTTPS.
- **Lean install.** Build tools are removed after the web interface is built, and production dependencies have no known vulnerabilities (`npm audit`).

Recommended: keep the panel on your LAN or a VPN (Tailscale, WireGuard), or put it behind HTTPS (below). Use a strong admin password.

## HTTPS / remote access

The panel speaks plain HTTP. Keep it on your LAN or VPN, or put it behind an HTTPS reverse proxy. Example with [Caddy](https://caddyserver.com):

```
panel.example.com {
    reverse_proxy 127.0.0.1:8080
}
```

When using a proxy, set `TRUST_PROXY=1` and `SECURE_COOKIES=1` in `/etc/arkpanel/arkpanel.env` and run `sudo arkpanel restart`. A Cloudflare Tunnel, Tailscale or WireGuard works great too.

## Where things live

| Path | What |
| --- | --- |
| `/opt/arkpanel` | Panel code |
| `/etc/arkpanel/arkpanel.env` | Port, data folder, proxy settings |
| `<data>/panel.json` | Panel database (servers, users, schedules) |
| `<data>/servers/<id>/` | Game files + saves of each server |
| `<data>/clusters/<id>/` | Shared cluster transfer folder |
| `<data>/backups/` | Backups |
| `<data>/tools/` | SteamCMD and GE-Proton |
| `<data>/logs/<id>.log` | Console log per server |

The default data folder is `/var/lib/arkpanel`.

## How it works

- The panel is a Node.js app (Express + WebSocket) with a React interface, running as the `arkpanel` user.
- Game servers are started as detached processes tagged with an environment variable. The panel finds them through `/proc`, so it can re-attach after a restart, measure CPU/RAM and stop the full process tree (Proton → Wine → server).
- Stopping a server sends `SaveWorld` + `DoExit` over RCON and waits; only if that fails does it terminate the process.
- On machine shutdown, `arkpanel-servers.service` saves and stops all game servers cleanly.
- Panel-managed INI values (session name, ports, passwords, RCON, max players, game settings form) are written right before each start.

## Troubleshooting

- **ASA crashes immediately on Proxmox** – set the VM CPU type to `host`.
- **ASA exits a few seconds after "ARK Version"** – Proton needs Steam's `steamclient.so`. Obelisk links it from SteamCMD into `~/.steam/sdk64` on every start; if SteamCMD has no `linux64/steamclient.so`, reinstall it under Settings → Tools. As a last resort, turn on "Virtual display" in the server settings.
- **Server stuck on “Starting”** – check the Console. The first ASA start takes long. If RCON never answers, check that the RCON port isn't used by something else.
- **Players can't connect** – forward the game port as UDP to the VM and check the VM firewall (`sudo ufw status`).
- **SteamCMD errors** – use *Validate game files* in the server's ⋮ menu, or reinstall SteamCMD under Settings → Tools.
- **Forgot the password** – `sudo arkpanel reset-password <user>`.

## Development

```bash
npm install
npm run dev:server   # API on :8080 (uses ./data as data folder)
npm run dev:web      # Vite dev server on :5173 with proxy to the API
npm test
```

Create a user for development with `node server/cli.js create-user admin <password>`. Starting game servers only works on Linux.

## License

MIT
