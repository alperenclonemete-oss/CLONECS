# Vantap GG community servers

The Sunucular tab, guest finder and practice picker share `GET /api/servers`.
Only fixed HTTPS feeds are queried. No game hosts or arbitrary URLs are probed.

- WarmupServer uses its server cards. Demo or stale payloads are rejected.
- PRACC uses its public deathmatch directory filtered to CS2.
- CYBERSHOKE uses game ID 2. XPLAY.GG uses its public play directory.
- When either of the last two sources refuses access or fails, the server requests
  Steam's IGameServersService/GetServerList/v1 for app 730 using STEAM_API_KEY
  in a server-side header. No key means no Steam fallback.

The Steam path is deliberately partial. Only provider-branded, public CS2
entries with an exact IP and game port from the provider directory qualify.
The address catalog starts from static/server-directory-snapshot.json and
updates in memory on successful provider responses. An explicit country in
the server name must agree with the recorded country. Location comes from
that catalog. Mode is parsed from the current server name. Steam supplies
the current map, players and bots. A stated room limit in the current name
takes precedence over a larger reported maximum. A bare 64-slot engine
ceiling is treated as unknown. Accounts, Prime and reserved slots can still
affect access. Do not add bots to or subtract them from the reported count.

Requests run concurrently with a shared 90-second cache. Manual refresh
uses retry=all or a provider ID with a 20-second cooldown per source.
Failures retain addresses for at most 30 days with stale status and without
map or occupancy. An old catalog alone never provides a current listing.
Check providers[].source, directError, steamStatus and checkedAt for diagnostics.

The directory renders 18 cards per page. Favorites are scoped to the
account in local browser storage. In-game ping readings are entered by
the user and expire from memory after 15 minutes or on account change.
No web request duration or geographical estimate is presented as game ping.

Run python -m pytest tests/test_server_directory.py and node tests/quality.browser.cjs.
Tests do not launch Steam or join a game.
