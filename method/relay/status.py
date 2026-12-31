#!/usr/bin/env python3
"""Write /status.json: how many posts the relay holds, and how full its disk is."""
import json
import os
import subprocess
import time

OUT, DATA = "/var/www/crowdlock-relay/status.json", "/var/lib/crowdlock-relay"
posts = subprocess.run(["/usr/local/bin/strfry", "--config=/etc/crowdlock-relay.conf", "--verbosity=ERROR", "scan", "--count", "{}"],
                       stdout=subprocess.PIPE, check=True, text=True).stdout.strip()
s = os.statvfs(DATA)
with open(OUT + ".new", "w") as f:
    json.dump({"at": int(time.time()), "posts": int(posts), "disk_free_percent": round(100 * s.f_bavail / s.f_blocks)}, f)
os.chmod(OUT + ".new", 0o644)
os.replace(OUT + ".new", OUT)
