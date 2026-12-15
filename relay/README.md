# VOD relay

Lets the **website** play Xtream movies and episodes whose server only speaks `http://`. Browsers refuse
those on an `https://` page, so this small server on your VPS fetches the file and passes it on over
`https://`. The site still tries the provider directly first and uses the relay only when the browser
refuses the link. The desktop app never uses it.

Providers with no `https://` at all go through it for everything: signing in, the channel lists, the guide,
live channels and catch-up. Without the relay the website can't use those.

```
browser ──https──> Caddy ──> server.mjs ──http──> provider's video server
                   (your VPS)
```

## What you need

- A VPS with Ubuntu or Debian, with ports 80 and 443 free.
- A name for it on your domain, such as `relay.tvwebplayer.com`.
- Your provider's address, as you type it in Settings (just the name, such as `provider.com`).

## Setup

**1. Point the name at the VPS.** Where your domain's DNS is managed, add an **A** record: name `relay`,
value the VPS's IPv4 address. On Cloudflare set it to **DNS only** (grey cloud), not Proxied.

**2. Copy this folder to the VPS**, from the project folder on your computer. The user is `ubuntu` or
`debian`, depending on the system you picked:

```
scp -r relay ubuntu@YOUR_VPS_IP:
```

**3. Run the setup on the VPS.** It installs Docker if needed, gets the certificate and checks that the
provider answers the VPS:

```
ssh ubuntu@YOUR_VPS_IP
sudo bash relay/setup.sh relay.tvwebplayer.com provider.com
```

Separate several providers with commas and no spaces: `provider.com,other.com`. For every provider, so it
works for any visitor, put `'*'` there, quotes included.

**4. Tell the website.** On Vercel, under Settings → Environment Variables, add
`VITE_VOD_RELAY_URL` = `https://relay.tvwebplayer.com`, then redeploy. The value is built into the site, so
it does nothing until a new deployment.

## Good to know

- **Who can use it:** anyone on your site with a login at a provider you listed. Other providers are refused.
  `'*'` in place of the provider's name allows every provider, which makes your VPS carry every visitor's video.
- **The provider sees the VPS's address**, not the viewer's. Some block data centres, or count the VPS as a
  second connection on accounts that allow one.
- **Traffic:** a film passes through the VPS once per viewing, in and out. A 4K film can need 80 Mbit/s.
- **Live TV** from an `http://`-only provider passes through the VPS for as long as it's on: about 2–4 GB an hour
  per viewer in HD, in and out. Channels of providers with `https://` never do.
- **Logins:** for those providers the website sends the login to the relay over `https://`, to sign in with. The
  relay doesn't keep or log it: it goes back to the browser encrypted, inside the links.
- **Not covered:** VOD sent as HLS playlists, casting `http://`-only live channels to a TV, live channels of an
  `https://` provider that redirect to `http://`, M3U playlists on `http://`, and formats the browser can't decode.
- **Other site addresses** (a Vercel preview, say) need adding:
  `sudo ALLOWED_ORIGINS=https://tvwebplayer.com,https://preview.example.com bash relay/setup.sh …`

## Who is using it

```
ssh -t ubuntu@YOUR_VPS_IP "sudo bash relay/usage.sh"
```

Lists each viewer's address for the last 7 days, with how much they watched, how many titles and from which
provider. It's counted in memory, so it starts over when the relay restarts. Nobody else can open it.

Signs of misuse: one address with far more data or titles than the rest, or providers that don't look like
IPTV services. To block an address until the VPS restarts (`ufw` doesn't apply to Docker's ports):

```
sudo iptables -I DOCKER-USER -s THE_ADDRESS -j DROP
```

## Upkeep

Run on the VPS, in the `relay` folder:

| To | Run |
| --- | --- |
| Update it, or change the providers | copy the folder again if it changed, then `setup.sh` as in step 3 |
| See what went wrong | `sudo docker compose logs --tail 50` (links and logins are never logged) |
| Stop it | `sudo docker compose down` |

If a provider works on the desktop app but answers the relay with an error, it may only allow certain
players. Set `UPSTREAM_USER_AGENT` in `relay/.env` to the name it expects and run `setup.sh` again.

Tests: `node --test relay/server.test.mjs`
