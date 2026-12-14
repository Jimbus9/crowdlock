// Checks rebuilding a register from its records (rebuild.mjs): the test
// Crowdlock's real register, turned into records and rebuilt, comes back the
// same; order and duplicates don't matter; forgeries are refused.
//
// Run:  node method/js/rebuild.test.mjs      (from the repo root; needs no installs)

import { readFileSync } from "node:fs";
import { recordsFromRegister, rebuildRegister } from "./rebuild.mjs";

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

// Dates
const early = rebuildRegister([...items, { record: items.find((x) => x.record.type === "join" && x.record.address === m1.address).record, at: 1000 }], crowdlock);
check("The earliest copy of a record sets its date", early.register.members[0].address === m1.address && early.register.members[0].signed === "1970-01-01");

console.log(failures ? `\n${failures} FAILED` : "\nAll passed.");
process.exit(failures ? 1 : 0);
