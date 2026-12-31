#!/usr/bin/env python3
"""Give this relay the Crowdlock posts other relays hold.

Run once a day, and by install.sh the first time. Reads each relay below back to
its oldest Crowdlock post, keeps what policy.py would take, and hands it to
strfry, which checks each post's Nostr signature and skips any it has.

  fill.py                 the relays below
  fill.py wss://a wss://b these instead
"""
import json
import os
import subprocess
import sys
import time

import websocket

sys.path.insert(0, os.path.dirname(os.path.realpath(__file__)))
from policy import RECORD, RULES, Seconds, why_not

RELAYS = ["wss://relay.ditto.pub", "wss://nos.lol", "wss://nostr.data.haus", "wss://purplerelay.com",
          "wss://relay.primal.net", "wss://no.str.cr", "wss://nostr.mom"]
STRFRY = ["/usr/local/bin/strfry", "--config=/etc/crowdlock-relay.conf", "--verbosity=ERROR"]
PAGE, MOST_PAGES, WAIT = 500, 4000, 60


def ask(talk, wanted):
    """One answer: a list of posts. Throws if the relay doesn't finish it."""
    talk.send(json.dumps(["REQ", "a", wanted]))
    posts, by = [], time.monotonic() + WAIT
    while time.monotonic() < by:
        said = json.loads(talk.recv())
        if said[0] == "EVENT" and said[1] == "a" and isinstance(said[2], dict) and isinstance(said[2].get("created_at"), int):
            posts.append(said[2])
        elif said[0] == "EOSE" and said[1] == "a":
            talk.send(json.dumps(["CLOSE", "a"]))
            return posts
        elif said[0] == "CLOSED" and said[1] == "a":
            raise RuntimeError(str(said[2:])[:200])
        # Anything else, such as an invitation to sign in, needs no answer.
    raise RuntimeError("no finished answer")


def read_back(talk, wanted, take):
    """Everything the relay holds, newest first (method/js/readback.mjs does the same). True if to the end."""
    seen, until = set(), None
    for _ in range(MOST_PAGES):
        posts = ask(talk, {**wanted, "limit": PAGE, **({} if until is None else {"until": until})})
        if not posts:
            return True
        new = [p for p in posts if p.get("id") not in seen]
        seen.update(p.get("id") for p in new)
        take(new)
        oldest = min(p["created_at"] for p in posts)
        if not new and until is not None and oldest > until:
            return False  # it takes no notice of what it is asked
        until = oldest if new else oldest - 1
        time.sleep(0.2)
    return False


def main(relays):
    into = subprocess.Popen([*STRFRY, "import"], stdin=subprocess.PIPE, stdout=subprocess.DEVNULL, text=True)
    handed, seconds = set(), Seconds()

    def take(posts):
        for p in posts:
            if p.get("id") not in handed and why_not(p) is None and not seconds.crowded(p):
                handed.add(p["id"])
                into.stdin.write(json.dumps(p) + "\n")

    for relay in relays:
        before = len(handed)
        try:
            # Each kind and label by itself: a relay may answer only the first of a list.
            talk = websocket.create_connection(relay, timeout=WAIT)
            whole = all([read_back(talk, {"kinds": [kind], "#t": [label]}, take)
                         for kind, label in ((RULES, "crowdlock"), (RECORD, "crowdlock"), (RECORD, "crowdlock-count"))])
            talk.close()
            print(f"{relay}: {len(handed) - before} not seen on the relays before it{'' if whole else ' (not read to the end)'}", flush=True)
        except (RuntimeError, OSError, ValueError, LookupError, TypeError, websocket.WebSocketException) as e:
            print(f"{relay}: couldn't be read to the end ({type(e).__name__}: {e}). It is asked again tomorrow", flush=True)
    into.stdin.close()
    if into.wait():
        sys.exit("strfry didn't take the posts")


if __name__ == "__main__":
    main(sys.argv[1:] or RELAYS)
