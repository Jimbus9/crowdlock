# A Crowdlock relay

Crowdlock posts travel on public Nostr relays, which may drop them when they like. This sets up a relay that keeps them: Crowdlock posts only, for any Crowdlock, with no expiry. It is an **extra** beside the public relays, never instead of them. It holds no keys and no bitcoin, and every app still checks each post for itself.

## What it needs

- A server running **Ubuntu 24.04** and nothing else, with 2 GB of memory and 20 GB of disk or more, and an ordinary (IPv4) internet address.
- A name, such as `relay.example.org`, pointing at that address: an "A" record at whoever looks after the domain. At Cloudflare, set it to "DNS only" (grey cloud).

## Setting it up

Log in to the server and paste this, with your own name at the end:

```
git clone --depth 1 https://github.com/Jimbus9/crowdlock && sudo bash crowdlock/method/relay/install.sh relay.example.org
```

It takes 10 to 30 minutes, and ends with `Done. The relay is wss://relay.example.org`. If it stops, it says why; put that right and run the same command from `sudo` on.

Then add the relay to your Crowdlock's rules (Look after it → Change its rules), as an extra.

**To update it:** `cd crowdlock && git pull && sudo bash method/relay/install.sh relay.example.org`. The posts it holds are kept.

## What it does

- **Takes** a post only if it is laid out as `spec/running-your-own.md` says ("What to post, and how to read it"), within the size the apps read, and no faster than 3 a second from one address after the first 600. It takes at most 240 for one Crowdlock or proposal dated the same second, because a reader can't see past a second holding more than 500. With under a tenth of the disk free it takes only signed rules. This is `policy.py`.
- **Keeps** everything it takes. It ignores requests to delete.
- **Fills itself** once a day with Crowdlock posts from the public relays (`fill.py`).
- **Writes down no visitor's address.** strfry and nginx both would by default. Addresses are held in memory while posts are counted, then forgotten. The company renting out the server can still see its traffic.
- **Looks after itself:** security updates, a restart at 04:30 when one needs it, its certificate, and starting again after a fault. A new version of the relay software comes only when `install.sh` is changed and run again.

`https://<its name>/status.json` says how many posts it holds and how much disk is free.

## The parts

| File | What it is |
| --- | --- |
| `install.sh` | Sets everything up |
| `policy.py`, `policy.test.py` | Which posts are taken, and its tests |
| `fill.py` | Takes in what other relays hold |
| `status.py` | Writes `status.json` |
| `strfry.conf`, `nginx.conf` | Settings for [strfry](https://github.com/hoytech/strfry), the relay software, and for nginx, which holds the certificate in front of it |

If something is wrong, `sudo journalctl -u crowdlock-relay -n 20` shows the last errors.
