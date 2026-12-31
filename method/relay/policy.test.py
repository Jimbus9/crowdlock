"""Run: python3 method/relay/policy.test.py"""
import hashlib, json, pathlib, sys
sys.path.insert(0, str(pathlib.Path(__file__).parent))
import policy
from policy import Seconds, Senders, answer, why_not

FP, P, n = "ab" * 32, "cd" * 32, 0


def check(what, ok):
    global n
    if not ok:
        sys.exit("FAILED: " + what)
    n += 1


def post(kind=3713, tags=None, body=None, content=None):
    return {"id": "00" * 32, "kind": kind, "tags": [["x", FP], ["t", "crowdlock"]] if tags is None else tags,
            "content": json.dumps({"crowdlock": FP, "type": "join"} if body is None else body) if content is None else content}


# What is taken
check("a registration", why_not(post()) is None)
check("one that says whose it is", why_not(post(tags=[["x", FP], ["t", "crowdlock"], ["m", "bc1q" + "q" * 38]])) is None)
check("a small commitment", why_not(post(tags=[["x", FP], ["y", P], ["t", "crowdlock"]], body={"type": "commitment", "tx64": "AAAA"})) is None)
check("signed rules, large", why_not(post(3715, [["x", FP], ["t", "crowdlock"], ["revision", "4"]], content=json.dumps({"file": "a" * 150000}))) is None)
page = json.dumps({"list": [["bc1q", "x", 1]]})
name = hashlib.sha256(page.encode()).hexdigest()
check("a page of a count", why_not(post(tags=[["h", name], ["t", "crowdlock-count"]], content=page)) is None)
check("a count", why_not(post(tags=[["c", FP], ["t", "crowdlock-count"]], body={"type": "count"})) is None)

# What isn't
check("an ordinary Nostr note", why_not(post(1, [], content="hello")))
check("a request to delete", why_not(post(5, [["e", P]], content="")))
check("no label", why_not(post(tags=[["x", FP]])))
check("no Crowdlock named", why_not(post(tags=[["t", "crowdlock"]])))
check("a Crowdlock's name that isn't one", why_not(post(tags=[["x", FP + "0"], ["t", "crowdlock"]])))
check("a name with a line break after it", why_not(post(tags=[["x", FP + "\n"], ["t", "crowdlock"]])))
check("another Crowdlock inside", why_not(post(body={"crowdlock": P, "type": "join"})))
check("a record too large", why_not(post(body={"crowdlock": FP, "a": "b" * 8000})))
check("rules too large", why_not(post(3715, content=json.dumps({"a": "b" * 200001}))))
check("content that isn't JSON", why_not(post(content="buy my coin")))
check("content nested past reading", why_not(post(content="[" * 7000)))
check("content that is a list", why_not(post(content="[]")))
check("a page that isn't what its name says", why_not(post(tags=[["h", P], ["t", "crowdlock-count"]], content=page)))
check("a label given twice", why_not(post(tags=[["x", FP], ["x", P], ["t", "crowdlock"]])))
check("a post that removes itself", why_not(post(tags=[["x", FP], ["t", "crowdlock"], ["expiration", "1900000000"]])))
check("labels that aren't text", why_not(post(tags=[["x", 5], ["t", "crowdlock"]])))
check("half a letter is counted, not fallen over", why_not(post(content='"\ud800"')))

# How fast
now = [0.0]
s = Senders(lambda: now[0])
check("a burst is taken", all(s.may("192.0.2.1", 1000) for _ in range(policy.POSTS)))
check("then refused", not s.may("192.0.2.1", 1000))
check("somebody else isn't", s.may("192.0.2.2", 1000))
now[0] += 1
check("a second later, a few more", [s.may("192.0.2.1", 1000) for _ in range(4)] == [True, True, True, False])
check("one a second is never refused", all(now.__setitem__(0, now[0] + 1) or s.may("192.0.2.3", 2000) for _ in range(20000)))
check("quiet addresses are forgotten", (now.__setitem__(0, now[0] + 10 ** 6), s.may("192.0.2.9", 1), len(s.left))[2] == 1)
check("by size as well", s.may("192.0.2.4", policy.BYTES) and not s.may("192.0.2.4", 10))
check("a home's newer addresses count as one", Senders.name("2001:db8::1") == Senders.name("2001:db8::ffff:1") != Senders.name("2001:db8:0:1::1"))


# Together
class Full:
    nearly_full = staticmethod(lambda: True)


class Room:
    nearly_full = staticmethod(lambda: False)


req = lambda e, src="IP4": {"type": "new", "event": e, "sourceType": src, "sourceInfo": "192.0.2.50"}
check("room: taken", answer(req(post()), 500, Senders(), Seconds(), Room) is None)
check("full: records refused", answer(req(post()), 500, Senders(), Seconds(), Full).startswith("error: "))
check("full: signed rules still taken", answer(req(post(3715)), 500, Senders(), Seconds(), Full) is None)
quick = Senders(lambda: 0)
some = Seconds()
said = [answer(req({**post(), "created_at": i}), 500, quick, some, Room) for i in range(policy.POSTS + 1)]
check("too fast: told to slow down, in words the app knows", said[-1] == "rate-limited: slow down" and not any(said[:-1]))
s = Seconds(most=1000)
same = lambda x, y, at=5: {**post(tags=[["x", x], ["y", y], ["t", "crowdlock"]]), "created_at": at}
check("posts dated one second, up to the limit", not any(s.crowded(same(FP, P)) for _ in range(policy.SAME_SECOND)))
check("then no more", s.crowded(same(FP, P)))
check("nor under another Crowdlock's name, for that proposal", s.crowded(same(P, P)))
check("the next second is its own", not s.crowded(same(FP, P, 6)))
check("and it doesn't grow for ever", not any(s.crowded(same(FP, P, i)) for i in range(10, 5000)) and len(s.seen) <= 1000)
print(f"policy: {n} checks passed")
