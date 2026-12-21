// Crowdlocks: the list, one Crowdlock's own page with your locks in it,
// adding one by link, finding the ones that have announced themselves, and
// sharing one.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ActivityIndicator, Linking, Pressable, Share, Text, View } from "react-native";
import * as Clipboard from "expo-clipboard";
import QRCode from "react-native-qrcode-svg";
// @ts-ignore — plain module shared with the chain tests
import { waitingBalance, lockState, xpubForKey, lockRecordFor } from "../wallet/core.mjs";
// @ts-ignore — plain modules shared with the tests
import { DEFAULT_RELAYS } from "../start.mjs";
// @ts-ignore — plain module shared with the chain tests
import {
  STARTING_LIST, loadCrowdlock, membershipOf, committedTotal, COUNTING_RULE_URL, poundsPerBtc, shortBtc, locksOnRegister, submitLock, newestCosigner, keyChanges,
  historyLinkFor, coSignerRecord, openLinkFor, shareLinkFor, signedLinksFor, rankFound, matchesSearch, newVersionToSign, versionSignedBy, rulesOf, rulesChanges, rulesKept, locksSeen, markCopies, PINNED,
  DEFAULT_RELAYS as RULES_RELAYS, ANCHORS, signedCandidates, originOf, idFor,
} from "../crowdlocks.mjs";
// @ts-ignore — plain module
import { TEST_APP_URL } from "../build.mjs";
// @ts-ignore — plain module
import { postToRelays, announce, fetchAnnouncements, fetchAllSignedFiles } from "../relays.mjs";
import { loadAddedCrowdlocks, saveAddedCrowdlocks, loadSavedLocks, loadSeenKeys, saveSeenKeys, loadExpectedKeys, saveExpectedKeys, loadSeenRules, saveSeenRules, loadSeenLocks, saveSeenLocks, loadSignedFile, loadLinkedAnchor, saveLinkedAnchor } from "../storage";
import { NETWORK, IS_TEST_MONEY, chain } from "../config";
// The look (one theme file) and the shared parts every screen is built from.
import { Btn, NavRow, Warning } from "../ui/parts";
import { useMemberSince, finishedLocks, signedHere, SIGNED_WAIT_MS, signedJustNow, allLinks, useRefresh, CheckedLine, Input, walletAccount, LedgerHint, btc, when, s } from "./shared";
import type { Go, Loaded, LockTerms, LockRow } from "./shared";
import { Proposals } from "./proposals";

// ---------------------------------------------------------------------------
// Crowdlocks
// ---------------------------------------------------------------------------

const COULD_BE_COPIED = "This Crowdlock hasn't signed its rules or where it lives, so a copy of it elsewhere would look the same.";
const hostOf = (u: string) => { try { return new URL(u).host; } catch { return u; } };

export function CrowdlockList({ words, address, go }: { words: string; address: string; go: Go }) {
  const [items, setItems] = useState<Loaded[] | null>(null);
  const [totals, setTotals] = useState<Record<string, { sats: bigint; members: number }>>({});
  const [tick, setTick] = useState(0);
  useRefresh(() => setTick((n) => n + 1));
  useEffect(() => {
    let live = true;
    allLinks().then((links) => Promise.all(links.map((u) => loadCrowdlock(u)))).then((r) => {
      if (!live) return;
      setItems(r);
      for (const c of r) {
        if (c.ok && c.crowdlock.network === NETWORK) {
          committedTotal(c).then((t) => { if (live) setTotals((old) => ({ ...old, [c.url]: t })); }).catch(() => {});
        }
      }
    });
    return () => { live = false; };
  }, [tick]);

  if (!items) return <ActivityIndicator style={{ marginVertical: 16 }} />;
  const here = items.filter((c) => c.ok && c.crowdlock.network === NETWORK) as Extract<Loaded, { ok: true }>[];
  // A Crowdlock on the other kind of money (test in the real app, real in the
  // test app) isn't listed at all: each app shows only its own kind.
  const broken = items.filter((c) => !c.ok) as Extract<Loaded, { ok: false }>[];

  return (
    <View>
      {here.map((c) => {
        const m = membershipOf(c.register, address);
        return (
          <Pressable key={c.url} style={s.card} onPress={() => go({ name: "crowdlock", words, url: c.url })}>
            <Text style={s.cardTitle}>{c.crowdlock.name}</Text>
            <Text style={s.note}>{totals[c.url]
              ? `${btc(totals[c.url].sats)} locked · ${totals[c.url].members} member${totals[c.url].members === 1 ? "" : "s"} with a lock that counts`
              : "Counting what is locked…"}</Text>
            <Text style={m ? s.good : s.link}>{m ? "You're a member" : "Read the declaration and join →"}</Text>
          </Pressable>
        );
      })}
      {broken.map((c) => (
        <View key={c.url} style={s.card}>
          <Text style={s.error}>This Crowdlock failed its checks: {c.url}</Text>
          <Text style={s.note}>{c.problems[0]}</Text>
        </View>
      ))}
    </View>
  );
}

export function CrowdlockScreen({ words, url, go }: { words: string; url: string; go: Go }) {
  const account = useMemo(() => walletAccount(words), [words]);
  const [c, setC] = useState<Loaded | null>(null);
  const [total, setTotal] = useState<{ sats: bigint; locks: number; members: number } | null>(null);
  const [showText, setShowText] = useState(false);
  const [showDetails, setShowDetails] = useState(false);
  const [gbp, setGbp] = useState<number | null>(null);
  const [keyChange, setKeyChange] = useState<{ added: string[]; removed: string[] } | null>(null);
  const [record, setRecord] = useState<{ releases: any[]; unreadable: number; gone?: number; rewritten?: boolean } | null>(null);
  const [ruleChange, setRuleChange] = useState<string[] | null>(null);

  const load = useCallback(async () => {
    const loaded: Loaded = await loadCrowdlock(url);
    setC(loaded);
    if (loaded.ok) {
      // Has anyone changed its co-signer keys since this phone last looked?
      const keys: string[] = loaded.crowdlock.cosigner_keys ?? [];
      const seen = await loadSeenKeys(url);
      const expected = await loadExpectedKeys(url);
      const ch = keyChanges(seen, keys, expected);
      if (seen === null) await saveSeenKeys(url, keys).catch(() => {});
      else if (!ch.changed && keys.length !== seen.length) {
        // A key this phone added has now reached the website: it's seen.
        await saveSeenKeys(url, keys).catch(() => {});
        const x = new Set(keys.map((k) => k.slice(2)));
        await saveExpectedKeys(url, expected.filter((k) => !x.has(k.slice(2)))).catch(() => {});
      }
      setKeyChange(ch.changed ? { added: ch.added, removed: ch.removed } : null);
      // And its destination rules: attestors, their number, the waiting
      // period, and the destinations list itself. The list growing at its end
      // is how it is meant to change, and is simply remembered.
      const rules = rulesOf(loaded);
      const seenRules = await loadSeenRules(url);
      const rch = rulesChanges(seenRules, rules);
      if (!rch.changed) await saveSeenRules(url, rulesKept(seenRules, rules)).catch(() => {});
      setRuleChange(rch.changed ? rch.notes : null);
      // One after the other, not both at once: each asks the explorer about every
      // lock on the register, and a phone only keeps a few questions open at a time.
      // The record covers every lock this phone has seen on the register,
      // not only those listed today: one taken off it is still checked.
      const remembered = await loadSeenLocks(url);
      await saveSeenLocks(url, locksSeen(loaded, remembered)).catch(() => {});
      committedTotal(loaded).then(setTotal).catch(() => setTotal(null))
        .then(() => coSignerRecord(loaded, globalThis.fetch, Math.floor(Date.now() / 1000), { remembered })).then(setRecord).catch(() => setRecord(null));
      poundsPerBtc(loaded.crowdlock).then(setGbp);
    }
  }, [url]);
  useEffect(() => { load(); }, [load]);
  useRefresh(load);

  // While a signature is waiting for the register, look again every 45 seconds.
  useEffect(() => {
    if (!signedHere[url] || Date.now() - signedHere[url] > SIGNED_WAIT_MS) return;
    if (c && c.ok && membershipOf(c.register, account.address)) return;
    const t = setInterval(load, 45000);
    return () => clearInterval(t);
  }, [url, c, load, account.address]);

  // Every hook before any early return: React needs the same ones on every render.
  const isMember = !!(c && c.ok && membershipOf(c.register, account.address));
  const since = useMemberSince(c && c.ok ? c : null, isMember ? account.address : null);

  if (!c) return <ActivityIndicator style={{ marginTop: 60 }} />;
  if (!c.ok) return (
    <View>
      <Text style={s.h1}>This Crowdlock failed its checks</Text>
      <Text style={s.p}>So the app will not show it or let you sign anything for it.</Text>
      {c.problems.map((p, i) => <Text key={i} style={s.error}>{p}</Text>)}
    </View>
  );

  const me = membershipOf(c.register, account.address);
  const here = c.crowdlock.network === NETWORK;
  // Signed on this phone a short while ago, and the register hasn't caught up.
  const waitingToJoin = !me && !!signedHere[url] && Date.now() - signedHere[url] < SIGNED_WAIT_MS;
  const toSign = here && !signedJustNow(c, account.address) ? newVersionToSign(c, account.address) : null;
  const mine = me ? versionSignedBy(c, me) : null;
  // Where it lives, if its keys have signed that or this app knows it.
  const lives: string | null = c.crowdlock.home?.url ?? (PINNED as Record<string, string>)[c.crowdlock.declaration?.sha256] ?? null;
  // Signed rules have no account behind them; an unsigned file on GitHub shows who changed it.
  const history = c.signed ? null : historyLinkFor(c.url);

  return (
    <View>
      {!me && here && !waitingToJoin && <Text style={s.kick}>Step 1 of 6: Understand</Text>}
      <Text style={s.h1}>{c.crowdlock.name}</Text>
      {c.crowdlock.about && <Text style={s.p}>{c.crowdlock.about}</Text>}
      {/* A copy, or a Crowdlock that can't prove which one it is, says so to everyone; the rest is under Details. */}
      {(c as any).cameFrom && lives && <Text style={s.note}>You opened a copy at {hostOf((c as any).cameFrom)}; this is the real one, at {hostOf(lives)}.</Text>}
      {!me && !c.signed && !lives && <Text style={s.note}>{COULD_BE_COPIED}</Text>}
      {!me && c.crowdlock.disclaimer && <Text style={s.note}>{c.crowdlock.disclaimer}</Text>}

      {keyChange && <View style={s.panel}>
        <Text style={s.error}>This Crowdlock's co-signer keys have changed since you last looked.</Text>
        {keyChange.added.map((k) => <Text key={k} style={s.note}>Added: {k.slice(0, 10)}…{k.slice(-8)}{k === newestCosigner(c.crowdlock) ? " — new locks would use this one" : ""}</Text>)}
        {keyChange.removed.map((k) => <Text key={k} style={s.note}>Removed: {k.slice(0, 10)}…{k.slice(-8)} — locks naming it no longer count</Text>)}
        <Text style={s.note}>Founders add keys for good reasons, but a co-signer decides which purchases go ahead, so a key you don't recognise matters. Check with the founder that it was them.{history ? " Every change is public, with the name of the account that made it." : " The change is signed by its co-signer key."}</Text>
        {history && <Btn label="See who changed it" kind="second" onPress={() => Linking.openURL(history)} />}
        <Text style={s.note}>New locks are paused on this phone until you've looked. Taking money home isn't affected.</Text>
        <Btn label="I've checked — carry on" onPress={async () => { await saveSeenKeys(url, c.crowdlock.cosigner_keys ?? []).catch(() => {}); setKeyChange(null); }} />
      </View>}

      {ruleChange && <View style={s.panel}>
        <Text style={s.error}>Who approves where this Crowdlock's money may go has changed since you last looked.</Text>
        {ruleChange.map((n) => <Text key={n} style={s.note}>{n}</Text>)}
        <Text style={s.note}>These are the rules that stop committed money being paid to an address somebody slipped in. Check with the founder that the change was theirs, and why.{history ? " Every change is public, with the name of the account that made it." : " The change is signed by its co-signer key."}</Text>
        {history && <Btn label="See who changed it" kind="second" onPress={() => Linking.openURL(history)} />}
        <Text style={s.note}>Committing to a purchase, and co-signing one, are paused on this phone until you've looked. Locking and taking money home aren't affected.</Text>
        <Btn label="I've checked — carry on" onPress={async () => { await saveSeenRules(url, rulesOf(c)).catch(() => {}); setRuleChange(null); }} />
      </View>}

      {toSign && <Warning level="know" title="This Crowdlock's declaration has a new version">
        <Text style={s.p}>Why: {toSign.current.reason}</Text>
        <Text style={s.note}>Doing nothing changes nothing about your money: your locks still count, and your signature still stands for the version you signed. Signing the new version lets you back purchases proposed under it.</Text>
        <Btn label="Read what changed" onPress={() => go({ name: "sign", words, url })} />
      </Warning>}

      {record && record.releases.length > 0 && <View style={s.panel}>
        <Text style={s.error}>The co-signer has released {record.releases.length === 1 ? "a lock" : `${record.releases.length} locks`} early.</Text>
        <Text style={s.note}>A lock can only open before its date with the co-signer's signature, and the co-signer is meant to sign only for a purchase. {record.releases.length === 1 ? "This one wasn't" : "These weren't"} — some of the money went somewhere other than a listed destination or back into a lock. The chain records it, so it can't be hidden.</Text>
        {record.releases.map((r) => <Text key={r.txid + r.address} style={s.note}>• {btc(BigInt(r.sats))} on {new Date(r.at * 1000).toISOString().slice(0, 10)}{r.confirmed ? "" : " (not yet in a block)"}, co-signer {String(r.cosigner ?? "?").slice(0, 10)}…, money went to {String(r.paidTo ?? "?").slice(0, 12)}…</Text>)}
        <Text style={s.note}>Ask the founder why. A co-signer who signs early releases makes the locked total untrustworthy.</Text>
      </View>}

      {record && (record.gone ?? 0) > 0 && <Text style={s.error}>{record.gone === 1 ? "A lock this phone saw on the register is" : `${record.gone} locks this phone saw on the register are`} no longer on it as {record.gone === 1 ? "it was" : "they were"}. Nothing is ever meant to be taken off a register or changed. This phone still checks {record.gone === 1 ? "it" : "them"} for early releases. Ask the founder why.</Text>}
      {record && record.rewritten && !((record.gone ?? 0) > 0) && <Text style={s.error}>The register no longer matches what this phone saw before: a lock's record has been removed or changed, further back than this phone can name. Nothing is ever meant to be taken off a register or changed. Ask the founder why.</Text>}

      <View style={s.panel}>
        <Text style={s.big}>{total ? btc(total.sats) : "…"}</Text>
        <Text style={s.note}>locked and counted{total ? ` · ${total.members} member${total.members === 1 ? "" : "s"} with a lock that counts` : ""}</Text>
      </View>

      {me && <Text style={[s.good, { fontSize: 18, marginTop: 8 }]}>You're a member. {since ?? ""}</Text>}
      {!me && !here && <Text style={s.note}>This Crowdlock uses a different network from this app.</Text>}
      {waitingToJoin && <View style={s.panel}>
        <Text style={[s.p, s.bold]}>You've signed. Waiting for the register.</Text>
        <Text style={s.note}>Your signature has been sent. The register adds new members every few minutes (up to an hour for a Crowdlock that has only just been started). This page checks again by itself; you can also pull down. You don't need to sign again.</Text>
        <ActivityIndicator style={{ marginTop: 8 }} />
      </View>}
      {!me && here && !waitingToJoin && <>
        <Warning level="know" title="This is not an investment">
          There is no return, no dividend and no payout, now or ever. If you hope to make money here, do not take part.
        </Warning>
        <Text style={s.p}>If it fails, every lock still comes home on its date, because the money never went anywhere else. There is no pot to lose.</Text>
        <Text style={s.h2}>The declaration</Text>
        <Text style={s.note}>These are the words you would sign. Read them first.</Text>
        {showText
          ? <Text style={s.declaration}>{c.declarationText}</Text>
          : <Btn kind="second" label="Read it in full" onPress={() => setShowText(true)} />}
        <Btn label="Go on to sign" onPress={() => go({ name: "sign", words, url })} />
      </>}

      {me && here && <MyLocks account={account} c={c} paused={!!keyChange} onLock={() => go({ name: "lock", words, url })} onHome={(address, again) => go({ name: "takeHome", words, url, address, again })} onAll={() => go({ name: "allLocks", words, url })} />}

      {here && <Proposals c={c} account={account} onOpen={(hash) => go({ name: "proposal", words, url, hash })} onAll={() => go({ name: "allProposals", words, url })} />}

      <Text style={s.h2}>More about this Crowdlock</Text>
      {me && (showText
        ? <><Text style={s.label}>The declaration you signed{c.versions.length > 1 && mine ? ` (version ${mine.version})` : ""}</Text><Text style={s.declaration}>{mine?.text ?? c.declarationText}</Text></>
        : <NavRow title="The declaration" sub={c.versions.length > 1 && mine ? `The words you signed: version ${mine.version}` : "The words you signed"} onPress={() => setShowText(true)} />)}
      {!showDetails
        ? <NavRow title="Details and checks" sub="What counts, what this phone checked, and the co-signer's record" onPress={() => setShowDetails(true)} />
        : <View style={s.panel}>
            <Text style={s.label}>Checked on this phone</Text>
            <Text style={s.good}>The declaration matches its fingerprint and the register agrees.</Text>
            <Text style={s.note}>{c.signed ? `Its rules are signed by its co-signer key (revision ${c.signed.revision}), so a copy found anywhere is checked against that key and it needs no website.` : lives ? `Lives at ${hostOf(lives)}, ${c.crowdlock.home ? "signed by its co-signer keys" : "as this app knows"}.` : COULD_BE_COPIED}</Text>
            <Text style={s.label}>The co-signer's record</Text>
            <Text style={s.note}>{!record ? "Not checked yet."
              : record.releases.length > 0 ? "It has released locks early: see the notice at the top of this page."
              : record.unreadable ? `Couldn't check every lock. ${record.unreadable} lock${record.unreadable === 1 ? "" : "s"} couldn't be read in full, so this phone can't say there were no early releases.`
              : record.rewritten ? "No early release found among the locks this phone can still check. The register has been rewritten since this phone first saw it, so it can't say there were none."
              : (c.register.locks ?? []).length === 0 && !((record.gone ?? 0) > 0) ? "No locks yet, so nothing to check." : "No early releases."}</Text>
            <Text style={s.label}>What counts</Text>
            <Text style={s.note}>A lock counts from {shortBtc(c.crowdlock.minimum_counted_lock_sats)}{gbp ? ` (about £${Math.round(Number(c.crowdlock.minimum_counted_lock_sats) / 1e8 * gbp)} today)` : ""}. A smaller lock is still yours and still locked. It just isn't added to the total.</Text>
            <Btn kind="link" label="Why there is a minimum" onPress={() => Linking.openURL(COUNTING_RULE_URL)} />
            {c.crowdlock.disclaimer && <Text style={s.note}>{c.crowdlock.disclaimer}</Text>}
          </View>}
      <NavRow title="Share it" sub="A link or a code that opens it in someone's app" onPress={() => go({ name: "share", words, url })} />
      {here && <NavRow title="Look after it" sub="For its founder and co-signer" onPress={() => go({ name: "lookAfter", words, url })} />}

      <CheckedLine />
    </View>
  );
}

// ---------------------------------------------------------------------------
// Locking
//
// On each Crowdlock's own page, not on Home: the waiting balance belongs to no
// Crowdlock until the fan picks one (James, 29 October). Progress towards THIS
// Crowdlock's minimum shows here, and becomes the lock button once past it.
// ---------------------------------------------------------------------------

function MyLocks({ account, c, onLock, onHome, onAll, all = false, paused = false }: { account: any; c: Extract<Loaded, { ok: true }>; onLock: () => void; onHome: (address: string, again?: boolean) => void; onAll?: () => void; all?: boolean; paused?: boolean }) {
  // New locks name the newest key; older ones stay listed for the locks that name them.
  const cosigner: string | undefined = newestCosigner(c.crowdlock);
  // A Ledger can't take home a lock whose co-signer xpub it was never given.
  const noLedgerXpub = account.kind === "ledger" && !!cosigner && !xpubForKey(c.crowdlock, cosigner);
  const minimum = BigInt(c.crowdlock.minimum_counted_lock_sats);
  const [waiting, setWaiting] = useState<{ confirmed: bigint; arriving: bigint } | null>(null);
  const [rows, setRows] = useState<LockRow[] | null>(null);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const viaRelays = Array.isArray(c.crowdlock.relays);
  // Locks already posted to the relays while this page is open, so opening it
  // again does not post them again and again. The inbox ignores repeats anyway.
  const posted = useRef(new Set<string>());

  /** Put a lock on the register: through the relays if the Crowdlock names them, else its lock endpoint. */
  const publish = useCallback(async (l: LockTerms): Promise<{ ok: boolean; note: string }> => {
    const terms = { ownerPubkey: account.publicKey, ...l };
    if (viaRelays) {
      if (posted.current.has(l.address)) return { ok: true, note: "Sent. It will be on the register within a few minutes." };
      const p = await postToRelays(c.crowdlock, lockRecordFor(account, c.crowdlock, { cosigner_pubkey: l.cosignerPubkey, locktime: l.locktime, address: l.address }));
      if (p.ok) posted.current.add(l.address);
      return p.ok
        ? { ok: true, note: "Sent. It will be on the register within a few minutes." }
        : { ok: false, note: "Not on the register yet: it couldn't be sent just now. It will be tried again when you open this page." };
    }
    const r = await submitLock(c.crowdlock, terms);
    return r.ok ? { ok: true, note: "Sent to the register just now — it appears within a minute." } : { ok: false, note: `Not on the register yet: ${r.error}` };
  }, [account.publicKey, c, viaRelays]);

  const refresh = useCallback(async () => {
    try {
      setWaiting(await waitingBalance(chain, account.address));
      const medianTime = await chain.medianTime();
      const onReg = locksOnRegister(c.register, account.address, c.crowdlock) as LockTerms[];
      const saved = (await loadSavedLocks()).filter((l) => l.crowdlock === c.url);
      const all: LockTerms[] = [...onReg];
      for (const l of saved) if (!all.some((x) => x.address === l.address)) all.push(l);
      const out: LockRow[] = [];
      for (const l of all) {
        const st = await lockState({ chain, lock: l, medianTime, finished: finishedLocks });
        const row: LockRow = { ...l, ...st, onRegister: onReg.some((x) => x.address === l.address) };
        // A lock with confirmed money that the register does not have yet is
        // sent to it now, every time this page opens, until it is taken.
        if (!row.onRegister && st.confirmed > 0n) {
          const p = await publish(l);
          row.note = p.note;
        }
        out.push(row);
      }
      out.sort((a, b) => a.locktime - b.locktime);
      setRows(out);
    } catch (e: any) {
      setMessage({ ok: false, text: `Could not read your money: ${e.message ?? e}` });
      setWaiting((w) => w ?? { confirmed: 0n, arriving: 0n, failed: true } as any);
      setRows((r) => r ?? []);
    }
  }, [account.address, c, publish]);
  useEffect(() => { refresh(); }, [refresh]);

  if (!cosigner) return (
    <View>
      <Text style={s.h2}>Your locks</Text>
      <Text style={s.p}>This Crowdlock hasn't published its co-signer key yet, so nothing can be locked for it yet. Your waiting money stays yours in the meantime. </Text>
    </View>
  );

  const ready = waiting !== null && waiting.confirmed >= minimum && waiting.confirmed > 0n;

  // The Crowdlock's page lists only locks that hold money. Ones taken home, or
  // never paid into, are history: they sit behind one row, on a page of their own.
  const live = (r: LockRow) => r.state === "locked" || r.state === "arriving" || r.state === "lapsed";
  const shown = rows === null ? null : all ? rows : rows.filter(live);
  const past = rows === null ? 0 : rows.filter((r) => !live(r)).length;

  return (
    <View>
      <Text style={all ? s.h1 : s.h2}>{all ? "All your locks" : "Your locks"}</Text>
      <LedgerHint account={account} />
      {account.kind === "ledger" && !xpubForKey(c.crowdlock, cosigner) && <Text style={s.error}>This Crowdlock's co-signer hasn't published the xpub a Ledger needs, so a Ledger can't lock here yet: it couldn't take the lock home. Ask its founder to add it.</Text>}

      {all ? null : waiting === null ? <ActivityIndicator /> : (waiting as any).failed ? null : ready ? (
        <View style={s.panel}>
          <Text style={s.p}><Text style={s.bold}>{btc(waiting.confirmed)}</Text> is waiting, enough for a lock that counts.</Text>
          {paused && <Text style={s.note}>New locks are paused until you've looked at the changed co-signer keys above.</Text>}
          <Btn label="Lock my bitcoin" disabled={paused || noLedgerXpub} onPress={onLock} />
        </View>
      ) : (
        <Text style={s.p}>
          {waiting.confirmed === 0n
            ? `Nothing waiting yet. Add money in My bitcoin; once ${shortBtc(c.crowdlock.minimum_counted_lock_sats)} is waiting, you can lock it here.`
            : `${btc(waiting.confirmed)} waiting. ${btc(minimum - waiting.confirmed)} more and you can lock it.`}
        </Text>
      )}
      {!all && waiting && waiting.arriving > 0n && <Text style={s.note}>+ {btc(waiting.arriving)} arriving — it can be locked once it confirms.</Text>}
      {message && <Text style={message.ok ? s.good : s.error}>{message.text}</Text>}

      {all && rows !== null && rows.length === 0 && <Text style={s.note}>You have no locks in this Crowdlock yet.</Text>}
      {shown === null ? null : shown.map((r) => (
        <View key={r.address} style={s.card}>
          <Text style={s.cardTitle}>{r.state === "withdrawn" || r.state === "empty" ? "" : `${btc(r.confirmed > 0n ? r.confirmed : r.arriving)} · `}{STATE[r.state] ?? r.state}</Text>
          <Text style={s.note}>
            {r.state === "lapsed" || r.state === "withdrawn" ? "Unlocked" : "Unlocks"} {when(r.locktime)}
            {r.state === "locked" && r.confirmed < minimum ? " · below the minimum, so not counted" : ""}
            {r.state === "locked" && r.locktime * 1000 < Date.now() ? " · date reached; the network's clock catches up within about an hour" : ""}
          </Text>
          {r.confirmed > 0n && <Text style={r.onRegister ? s.good : s.note}>{r.note ?? (r.onRegister ? "On the register" : "Goes on the register once it confirms")}</Text>}
          {r.state === "arriving" && <Text style={s.note}>Goes on the register once it confirms.</Text>}
          {all && <Text style={[s.mono, { fontSize: 12 }]} selectable>{r.address}</Text>}
          {r.state === "lapsed" && <>
            <Btn label="Take it home" onPress={() => onHome(r.address)} />
            <Btn label="Lock it again" kind="second" disabled={paused || noLedgerXpub} onPress={() => onHome(r.address, true)} />
          </>}
        </View>
      ))}
      {!all && onAll && rows !== null && rows.length > 0 && (
        <NavRow title="All your locks" sub={past > 0 ? `${rows.length} in all, ${past} already taken home. With each lock's address.` : "With each lock's address"} onPress={onAll} />
      )}
    </View>
  );
}

const STATE: Record<string, string> = {
  empty: "waiting for money",
  arriving: "arriving",
  locked: "locked",
  lapsed: "ready to take home",
  withdrawn: "taken home",
};

/** Every lock, or every proposal, of one Crowdlock: the full list its page keeps short. */
export function AllOf({ what, words, url, go }: { what: "locks" | "proposals"; words: string; url: string; go: Go }) {
  const account = useMemo(() => walletAccount(words), [words]);
  const [c, setC] = useState<Loaded | null>(null);
  const load = useCallback(async () => { setC(await loadCrowdlock(url)); }, [url]);
  useEffect(() => { load(); }, [load]);
  if (!c) return <ActivityIndicator style={{ marginTop: 60 }} />;
  if (!c.ok) return <Text style={s.error}>This Crowdlock failed its checks.</Text>;
  return (
    <View>
      <Text style={s.kick}>{c.crowdlock.name}</Text>
      {what === "locks"
        ? <MyLocks all account={account} c={c} onLock={() => go({ name: "lock", words, url })} onHome={(address, again) => go({ name: "takeHome", words, url, address, again })} />
        : <Proposals all c={c} account={account} onOpen={(hash) => go({ name: "proposal", words, url, hash })} />}
    </View>
  );
}

export function ShareScreen({ url }: { url: string }) {
  const [c, setC] = useState<Loaded | null>(null);
  useEffect(() => { loadCrowdlock(url).then(setC); }, [url]);
  if (!c) return <ActivityIndicator style={{ marginTop: 60 }} />;
  if (!c.ok) return <Text style={s.error}>This Crowdlock failed its checks, so it can't be shared from here.</Text>;
  // Signed rules: a link that needs no website.
  const links = c.signed ? signedLinksFor(c.crowdlock.declaration.sha256, c.signed.signer) : null;
  return (
    <View>
      <Text style={s.h1}>Share {c.crowdlock.name}</Text>
      <Text style={s.p}>Anyone with the app can point their phone's camera at this code to open it.</Text>
      <View style={s.qr}><QRCode value={links ? links.app : openLinkFor(c.url)} size={200} /></View>
      {links && <Text style={s.note}>The link carries this Crowdlock's fingerprint and its co-signer's public key, so it opens with no website: the app finds the signed rules on the relays and checks them against that key. The key is public already. It can't sign anything.</Text>}
      <Btn label="Share a link" onPress={() => Share.share({
        message: `${c.crowdlock.name} — a Crowdlock. Nobody pools money, and nobody gets anything financial back. Have a look: ${links ? links.web : shareLinkFor(c)}`,
      })} />
    </View>
  );
}

/** In the app for real bitcoin: where to get the test app, for practising. */
export function TestApp() {
  const [copied, setCopied] = useState(false);
  return (
    <View>
      <Text style={s.note}>The test app is a separate app with its own wallet. It uses test bitcoin, which has no value, so nothing in it can touch real money.</Text>
      <Btn kind="second" label={copied ? "Copied. Paste it into your browser" : "Copy the link to the test app"} onPress={async () => { await Clipboard.setStringAsync(TEST_APP_URL); setCopied(true); }} />
    </View>
  );
}

export function AddCrowdlock({ words, go, link: given }: { words: string; go: Go; link?: string }) {
  const [link, setLink] = useState(given ?? "");
  const [busy, setBusy] = useState(false);
  const [problems, setProblems] = useState<string[] | null>(null);
  const [other, setOther] = useState<string | null>(null);   // it belongs to the other app

  // Opened from a QR code or a web page: check it straight away.
  useEffect(() => { if (given) add(given); }, [given]);

  const add = async (which: string = link) => {
    setBusy(true); setProblems(null); setOther(null);
    const loaded: Loaded = await loadCrowdlock(which);
    setBusy(false);
    if (!loaded.ok) { setProblems(loaded.problems); return; }
    if (loaded.crowdlock.network !== NETWORK) {
      setOther(IS_TEST_MONEY
        ? `${loaded.crowdlock.name} uses real bitcoin. It opens in the Crowdlock app for real bitcoin, not in this test app.`
        : `${loaded.crowdlock.name} is a test Crowdlock, for practising with test money. It opens in the Crowdlock test app, not in this one. Nothing is wrong with the link.`);
      return;
    }
    const added = await loadAddedCrowdlocks();
    if (!added.includes(loaded.url) && !STARTING_LIST.includes(loaded.url)) await saveAddedCrowdlocks([...added, loaded.url]);
    go({ name: "crowdlock", words, url: loaded.url });
  };

  return (
    <View>
      <Text style={s.h1}>Add a Crowdlock</Text>
      <Text style={s.p}>Paste the link to a Crowdlock's file. It is checked on this phone before it is added.</Text>
      <Input style={s.input} autoCapitalize="none" autoCorrect={false} placeholder="https://…/crowdlocks/name.json" value={link} onChangeText={(t) => { setLink(t); setProblems(null); }} />
      {problems && <><Text style={s.error}>It failed its checks, so it wasn't added:</Text>{problems.map((p, i) => <Text key={i} style={s.error}>{p}</Text>)}</>}
      {other && <View style={s.panel}>
        <Text style={[s.p, s.bold]}>This one opens in the other Crowdlock app</Text>
        <Text style={s.p}>{other}</Text>
        {!IS_TEST_MONEY && <TestApp />}
      </View>}
      <Btn label={busy ? "Checking…" : "Check and add"} disabled={busy || !link} onPress={() => add()} />
      <Text style={s.note}>Someone showing you a Crowdlock's QR code? Point your phone's own camera at it — it opens here by itself.</Text>
    </View>
  );
}

// ---------------------------------------------------------------------------
// Finding Crowdlocks
//
// Read from public relays — no directory, nobody to approve a listing: the
// signed rules every Crowdlock posts there, and the older announcements
// pointing at a website's file. Every Crowdlock found is loaded and checked
// like any other before it is shown, and the list is ranked by committed
// bitcoin, which nobody can fake by posting.
// ---------------------------------------------------------------------------

type Found = { url: string; name: string; about: string; sats: bigint; members: number; declaration: string; cosigners: string[]; copyOf?: string; outranked?: boolean; sharesWith?: string; unread?: boolean; signedBy?: { fingerprint: string; anchor: string }; inList?: boolean };

export function FindCrowdlocks({ words, go }: { words: string; go: Go }) {
  const [found, setFound] = useState<Found[] | null>(null);
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState("Asking the relays…");
  const [tick, setTick] = useState(0);
  useRefresh(() => setTick((n) => n + 1));

  useEffect(() => {
    let live = true;
    (async () => {
      const mine: string[] = await allLinks();
      const [announcedAll, bundles] = await Promise.all([
        fetchAnnouncements(DEFAULT_RELAYS).catch(() => []),
        fetchAllSignedFiles([...new Set([...RULES_RELAYS, ...DEFAULT_RELAYS])]).catch(() => []),
      ]);
      const announced = (announcedAll as any[]).filter((a: any) => a.network === NETWORK).slice(0, 40);
      const candidates = signedCandidates(bundles, NETWORK as any).slice(0, 60);
      if (!live) return;
      const count = announced.length + candidates.length;
      setStatus(count ? `Checking ${count} Crowdlock${count === 1 ? "" : "s"} found on the relays…` : "");
      const results: Found[] = [];
      const totalOf = async (c: any) => {
        // A total that couldn't be read is said, not shown as nothing.
        try { return { ...(await committedTotal(c)), unread: false }; } catch { return { sats: 0n, members: 0, unread: true }; }
      };
      // Older Crowdlocks, announced with their website's file link.
      const signedOnSite: { fingerprint: string; signer: string }[] = [];
      await Promise.all(announced.map(async (a: any) => {
        const c: Loaded = await loadCrowdlock(a.url);
        if (!c.ok || c.crowdlock.network !== NETWORK) return;   // fails its checks: never shown
        if (c.signed) signedOnSite.push({ fingerprint: c.crowdlock.declaration.sha256, signer: String(c.signed.signer).toLowerCase() });
        const t = await totalOf(c);
        results.push({ url: c.url, name: c.crowdlock.name, about: c.crowdlock.about ?? "", sats: t.sats, members: t.members, declaration: c.crowdlock.declaration.sha256, cosigners: c.crowdlock.cosigner_keys ?? [], unread: t.unread, inList: mine.includes(c.url) });
      }));
      // Crowdlocks from their signed rules: those with no website, and any
      // other not already listed from its website. Looked at only: nothing
      // is kept on this phone until one is opened.
      const trustedSigned: string[] = [];
      await Promise.all(candidates.map(async (cand: any) => {
        if (signedOnSite.some((x) => x.fingerprint === cand.fingerprint && x.signer === String(cand.signer).toLowerCase())) return;
        const c: Loaded = await loadCrowdlock(idFor(cand.fingerprint), undefined, { anchor: cand.anchor, bundles: cand.bundles, peek: true });
        if (!c.ok || c.crowdlock.network !== NETWORK) return;
        const link = signedLinksFor(cand.fingerprint, cand.anchor).app;
        // Believed: the key the app ships with, or the one this phone already follows.
        let stored: any = null, linked: string | null = null;
        try { stored = await loadSignedFile(cand.fingerprint); } catch {}
        try { linked = await loadLinkedAnchor(cand.fingerprint); } catch {}
        const own = (ANCHORS as Record<string, string>)[cand.fingerprint] === cand.anchor || (stored && originOf(stored) === cand.anchor) || linked === cand.anchor;
        if (own) trustedSigned.push(link);
        const t = await totalOf(c);
        results.push({ url: link, name: c.crowdlock.name, about: c.crowdlock.about ?? "", sats: t.sats, members: t.members, declaration: c.crowdlock.declaration.sha256, cosigners: c.crowdlock.cosigner_keys ?? [], unread: t.unread,
          signedBy: { fingerprint: cand.fingerprint, anchor: cand.anchor }, inList: !!own && mine.includes(idFor(cand.fingerprint)) });
      }));
      // A lock counts for whichever file names its co-signer key, so a copy
      // of a Crowdlock's file would show that Crowdlock's money as its own.
      // One the app ships with, or the person already has, is believed over
      // one that is merely found; among the rest, the most bitcoin.
      const trusted = [...STARTING_LIST, ...mine, ...trustedSigned];
      if (live) { setFound(rankFound(markCopies(results, trusted))); setStatus(""); }
    })().catch(() => { if (live) { setFound([]); setStatus("Couldn't reach the relays — check your connection, or turn off any VPN."); } });
    return () => { live = false; };
  }, [tick]);

  const open = async (f: Found) => {
    let url = f.url;
    if (f.signedBy) {
      // Opening one found from its rules is like opening its link: this phone follows that key from now on.
      await saveLinkedAnchor(f.signedBy.fingerprint, f.signedBy.anchor);
      url = idFor(f.signedBy.fingerprint);
    }
    const added = await loadAddedCrowdlocks();
    if (!added.includes(url) && !STARTING_LIST.includes(url)) await saveAddedCrowdlocks([...added, url]);
    go({ name: "crowdlock", words, url });
  };

  const shown = (found ?? []).filter((f) => matchesSearch(f, query));
  return (
    <View>
      <Text style={s.h1}>Find Crowdlocks</Text>
      <Text style={s.p}>Crowdlocks found on the public relays, ranked by the bitcoin actually locked in them. Anyone can post one. Locked bitcoin can't be made up, and anything that fails its checks isn't shown. Where two share a declaration or co-signer key, the one with the most bitcoin locked is believed and the other is marked as a copy.</Text>
      <Input style={s.input} placeholder="Search by name or purpose" value={query} onChangeText={setQuery} autoCorrect={false} />
      {status ? <Text style={s.note}>{status}</Text> : null}
      {found === null && <ActivityIndicator style={{ marginVertical: 16 }} />}
      {found !== null && shown.length === 0 && !status && <Text style={s.note}>{query ? "Nothing matches that." : "None found yet."}</Text>}
      {shown.map((f) => (
        <Pressable key={f.url} style={s.card} onPress={() => open(f)}>
          <Text style={s.cardTitle}>{f.name}</Text>
          {f.about ? <Text style={s.p}>{f.about}</Text> : null}
          {f.copyOf
            ? <Text style={s.error}>{f.outranked
                ? `This has the same declaration or co-signer key as ${f.copyOf}, which has more bitcoin locked under its own key. It may be a copy made to mislead.`
                : `This names the same co-signer key or declaration as ${f.copyOf}, which is already in your list. Its locks are that Crowdlock's, so none are counted here. It may be a copy made to mislead.`}</Text>
            : f.unread ? <Text style={s.note}>Its total couldn't be read just now</Text>
            : <Text style={s.note}>{btc(f.sats)} locked · {f.members} member{f.members === 1 ? "" : "s"} with a lock that counts</Text>}
          {f.sharesWith && <Text style={s.error}>This and {f.sharesWith} name the same declaration or co-signer key, and neither has more bitcoin locked. Only one can be the real one: get the link from its founder, or check it with someone you trust, before you open it.</Text>}
          <Text style={f.inList ? s.good : s.link}>{f.inList ? "In your list" : "Have a look →"}</Text>
        </Pressable>
      ))}
    </View>
  );
}
