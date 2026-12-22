// Checks rebuilding a register from its records (rebuild.mjs): the test
// Crowdlock's real register, turned into records and rebuilt, comes back the
// same; order and duplicates don't matter; forgeries are refused.
//
// Run:  node method/js/rebuild.test.mjs      (from the repo root; needs no installs)

import { readFileSync } from "node:fs";
import { recordsFromRegister, rebuildRegister, MOST_LOCKS_PER_MEMBER, MOST_UNPROVEN_PER_MEMBER, MOST_UNPROVEN } from "./rebuild.mjs";
import { lockAddress, lockLine } from "./lockrecord.mjs";
import { membershipStatement } from "./crowdlock.mjs";
import { messageHash, memberAddressForOwnerKey } from "./verify.mjs";
import { signAsync, getPublicKey } from "./vendor/noble-secp256k1.js";

const root = new URL("../../", import.meta.url);
const read = (p) => JSON.parse(readFileSync(new URL(p, root), "utf8"));
let failures = 0;
const check = (name, ok, detail = "") => { if (!ok) failures++; console.log(`${ok ? "PASS" : "FAIL"}  ${name.padEnd(66)} ${detail}`); };

const crowdlock = read("crowdlocks/kop-fund-testnet4.json");
const original = read(crowdlock.register.registrations);
const items = recordsFromRegister(original);
check("A register turns into records", items.length >= original.members.length + original.locks.length, `${items.length} records`);

const { register, refused } = rebuildRegister(items, crowdlock);
const addrs = (r) => r.members.map((m) => m.address).sort().join();
check("Rebuilt: the same members", addrs(register) === addrs(original), `${register.members.length} of ${original.members.length}`);
const versionsOf = (r) => JSON.stringify(r.members.map((m) => [m.address, m.version ?? 1, (m.also_signed ?? []).map((x) => x.version)]).sort());
check("…each with the versions it signed", versionsOf(register) === versionsOf(original));
const lockSet = (r) => r.locks.map((l) => l.address).sort().join();
check("…and the same locks, every one", lockSet(register) === lockSet(original), `${register.locks.length} of ${original.locks.length}`);
check("…with nothing refused", refused.length === 0, refused[0]?.reason ?? "");
check("…and members numbered by when they joined", register.members.every((m, i, a) => i === 0 || (a[i - 1].signed ?? "") <= (m.signed ?? "")));
const firstOriginal = original.members.find((m) => m.n === 1).address;
check("The first member is still member 1", register.members[0].address === firstOriginal);

const shuffled = [...items, ...items].sort(() => Math.random() - 0.5);
check("Records in any order, twice over: the same register", JSON.stringify(rebuildRegister(shuffled, crowdlock).register) === JSON.stringify(register));

// Forgeries
const m0 = original.members[0], m1 = original.members[1];
const fakeJoin = { record: { type: "join", address: m1.address, signature: m0.signature }, at: 1 };
const r1 = rebuildRegister([fakeJoin], crowdlock);
check("Somebody else's signature under an address is refused", r1.register.members.length === 0 && /doesn't check/.test(r1.refused[0]?.reason ?? ""));
const anyLock = original.locks[0];
const r2 = rebuildRegister([{ record: { type: "lock", ...anyLock }, at: 1 }], crowdlock);
check("A lock whose owner never signed is refused", r2.register.locks.length === 0 && /not a member/.test(r2.refused[0]?.reason ?? ""));
const memberRecords = items.filter((x) => x.record.type === "join");
const r3 = rebuildRegister([...memberRecords, { record: { type: "lock", ...anyLock, locktime: anyLock.locktime + 1 }, at: 1 }], crowdlock);
check("A lock whose terms don't make its address is refused", r3.register.locks.length === 0 && /address/.test(r3.refused[0]?.reason ?? ""));
const r4 = rebuildRegister([...memberRecords, { record: { type: "lock", ...anyLock, cosigner_pubkey: "02" + "11".repeat(32) }, at: 1 }], crowdlock);
check("A lock under somebody else's co-signer key is refused", r4.register.locks.length === 0);
const old = original.locks.find((l) => l.cosigner_pubkey !== crowdlock.cosigner_keys.at(-1));
if (old) check("A lock under a co-signer key since retired is kept", register.locks.some((l) => l.address === old.address));

// Junk: a stranger can post real-looking locks in a member's name, because a
// lock's terms are public keys and a date. (Found 21 December 2026, looking
// for the same mistake as in a proposal's pile.)
{
  const priv = Buffer.alloc(32, 5), pub = Buffer.from(getPublicKey(priv, true)).toString("hex"), me = memberAddressForOwnerKey(pub, "tb");
  const sign = async (line) => { const g = await signAsync(messageHash(line), priv); return Buffer.concat([Buffer.from([39 + g.recovery]), Buffer.from(g.toCompactRawBytes())]).toString("base64"); };
  const lock = (locktime) => { const l = { owner_pubkey: pub, cosigner_pubkey: crowdlock.cosigner_keys.at(-1), locktime }; return { type: "lock", ...l, address: lockAddress({ ownerPubkey: l.owner_pubkey, cosignerPubkey: l.cosigner_pubkey, locktime }, "tb") }; };
  const join = { record: { type: "join", address: me, signature: await sign(membershipStatement(crowdlock, crowdlock.declaration.version)) }, at: 2000 };
  const junk = Array.from({ length: MOST_LOCKS_PER_MEMBER + 50 }, (_, i) => ({ record: lock(1800000000 + i), at: 1000 + i }));
  const real = lock(1900000000);
  const signedReal = { ...real, owner_signature: await sign(lockLine(crowdlock.declaration.sha256, real)) };
  const r = rebuildRegister([join, ...junk, { record: signedReal, at: 9000 }], crowdlock).register;
  check("Hundreds of junk locks in a member's name, dated earlier, don't push out one they signed", r.locks.some((l) => l.address === real.address) && r.locks.length === MOST_UNPROVEN_PER_MEMBER + 1, `${r.locks.length} kept`);
  // What the relay inbox did until it went: a few unsigned ones looked at each
  // time, different ones each time, and one found to hold bitcoin is kept.
  const terms = { owner_pubkey: real.owner_pubkey, cosigner_pubkey: real.cosigner_pubkey, locktime: real.locktime };
  const flood = [join, ...junk, { record: real, at: 9000 }];
  check("…nor one nobody signed that this reader has seen holding bitcoin", rebuildRegister(flood, crowdlock, { proven: { locks: [terms] } }).register.locks.some((l) => l.address === real.address));
  let reached = 0;
  for (let i = 0; i < 400 && !reached; i++) if (rebuildRegister(flood, crowdlock).register.locks.some((l) => l.address === real.address)) reached = i + 1;
  check("An unsigned one nobody has seen yet is reached in the end: different ones each time", reached > 0, `after ${reached} readings`);
  check("Under the limit, every one is listed", rebuildRegister([join, ...junk.slice(0, MOST_UNPROVEN_PER_MEMBER)], crowdlock).register.locks.length === MOST_UNPROVEN_PER_MEMBER);
  // Junk naming many members at once.
  const everyone = [], people = 15;
  for (let k = 0; k < people; k++) {
    const pr = Buffer.alloc(32, 40 + k), pu = Buffer.from(getPublicKey(pr, true)).toString("hex");
    const g = await signAsync(messageHash(membershipStatement(crowdlock, crowdlock.declaration.version)), pr);
    everyone.push({ record: { type: "join", address: memberAddressForOwnerKey(pu, "tb"), signature: Buffer.concat([Buffer.from([39 + g.recovery]), Buffer.from(g.toCompactRawBytes())]).toString("base64") }, at: 1 });
    for (let i = 0; i < (k === 0 ? 1 : 60); i++) { const t = 1850000000 + i, c = crowdlock.cosigner_keys.at(-1); everyone.push({ record: { type: "lock", owner_pubkey: pu, cosigner_pubkey: c, locktime: t, address: lockAddress({ ownerPubkey: pu, cosignerPubkey: c, locktime: t }, "tb") }, at: 2 }); }
  }
  const wide = rebuildRegister(everyone, crowdlock).register;
  const quiet = memberAddressForOwnerKey(Buffer.from(getPublicKey(Buffer.alloc(32, 40), true)).toString("hex"), "tb");
  check("However many members junk names, no more than the limit is asked about", wide.members.length === people && wide.locks.length === MOST_UNPROVEN, `${wide.locks.length} listed`);
  check("…and a member it doesn't name keeps their lock", wide.locks.some((l) => l.member === quiet));
}

// Dates
const early = rebuildRegister([...items, { record: items.find((x) => x.record.type === "join" && x.record.address === m1.address).record, at: 1000 }], crowdlock);
check("The earliest copy of a record sets its date", early.register.members[0].address === m1.address && early.register.members[0].signed === "1970-01-01");

console.log(failures ? `\n${failures} FAILED` : "\nAll passed.");
process.exit(failures ? 1 : 0);
