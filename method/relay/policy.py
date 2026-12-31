#!/usr/bin/env python3
"""What the Crowdlock relay takes.

strfry (the relay software) hands this program each new post on a line, and
does what it answers. A post is taken if it is laid out as a Crowdlock post
(spec/running-your-own.md, "What to post, and how to read it"), isn't too big,
and doesn't come faster than one address may send. Nothing here says a post is
true: every app checks that for itself.

A sender's internet address is held in memory only, to count its posts. It is
never written down.
"""
import hashlib
import ipaddress
import json
import os
import re
import sys
import time

RECORD, RULES = 3713, 3715
HEX64 = re.compile(r"[0-9a-f]{64}\Z")
# As the readers have them: a commitment (method/js/proposals.mjs), signed rules
# (rulebook.mjs, LARGEST_BUNDLE), a count and its pages (tally.mjs, LARGEST).
MOST_RECORD, MOST_LARGE = 8000, 200000

# For each address: POSTS at once, then POSTS_PER_SECOND; the same for bytes. The
# app posts one a second, and phones on one mobile network can share an address.
POSTS, POSTS_PER_SECOND = 600, 3
BYTES, BYTES_PER_SECOND = 100_000_000, 5000
# For one Crowdlock, or one proposal: posts dated the same second. A reader gets
# 500 at a time and can't see past a second that holds more (method/js/readback.mjs),
# so a flood dated one second would hide whatever is older. A phone giving records
# back dates up to 200 alike.
SAME_SECOND = 240
# With less of the disk free than this, take nothing but signed rules.
LEAST_FREE = float(os.environ.get("CROWDLOCK_RELAY_LEAST_FREE", "0.10"))


def why_not(event):
    """None if the post is laid out as a Crowdlock post, or why it isn't."""
    kind, tags, content = event.get("kind"), event.get("tags"), event.get("content")
    if kind not in (RECORD, RULES):
        return "this relay takes Crowdlock posts only"
    if not isinstance(content, str) or not isinstance(tags, list) or len(tags) > 12:
        return "not laid out as a Crowdlock post"
    said = {}
    for t in tags:
        if not isinstance(t, list) or len(t) != 2 or not all(isinstance(x, str) for x in t) or t[0] in said:
            return "not laid out as a Crowdlock post"
        said[t[0]] = t[1]
    # A post that removes itself on a date, or that only its author may post, is no record.
    if "expiration" in said or "-" in said:
        return "this relay keeps what it takes"
    size = len(content.encode("utf-16-le", "surrogatepass")) // 2  # as JavaScript counts
    label = said.get("t")
    is_hash = lambda name: bool(HEX64.match(said.get(name, "")))
    if kind == RECORD and label == "crowdlock-count":
        if size > MOST_LARGE:
            return "too large"
        if is_hash("h"):  # a page of a count is known by its hash
            if hashlib.sha256(content.encode("utf-8", "surrogatepass")).hexdigest() != said["h"]:
                return "not the page it says it is"
        elif not is_hash("c"):
            return "not labelled with a Crowdlock"
    elif label == "crowdlock":
        if size > (MOST_LARGE if kind == RULES else MOST_RECORD):
            return "too large"
        if not is_hash("x"):
            return "not labelled with a Crowdlock"
        if "y" in said and not is_hash("y"):
            return "not labelled with a proposal"
    else:
        return "this relay takes Crowdlock posts only"
    try:
        body = json.loads(content)
    except (ValueError, RecursionError):
        body = None
    if not isinstance(body, dict):
        return "not laid out as a Crowdlock post"
    if label == "crowdlock" and kind == RECORD and body.get("crowdlock", said["x"]) != said["x"]:
        return "labelled with another Crowdlock"
    return None


class Senders:
    """How much each address may still send. Forgets one that has been quiet."""

    def __init__(self, clock=time.monotonic):
        self.clock, self.left, self.swept = clock, {}, clock()

    @staticmethod
    def name(address):
        # A home or phone on the newer kind of address has 2^64 of them.
        try:
            ip = ipaddress.ip_address(address)
        except ValueError:
            return address
        if ip.version == 6:
            return str(ip.ipv4_mapped or ipaddress.ip_network((ip, 64), strict=False))
        return str(ip)

    def may(self, address, size):
        now, who = self.clock(), self.name(address)
        if now - self.swept > 600:
            quiet = max(POSTS / POSTS_PER_SECOND, BYTES / BYTES_PER_SECOND)
            self.left = {k: v for k, v in self.left.items() if now - v[2] < quiet}
            self.swept = now
        posts, data, at = self.left.get(who, (POSTS, BYTES, now))
        posts = min(POSTS, posts + (now - at) * POSTS_PER_SECOND)
        data = min(BYTES, data + (now - at) * BYTES_PER_SECOND)
        ok = posts >= 1 and data >= size
        self.left[who] = (posts - 1, data - size, now) if ok else (posts, data, now)
        return ok


class Seconds:
    """How many posts each Crowdlock and each proposal has for each second."""

    def __init__(self, most=300_000):
        self.seen, self.most = {}, most

    def crowded(self, event):
        said = {t[0]: t[1] for t in event["tags"]}
        keys = [(name, said[name], event.get("created_at")) for name in ("x", "y") if name in said]
        if any(self.seen.get(k, 0) >= SAME_SECOND for k in keys):
            return True
        for k in keys:
            self.seen[k] = self.seen.pop(k, 0) + 1  # put last, as the newest
        while len(self.seen) > self.most:
            del self.seen[next(iter(self.seen))]
        return False


class Disk:
    """Is the disk nearly full? Looked at once in ten seconds."""

    def __init__(self, folder, clock=time.monotonic):
        self.folder, self.clock, self.at, self.full = folder, clock, None, False

    def nearly_full(self):
        now = self.clock()
        if self.at is None or now - self.at > 10:
            s = os.statvfs(self.folder)
            self.at, self.full = now, s.f_bavail < s.f_blocks * LEAST_FREE
        return self.full


def answer(request, size, senders, seconds, disk):
    event = request["event"]
    no = why_not(event)
    if no:
        return "blocked: " + no
    if disk.nearly_full() and event["kind"] != RULES:
        return "error: this relay is full"
    if request.get("sourceType") in ("IP4", "IP6") and not senders.may(request.get("sourceInfo", ""), size):
        return "rate-limited: slow down"
    if seconds.crowded(event):
        return "rate-limited: too many posts dated this second"
    return None


def main():
    senders, seconds, disk = Senders(), Seconds(), Disk(os.environ.get("CROWDLOCK_RELAY_DATA", "."))
    for line in sys.stdin:
        request = json.loads(line)
        if request.get("type") != "new":
            continue
        no = answer(request, len(line), senders, seconds, disk)
        said = {"id": request["event"]["id"], "action": "reject", "msg": no} if no else {"id": request["event"]["id"], "action": "accept"}
        print(json.dumps(said), flush=True)


if __name__ == "__main__":
    main()
