// For founders and co-signers: starting a Crowdlock, making a
// co-signer key, and looking after a Crowdlock that exists (proposals,
// destinations, its rules, co-signer keys, a new version of its
// declaration). Everything a founder does is signed into the Crowdlock's
// rules with its co-signer key and posted to its relays.
import { useCallback, useEffect, useMemo, useState } from "react";
import { ActivityIndicator, Pressable, Share, Text, View } from "react-native";
import * as Clipboard from "expo-clipboard";
import QRCode from "react-native-qrcode-svg";
// @ts-ignore — plain module shared with the chain tests
import {
  tidyWords, newCosignerWords, cosignerKeyFromWords, COSIGNER_PATH, isPublicKey, keyFromXpub, xpubForKey, NETWORKS, buildStamp, signFileWith, approveDestination,
} from "../wallet/core.mjs";
import { address as bitcoinAddress } from "bitcoinjs-lib";
import { nextDestination, stampScript, stampsFor, stampedAt,
} from "../../../method/js/proposals.mjs";
import { ledgerAppFor } from "../ledgerDevice";
// @ts-ignore — plain modules shared with the tests
import { buildCrowdlock, declarationSkeleton, NO_RETURNS } from "../start.mjs";
// @ts-ignore — plain module shared with the tests
import { canonicalise, declarationHash } from "../../../method/js/crowdlock.mjs";
// @ts-ignore — plain module shared with the tests
import { signerOf } from "../../../method/js/rulebook.mjs";
// @ts-ignore — plain module shared with the chain tests
import {
  loadCrowdlock, lineChanges, ANCHORS, DEFAULT_RELAYS as FILE_RELAYS, rulesWithProposal, destinationsOf, idFor, signedLinksFor, rulesWithCosignerKey, rulesWithDeclarationVersion, rulesWithSettings, rulesOf, rulesChanges,
} from "../crowdlocks.mjs";
// @ts-ignore — plain module
import { postSignedFile } from "../relays.mjs";
import { loadAddedCrowdlocks, saveAddedCrowdlocks, loadExpectedKeys, saveExpectedKeys, loadSignedFile, saveSignedFile, loadSeenRules, saveSeenRules } from "../storage";
import { NETWORK, IS_TEST_MONEY, chain } from "../config";
// The look (one theme file) and the shared parts every screen is built from.
import { Btn, NavRow, NoScreenshots, Warning } from "../ui/parts";
// @ts-ignore — plain module shared with the command-line tool
import { draftProposal, usableDestinations, rulesWithDestination, versionProblem, cancelPlan, pileOf } from "../cosigning.mjs";
import { whileOpen, allLinks, useBack, Input, walletAccount, btc, parseBtc, SumRow, Confirm, Changes, s, signingAccount } from "./shared";
import type { Go, Loaded } from "./shared";
import { CheckEveryWord, WordsInput } from "./wallet";
import { useCosignerWords } from "./cosigner";
import { TestApp } from "./crowdlock";

export function Founders({ words, go }: { words: string; go: Go }) {
  return (
    <View>
      <Text style={s.h1}>For founders and co-signers</Text>
      <Text style={s.p}>Most people never need this page. It is for someone starting a Crowdlock of their own, or helping to run one.</Text>
      <NavRow title="Start a Crowdlock" sub="Write what it is for, and sign its rules. No account or website needed" onPress={() => go({ name: "startCrowdlock", words })} />
      <NavRow title="Make a co-signer key" sub="The key that adds the second signature to a funded purchase" onPress={() => go({ name: "cosignerKey", words })} />
      <Text style={s.h2}>Look after a Crowdlock</Text>
      <Text style={s.p}>Write a proposal, or change its destinations, rules or keys. Pick the Crowdlock:</Text>
      <LookAfterList words={words} go={go} />
      {!IS_TEST_MONEY && <>
        <Text style={s.h2}>Practise first, if you want to</Text>
        <Text style={s.p}>Starting a Crowdlock, co-signing and declaring a proposal dead can all be tried with test money before you do them for real. You don't have to.</Text>
        <TestApp />
      </>}
      <Text style={s.p}>Co-signing a purchase, and declaring a proposal dead, are on the proposal itself, under "For the co-signer".</Text>
    </View>
  );
}

// ---------------------------------------------------------------------------
// Making a co-signer key
//
// Its own 12 words, shown once to be written on paper and never saved; only
// the public half leaves the screen, by QR code. The same words make the same
// key in method/cosigner/generate.mjs, Sparrow or Electrum, so nothing here is
// needed to use it later.
// ---------------------------------------------------------------------------

export function CosignerKey({ words: walletWords, forStart, go }: { words: string; forStart?: boolean; go: Go }) {
  const [stage, setStage] = useState<"intro" | "show" | "check" | "result" | "existing">("intro");
  const [coWords, setCoWords] = useState("");
  const [typed, setTyped] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const [pub, setPub] = useState<string | null>(null);
  const [xpub, setXpub] = useState<string | null>(null);
  const list = coWords.split(" ");
  // Leave this screen and the words are gone from memory with it.
  // Opened from Start a Crowdlock, it goes back there, taking the public half
  // (never the words) with it. Opened from More, it goes Home.
  const leave = () => {
    if (forStart && whileOpen.startDraft && (xpub || pub)) whileOpen.startDraft.cosigner = xpub ?? pub;
    setCoWords(""); setTyped(""); setPub(null); setXpub(null);
    go(forStart ? { name: "startCrowdlock", words: walletWords } : { name: "home", words: walletWords });
  };

  if (stage === "intro") return (
    <View>
      <Text style={s.h1}>Make a co-signer key</Text>
      <Text style={s.p}>A Crowdlock's co-signer adds the second signature that lets a funded purchase go through. The key can't take or keep anyone's money — it can only complete what members already signed for, or refuse.</Text>
      <Text style={s.note}>You'll get 12 words to write on paper, twice — one copy kept outside your house. Those words are the key. This phone doesn't keep them now; the first time the key signs, it offers to keep it behind your fingerprint or face. The same words work in other wallets (Sparrow, Electrum) or the project's own script, so you never depend on this app. Never use your wallet's own words for this.</Text>
      <Btn label="Make a new co-signer key" onPress={() => { setCoWords(newCosignerWords()); setStage("show"); }} />
      <Btn label="Check words I already have" kind="second" onPress={() => setStage("existing")} />
      <Btn label="Back" kind="second" onPress={leave} />
    </View>
  );

  if (stage === "show") return (
    <View>
      <NoScreenshots />
      <Text style={s.h1}>Write these down</Text>
      <Text style={s.p}>On paper, in order, twice. Label each copy so whoever finds it in five years knows what it is:</Text>
      <Text style={s.mono}>Co-signer key · {new Date().toISOString().slice(0, 10)} · {COSIGNER_PATH}</Text>
      <View style={s.words}>
        {list.map((w, i) => <Text key={i} style={s.word}><Text style={s.wordNum}>{i + 1}. </Text>{w}</Text>)}
      </View>
      <Text style={s.note}>This screen can't be screenshotted. No photos, notes, email or cloud. Once you leave this screen, these words are gone from the phone.</Text>
      <Btn label="I've written them down twice" onPress={() => setStage("check")} />
    </View>
  );

  if (stage === "check") return (
    <CheckEveryWord
      words={coWords}
      onDone={() => { const k = cosignerKeyFromWords(coWords); setPub(k.publicKey); setXpub(k.xpub); setCoWords(""); setStage("result"); }}
      onShowAgain={() => setStage("show")}
    />
  );

  if (stage === "existing") return (
    <View>
      <Text style={s.h1}>Check co-signer words</Text>
      <Text style={s.p}>Type the words from your paper (12, or 24 for a key made elsewhere) to see the public key they make — the way to prove the paper works.</Text>
      <WordsInput value={typed} onChange={(t) => { setTyped(t); setProblem(null); }} />
      {problem && <Text style={s.error}>{problem}</Text>}
      <Btn label="Show the key" onPress={() => {
        if (tidyWords(typed) === tidyWords(walletWords)) { setProblem("Those are this wallet's own words. A co-signer key must have words of its own — otherwise it would be the same key as your member key."); return; }
        try { const k = cosignerKeyFromWords(typed); setPub(k.publicKey); setXpub(k.xpub); setTyped(""); setStage("result"); }
        catch (e: any) { setProblem(String(e.message ?? e)); }
      }} />
      <Btn label="Back" kind="second" onPress={() => setStage("intro")} />
    </View>
  );

  return (
    <View>
      <Text style={s.h1}>The public half</Text>
      <Text style={s.p}>This is safe to share. It goes in the Crowdlock's file as its co-signer key. Copy it, or scan it from another device — never retype it by hand: one wrong character makes every lock built from it unable to go into a purchase.</Text>
      <View style={s.qr}><QRCode value={pub ?? ""} size={220} /></View>
      <Text style={s.mono} selectable>{pub}</Text>
      <Text style={s.note}>Check what's scanned starts {pub?.slice(0, 6)} and ends {pub?.slice(-6)}.</Text>
      <Btn label="Copy it" onPress={() => pub && Clipboard.setStringAsync(pub)} />
      <Text style={s.h2}>Its xpub, for hardware wallets</Text>
      <Text style={s.p}>Also public. It's the same key in the longer form a Ledger needs before it will lock with it. Paste this one into "Add this co-signer key" instead of the key above and the app adds both.</Text>
      <Text style={s.mono} selectable>{xpub}</Text>
      <Btn label="Copy the xpub" kind="second" onPress={() => xpub && Clipboard.setStringAsync(xpub)} />
      <Text style={s.note}>Keep the two paper copies apart.</Text>
      <Btn label={forStart ? "Use this key and go back to my Crowdlock" : "Done"} onPress={leave} />
    </View>
  );
}

// A plain JavaScript module: its results are used as loosely typed here.
const build = buildCrowdlock as (x: any) => any;

// ---------------------------------------------------------------------------
// Starting a Crowdlock
// ---------------------------------------------------------------------------

export function StartCrowdlock({ words, go }: { words: string; go: Go }) {
  const d = whileOpen.startDraft ?? {};
  // The app decides the money: the test app starts test Crowdlocks, the real one starts real ones.
  const network: "testnet4" | "mainnet" = IS_TEST_MONEY ? "testnet4" : "mainnet";
  const [name, setName] = useState<string>(d.name ?? "");
  const [about, setAbout] = useState<string>(d.about ?? "");
  const [title, setTitle] = useState<string>(d.title ?? "OUR DECLARATION");
  const [text, setText] = useState<string>(d.text ?? declarationSkeleton("OUR DECLARATION"));
  const [minimum, setMinimum] = useState<string>(d.minimum ?? "0.002");
  const [waitDays, setWaitDays] = useState<string>(d.waitDays ?? "7");
  const [gatherDays, setGatherDays] = useState<string>(d.gatherDays ?? "28");
  const [settleDays, setSettleDays] = useState<string>(d.settleDays ?? "14");
  const [cosigner, setCosigner] = useState<string>(d.cosigner ?? "");
  const [problems, setProblems] = useState<string[] | null>(null);
  const [checked, setChecked] = useState<any>(null);
  const [stage, setStage] = useState<"form" | "creating" | "done">("form");
  const [steps, setSteps] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);   // its link
  const [at, setAt] = useState<number>(d.at ?? 0);   // which page of the form
  useEffect(() => { whileOpen.startDraft = { network, name, about, title, text, minimum, waitDays, gatherDays, settleDays, cosigner, at }; },
    [network, name, about, title, text, minimum, waitDays, gatherDays, settleDays, cosigner, at]);
  useBack(() => { if (stage === "form" && at > 0) { setAt(at - 1); return true; } return false; });

  const input = () => {
    const t = minimum.trim().replace(",", ".");
    const [w, f = ""] = t.split(".");
    const minimumSats = /^\d*\.?\d{0,8}$/.test(t) && t !== "" ? Number(BigInt(w || "0") * 100000000n + BigInt((f + "00000000").slice(0, 8))) : NaN;
    return {
      name, about, title, declarationText: text, network, minimumSats, waitDays: /^\d{1,3}$/.test(waitDays.trim()) ? Number(waitDays.trim()) : NaN,
      gatherDays: /^\d{1,3}$/.test(gatherDays.trim()) ? Number(gatherDays.trim()) : NaN,
      settleDays: /^\d{1,3}$/.test(settleDays.trim()) ? Number(settleDays.trim()) : NaN,
      cosignerPubkey: keyFromXpub(cosigner) ? cosigner.trim() : cosigner.trim().toLowerCase(),
    };
  };

  const check = () => {
    const r = build(input());
    setProblems(r.ok ? null : r.problems);
    setChecked(r.ok ? r : null);
  };

  // Its rules are built here, signed by its co-signer key and posted to the
  // relays, and it is known by its declaration's fingerprint. No website and
  // no account: every phone builds its register from the relays.
  const key: string = keyFromXpub(cosigner) ?? cosigner.trim().toLowerCase();
  const co = useCosignerWords(isPublicKey(key) ? [key] : [], "Its co-signer key's 12 words");

  const create = async () => {
    setError(null); setStage("creating"); setSteps([]);
    try {
      const built = build(input());
      if (!built.ok) throw new Error(built.problems.join(" "));
      const { file, declarationText } = built;
      const fp: string = file.declaration.sha256;
      const links = signedLinksFor(fp, key, file);
      file.site = signedLinksFor(fp, key).web;   // where its link sends people with no app
      setSteps((x) => [...x, "Signing its rules with its co-signer key"]);
      const w = await co.words("Confirm it's you, to sign this Crowdlock's rules");
      const bundle = signFileWith({ file, previous: null, anchor: key, declarations: { [fp]: declarationText }, words: w });
      await co.done(w);
      setSteps((x) => [...x, "Posting them to the relays"]);
      const posted = await postSignedFile(bundle, relaysOf(file));
      if (!posted.ok) throw new Error("No relay took its rules. Check the connection and try again: nothing has been lost.");
      const id = idFor(fp);
      await saveSignedFile(fp, id, bundle);
      // Add it to this phone's list, the same as a Crowdlock opened by link.
      const added = await loadAddedCrowdlocks();
      if (!added.includes(id)) await saveAddedCrowdlocks([...added, id]);
      setDone(links.web);
      whileOpen.startDraft = null;   // it exists now; the next one starts blank
      setStage("done");
    } catch (e: any) { setError(String(e.message ?? e)); setStage("form"); }
  };

  if (stage === "creating") return (
    <View>
      <Text style={s.h1}>Starting it</Text>
      {steps.map((st, i) => <Text key={i} style={i === steps.length - 1 ? s.p : s.good}>{i === steps.length - 1 ? "…" : "✓"} {st}</Text>)}
      <ActivityIndicator style={{ marginVertical: 12 }} />
    </View>
  );

  if (stage === "done" && done) return (
    <View>
      <Text style={s.h1}>It's started</Text>
      <Text style={s.p}>Its rules are signed by its co-signer key and posted to the relays. It has no website and needs none: anyone with its link opens it, and the app checks the rules against the co-signer's key. It's already in your Crowdlocks list.</Text>
      <View style={s.card}>
        <Text style={s.cardTitle}>{name.trim()}</Text>
        <Text style={s.note}>Anyone opens it with this link:</Text>
        <Text style={s.mono} selectable>{done}</Text>
        <Btn label="Copy the link" kind="second" onPress={() => Clipboard.setStringAsync(done)} />
        <Btn label="Share it" kind="second" onPress={() => Share.share({ message: `${name.trim()} — a Crowdlock. Nobody pools money, and nobody gets anything financial back. Have a look: ${done}` })} />
      </View>
      <Text style={s.note}>Next: open it from your Crowdlocks list and sign your own declaration, so you're its first member. Proposals and destinations are added under "Look after it", and signed into its rules the same way.</Text>
      <Btn label="Back to Home" onPress={() => go({ name: "home", words })} />
    </View>
  );

  // The form, one question to a page. Which pages there are depends on the money.
  const pages = network === "mainnet"
    ? ["money", "name", "declaration", "minimum", "cosigner", "lengths", "check"] as const
    : ["money", "name", "declaration", "cosigner", "lengths", "check"] as const;
  const here = pages[Math.min(at, pages.length - 1)];
  const next = () => { setChecked(null); setProblems(null); setAt(Math.min(at + 1, pages.length - 1)); };
  const badKey = (v: string) => !!v.trim() && !isPublicKey(v) && !keyFromXpub(v);
  const days = (v: string) => /^\d{1,3}$/.test(v.trim());
  const stuck =
    here === "name" ? !name.trim() || !about.trim()
    : here === "declaration" ? !title.trim() || !text.trim()
    : here === "minimum" ? !days(waitDays) || !minimum.trim()
    : here === "cosigner" ? !cosigner.trim() || badKey(cosigner)
    : here === "lengths" ? !days(gatherDays) || !days(settleDays)
    : false;

  return (
    <View>
      <Text style={s.kick}>Start a Crowdlock · {at + 1} of {pages.length}</Text>

      {here === "money" && <>
        <Text style={s.h1}>Start a Crowdlock</Text>
        <Text style={s.p}>A Crowdlock lets a crowd commit money to buying something together, without anyone pooling it or holding anyone else's. You write what it's for, its co-signer key signs its rules, and the app posts them for anyone to open. No account or website needed.</Text>
        <Text style={s.label}>Which money?</Text>
        {network === "mainnet"
          ? <Text style={s.p}><Text style={s.bold}>Real bitcoin.</Text> To practise with test money first, start one in the Crowdlock Test app.</Text>
          : <Text style={s.p}><Text style={s.bold}>Test bitcoin.</Text> This is the test app, so what you start here uses test bitcoin, which has no value. Practise everything (joining, locking, committing, taking a lock home) before anything is real. To start one with real bitcoin, use the Crowdlock app for real bitcoin.</Text>}
      </>}

      {here === "name" && <>
        <Text style={s.h1}>What is it called, and what is it for?</Text>
        <Text style={s.label}>Name</Text>
        <Input style={s.input} value={name} onChangeText={(t) => { setName(t); setChecked(null); }} placeholder="The Pub Fund" />
        <Text style={s.label}>What it's for, in one sentence</Text>
        <Input style={s.input} value={about} onChangeText={(t) => { setAbout(t); setChecked(null); }} placeholder="Regulars buying the Red Lion so it stays a pub for good." />
      </>}

      {here === "declaration" && <>
        <Text style={s.h1}>The declaration</Text>
        <Text style={s.p}>These are the words every member signs. Replace the bracketed part with what you're raising money for.</Text>
        <Text style={s.label}>Its title</Text>
        <Input style={s.input} value={title} autoCapitalize="characters" onChangeText={(t) => {
          // Keep the declaration's first line in step with its title while it still matches.
          setText((old) => old.startsWith(title.toUpperCase() + "\n") ? t.toUpperCase() + old.slice(title.length) : old);
          setTitle(t); setChecked(null);
        }} />
        <Text style={s.label}>What people sign</Text>
        <Input style={[s.input, { minHeight: 240, textAlignVertical: "top" }]} multiline value={text} onChangeText={(t) => { setText(t); setChecked(null); }} />
        <Text style={s.note}>Leave the line about returns as it is. It's what makes this a Crowdlock. Investments that pay returns have legal rules to follow, and Crowdlock follows none of them.</Text>
        <Warning level="stop" title="Once anyone signs, these words can't be edited">
          Each member signs these exact words, so they can't be quietly changed. If something has to be fixed later, you publish a new version with the reason, and every member is asked to sign again. Nobody's signature carries over to words they haven't read. Read it twice.
        </Warning>
      </>}

      {here === "minimum" && <>
        <Text style={s.h1}>The rules for real bitcoin</Text>
        <Text style={s.label}>Smallest lock that counts, in BTC</Text>
        <Input style={s.input} keyboardType="decimal-pad" value={minimum} onChangeText={(t) => { setMinimum(t); setChecked(null); }} />
        <Text style={s.note}>A smaller lock is still its owner's and still locked. It just isn't added to the total.</Text>
        <Text style={s.label}>Days a new destination must be public before a proposal can use it</Text>
        <Input style={s.input} keyboardType="number-pad" value={waitDays} onChangeText={(t) => { setWaitDays(t); setChecked(null); }} />
        <Text style={s.note}>A destination is an address a purchase is allowed to pay. We recommend at least 7 days. It's the time members have to notice a destination nobody should be paying before money can go to it.</Text>
      </>}

      {here === "cosigner" && <>
        <Text style={s.h1}>The co-signer's key</Text>
        <Text style={s.p}>The co-signer adds the second signature that completes a purchase. They can't take or keep anyone's money, only refuse to complete.</Text>
        <Text style={s.label}>Co-signer's public key</Text>
        <Input style={s.input} autoCapitalize="none" autoCorrect={false} value={cosigner} onChangeText={(t) => { setCosigner(t); setChecked(null); }} placeholder="Its xpub, or its key: 02… or 03…" />
        {badKey(cosigner) && <Text style={s.error}>That isn't a public key or an xpub. Copy it whole from where the key was made.</Text>}
        {!!keyFromXpub(cosigner) && <Text style={s.note}>That xpub stands for {keyFromXpub(cosigner)!.slice(0, 10)}…, and is published beside it so hardware wallets can lock.</Text>}
        <Btn kind="second" label="Make a co-signer key now" onPress={() => go({ name: "cosignerKey", words, forStart: true })} />
        <Btn kind="link" label="Paste what I copied" onPress={async () => { const t = (await Clipboard.getStringAsync()).trim(); if (t) { setCosigner(t); setChecked(null); } }} />
        <Text style={s.note}>Making one here gives you 12 words to write on paper, and brings the key back to this page. Your typing is kept.{network === "mainnet" ? "" : " Never use a real Crowdlock's co-signer key to practise."}</Text>
        <Text style={s.note}>You can also make it elsewhere (Sparrow, Electrum, or the method's own script) and paste its xpub: the public half of a key, in the form hardware wallets need. A plain key works too, but hardware wallets can't lock until its xpub is added.</Text>
      </>}

      {here === "lengths" && <>
        <Text style={s.h1}>How long a proposal may run</Text>
        <Text style={s.p}>A proposal is a purchase put to the members. It gathers commitments, then settles.</Text>
        <Text style={s.label}>Longest it may gather commitments, in days</Text>
        <Input style={s.input} keyboardType="number-pad" value={gatherDays} onChangeText={(t) => { setGatherDays(t); setChecked(null); }} />
        <Text style={s.note}>We recommend 28: long enough to reach supporters who only look now and then. Each proposal picks its own length up to this, and gathering ends as soon as the target is met. A small group with a short deadline can use less.</Text>
        <Text style={s.label}>Longest settling may take after that, in days</Text>
        <Input style={s.input} keyboardType="number-pad" value={settleDays} onChangeText={(t) => { setSettleDays(t); setChecked(null); }} />
        <Text style={s.note}>We recommend 14: room for the co-signer to complete and send everything at a sensible pace. A small Crowdlock can settle in hours. Members are bound to a proposal for at most these two together.</Text>
      </>}

      {here === "check" && <>
        <Text style={s.h1}>Check and create</Text>
        <SumRow label="Name" value={name.trim()} />
        <SumRow label="Money" value={network === "mainnet" ? "Real bitcoin" : "Test bitcoin"} />
        <SumRow label="Declaration" value={title.trim()} />
        {network === "mainnet" && <SumRow label="Smallest lock that counts" value={`${minimum.trim()} BTC`} />}
        <SumRow label="A proposal may run" value={`${gatherDays.trim()} days gathering, ${settleDays.trim()} settling`} />
        <Text style={s.note}>{about.trim()}</Text>
        {problems && <>
          <Text style={s.error}>Something needs fixing. Go back to the page it is on:</Text>
          {problems.map((x, i) => <Text key={i} style={s.error}>• {x}</Text>)}
        </>}
        {error && <Text style={s.error}>{error}</Text>}
        {!checked && <Btn label="Check it" onPress={check} />}
        {checked && <>
          <Text style={s.good}>It checks out: the same checks every Crowdlock passes.</Text>
          <Text style={s.note}>Fingerprint {checked.file.declaration.sha256.slice(0, 12)}…</Text>
          <Text style={s.p}>Its co-signer key signs its rules here, and they're posted to public relays. No account anywhere, no website: it's public straight away, and nobody can switch it off.</Text>
          {co.view}
          <Btn label="Sign and start it" disabled={!co.ready} onPress={create} />
        </>}
      </>}

      {here !== "check" && <Btn label="Next" disabled={stuck} onPress={next} />}
      {at > 0 && <Btn kind="second" label="Back a page" onPress={() => setAt(at - 1)} />}
    </View>
  );
}

// ---------------------------------------------------------------------------
// Looking after a Crowdlock
//
// Every job here signs the next revision of its rules with its co-signer key
// (spec/signed-file.md) and posts it to its relays. Nothing needs an account
// anywhere.
// ---------------------------------------------------------------------------

// A Ledger needs unlocking (PIN) and its Bitcoin app opening before it can
// sign. The app waits for the person to say it's ready.
function useLedgerReady(account: any) {
  const [go, setGo] = useState<null | (() => void)>(null);
  const ready = () => account?.kind !== "ledger" ? Promise.resolve()
    : new Promise<void>((resolve) => setGo(() => () => { setGo(null); resolve(); }));
  const readyView = go && (
    <View style={s.panel}>
      <Text style={s.p}>Now your Ledger. Unlock it with its PIN and open {ledgerAppFor(NETWORK)} on it, then tap below.</Text>
      <Btn label="My Ledger is ready" onPress={go} />
    </View>
  );
  return { ready, readyView };
}

export function LookAfterScreen({ words, url }: { words: string; url: string }) {
  const account = useMemo(() => walletAccount(words), [words]);
  const [c, setC] = useState<Loaded | null>(null);
  const load = useCallback(async () => { setC(await loadCrowdlock(url)); }, [url]);
  useEffect(() => { load(); }, [load]);
  if (!c) return <ActivityIndicator style={{ marginTop: 60 }} />;
  if (!c.ok) return <Text style={s.error}>This Crowdlock failed its checks, so nothing can be changed from here.</Text>;
  if (c.crowdlock.network !== NETWORK) return <Text style={s.error}>This Crowdlock is looked after from the other Crowdlock app.</Text>;
  return <LookAfter c={c} account={account} onChange={load} />;
}

/** More → For founders and co-signers: pick which Crowdlock to look after. */
function LookAfterList({ words, go }: { words: string; go: Go }) {
  const [items, setItems] = useState<Loaded[] | null>(null);
  useEffect(() => { allLinks().then((links) => Promise.all(links.map((u) => loadCrowdlock(u)))).then(setItems).catch(() => setItems([])); }, []);
  if (!items) return <ActivityIndicator style={{ marginVertical: 16 }} />;
  // Only this app's kind of Crowdlock: the other kind is looked after from the other app.
  const mine = items.filter((c) => c.ok && c.crowdlock.network === NETWORK) as Extract<Loaded, { ok: true }>[];
  if (mine.length === 0) return <Text style={s.note}>There is no Crowdlock in your list to look after.</Text>;
  return <>{mine.map((c) => <NavRow key={c.url} title={c.crowdlock.name} sub="Purchases, rules and keys" onPress={() => go({ name: "lookAfter", words, url: c.url })} />)}</>;
}

const LookAfterTitle = ({ c }: { c: Extract<Loaded, { ok: true }> }) => <>
  <Text style={s.kick}>For its founder and co-signer</Text>
  <Text style={s.h1}>Look after {c.crowdlock.name}</Text>
</>;

type Job = "proposal" | "destinations" | "rules" | "version" | "keys";

/** The jobs, in three groups, then one job at a time. */
function LookAfter({ c, account, onChange }: { c: Extract<Loaded, { ok: true }>; account: any; onChange: () => void }) {
  const [job, setJob] = useState<Job | null>(null);
  useBack(() => { if (job) { setJob(null); return true; } return false; });
  if (job === null) return (
    <View>
      <LookAfterTitle c={c} />
      <Text style={s.p}>Each change is signed with the co-signer key and posted for every member's phone to pick up.</Text>
      <Text style={s.h2}>Purchases</Text>
      <NavRow title="Write a proposal" sub="Put a purchase to the members" onPress={() => setJob("proposal")} />
      <NavRow title="Destinations" sub="The addresses a proposal is allowed to pay" onPress={() => setJob("destinations")} />
      <Text style={s.h2}>Rules</Text>
      <NavRow title="Change its rules" sub={`Fee limit, lock lengths, relays and more · revision ${c.signed.revision}`} onPress={() => setJob("rules")} />
      <NavRow title="New version of the declaration" sub={c.versions.length > 1 ? `It is on version ${c.versions[c.versions.length - 1].version}` : "If its words ever need to change"} onPress={() => setJob("version")} />
      <Text style={s.h2}>Keys</Text>
      <NavRow title="Co-signer keys" sub="They approve destinations and complete purchases" onPress={() => setJob("keys")} />
    </View>
  );
  return (
    <View>
      <Text style={s.kick}>{c.crowdlock.name}</Text>
      {job === "proposal" && <WriteProposal c={c} onChange={onChange} />}
      {job === "destinations" && <Destinations c={c} account={account} onChange={onChange} />}
      {job === "rules" && <ChangeRules c={c} onChange={onChange} />}
      {job === "version" && <NewDeclarationVersion c={c} onChange={onChange} />}
      {job === "keys" && <CosignerKeys c={c} account={account} onChange={onChange} />}
    </View>
  );
}

// Adding a co-signer key to a Crowdlock that already exists. Only ever adds:
// a lock names its co-signer inside its address, so removing a key would stop
// every lock naming it from being counted. The newest key is the one new locks
// use; the older ones retire on their own once the locks naming them lapse.
function CosignerKeys({ c, account, onChange }: { c: Extract<Loaded, { ok: true }>; account: any; onChange: () => void }) {
  const keys: string[] = c.crowdlock.cosigner_keys ?? [];
  const [key, setKey] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  // A pasted xpub stands for its first key, and is published beside it.
  const pastedXpub = keyFromXpub(key) ? key.trim() : null;
  const k: string = (pastedXpub ? keyFromXpub(pastedXpub) : key.trim().toLowerCase()) ?? "";
  const xpubs: string[] = c.crowdlock.cosigner_xpubs ?? [];
  const has = keys.some((x) => x.slice(2) === k.slice(2));
  const problem = !k ? null
    : !isPublicKey(k) ? "That isn't a public key or an xpub. Copy it whole from where the key was made."
    : k.slice(2) === String(account.publicKey).slice(2) ? "That's your own wallet's key. A co-signer must be a separate key, or the person who locks could also approve the purchase alone."
    : has && (!pastedXpub || xpubs.includes(pastedXpub)) ? "This Crowdlock already has that key."
    : null;
  // The current co-signer key hands over and the new one signs the next revision.
  const sign = useSignInto(c, isPublicKey(k) && !has ? k : null);
  const add = async () => {
    setBusy(true); setMsg(null);
    try {
      const r = await sign.signInto((prev: any) => rulesWithCosignerKey(prev, k, pastedXpub as any));
      await saveExpectedKeys(c.url, [...(await loadExpectedKeys(c.url)), k]).catch(() => {});
      setKey("");
      setMsg({ ok: true, text: `${has ? "Added its xpub." : "Added: new locks use it from now on."} ${sign.posting(r)}` });
      onChange();
    } catch (e: any) { setMsg({ ok: false, text: String(e.message ?? e) }); }
    setBusy(false);
  };
  return <>
    <Text style={s.h2}>Co-signer keys</Text>
    {keys.length === 0 ? <Text style={s.note}>None yet, so nobody can lock for it. Add one below.</Text>
      : keys.map((x, i) => (
        <View key={x} style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
          <Text style={[s.note, { flex: 1 }]}>{x.slice(0, 10)}…{x.slice(-8)}{i === keys.length - 1 ? "  · new locks use this one" : "  · kept for locks already made"}{xpubForKey(c.crowdlock, x) ? "  · hardware wallets can lock" : ""}</Text>
          <Btn label="Copy" kind="second" onPress={() => Clipboard.setStringAsync(x)} />
        </View>))}
    <Text style={s.note}>Adding a key never removes one, so every lock already made keeps counting. The older key is marked as retired: a lock first paid more than a day after that, naming it, doesn't count. Don't have one? Make it from More → "For founders and co-signers", ideally on a phone that holds no money{c.crowdlock.network === "mainnet" ? ", and keep its words on paper only" : ""}.</Text>
    <Input style={s.input} autoCapitalize="none" autoCorrect={false} value={key} onChangeText={(t) => { setKey(t); setMsg(null); }} placeholder="Paste its xpub, or its key: 02… or 03…" />
    {!!pastedXpub && <Text style={s.note}>That xpub stands for {k.slice(0, 10)}…{k.slice(-8)}.{has ? " This Crowdlock already has that key, so only the xpub will be added." : ""}</Text>}
    {keys.length > 0 && keys.some((x) => !xpubForKey(c.crowdlock, x)) && <Text style={s.note}>Members with a hardware wallet can only lock with a key whose xpub is published. To add one for a key already here, paste its xpub.</Text>}
    {problem && <Text style={s.error}>{problem}</Text>}
    {!!k && !problem && <>
      <Text style={s.note}>{has ? "The current co-signer key signs it." : "The current co-signer key hands over to the new one, and the new one signs: both keys' words are needed, once."}</Text>
      {sign.view}
    </>}
    {msg && <Text style={msg.ok ? s.good : s.error}>{msg.text}</Text>}
    <Btn label={busy ? "Adding…" : "Add this co-signer key"} disabled={busy || !k || !!problem || !sign.signed || !sign.wordsReady} onPress={add} />
  </>;
}

function isAddressOn(address: string, network: string) {
  try { bitcoinAddress.toOutputScript(address, NETWORKS[network === "mainnet" ? "mainnet" : "testnet4"].network); return true; } catch { return false; }
}

// A destination is dated by its stamp on the chain (spec/destinations-format.md),
// so the screens read each entry's stamp payment from the explorer.
function useStamps(entries: any[]) {
  const [stamps, setStamps] = useState<Record<string, any> | null>(null);
  const key = entries.map((e: any) => e.stamp ?? "").join(",");
  useEffect(() => {
    let live = true;
    stampsFor(entries, entries.map((e: any) => e.address), (id: string) => chain.tx(id))
      .then((all: any) => { if (live) setStamps(all); })
      .catch(() => { if (live) setStamps({}); });
    return () => { live = false; };
  }, [key]);
  return stamps;
}

function stampNote(e: any, stamps: Record<string, any> | null) {
  if (e.op !== "add") return "";
  if (!e.stamp) return "not stamped, so no proposal can use it";
  if (!stamps) return "checking its stamp…";
  const st = stampedAt(e, stamps[e.stamp] ?? null);
  return st.ok ? `stamped ${new Date(st.at * 1000).toISOString().slice(0, 10)}` : st.reason.replace(/^entry \d+'s /, "");
}

// Signing a change straight into a Crowdlock's rules (James, 18 December 2026): the next revision, signed by its
// newest co-signer key, posted to its relays and kept on this phone. Changes
// to who the co-signer is go through Co-signer keys, which handles the
// handover.
function useSignInto(c: Extract<Loaded, { ok: true }>, newKey: string | null = null) {
  const fp: string = c.crowdlock.declaration.sha256;
  const [previous, setPrevious] = useState<any>(undefined);
  useEffect(() => { loadSignedFile(fp).then(setPrevious).catch(() => setPrevious(null)); }, [fp]);
  const signer: string | null = previous ? signerOf(previous.file) : null;
  const co = useCosignerWords(signer ? [signer] : [], newKey && newKey !== signer ? "The current co-signer key's 12 words (it hands over to the new one)" : "The co-signer key's 12 words");
  // A new co-signer key signs the next revision itself, after the current one hands over.
  const nx = useCosignerWords(newKey && newKey !== signer ? [newKey] : [], "The new co-signer key's 12 words");
  const signInto = async (makeRules: (previousFile: any) => any, extraDeclarations: Record<string, string> = {}, inHand: string | null = null) => {
    if (!previous) throw new Error("This Crowdlock's rules aren't signed on this phone yet. Open it again on a good connection, then try once more.");
    const rules = makeRules(previous.file);
    const nextSigner = signerOf(rules);
    const handing = nextSigner !== signer;
    if (handing && nextSigner !== newKey) throw new Error("This change would swap the co-signer key. Do that under Co-signer keys.");
    const oldWords = handing ? await co.words("Confirm it's you, so the current co-signer key hands over") : null;
    const words = handing ? await nx.words("Confirm it's you, to sign with the new co-signer key") : inHand ?? await co.words("Confirm it's you, to sign this into its rules");
    const anchor: string = (ANCHORS as Record<string, string>)[fp] ?? signer!;
    const bundle = signFileWith({ file: rules, previous, anchor, declarations: { ...previous.declarations, ...extraDeclarations }, words, oldWords: oldWords as any });
    if (handing) { await nx.done(words); await co.done(oldWords!); } else await co.done(words);
    // The old list too: phones that only know the last revision look there.
    const relays = relaysOf(rules, previous.file);
    const posted = await postSignedFile(bundle, relays);
    await saveSignedFile(fp, c.url, bundle);
    setPrevious(bundle);
    return { revision: bundle.file.revision as number, posted, file: bundle.file };
  };
  const posting = (r: { revision: number; posted: any }) => r.posted.ok
    ? `Signed into its rules as revision ${r.revision}, taken by ${r.posted.accepted} of ${r.posted.total} relays. Pull down on the Crowdlock to see it.`
    : `Signed as revision ${r.revision} and kept on this phone, but no relay took it. On a better connection, open Change its rules and tap Post them again.`;
  const handing = !!newKey && !!signer && newKey !== signer;
  const postAgain = async () => {
    if (!previous) throw new Error("This phone doesn't hold its signed rules.");
    return postSignedFile(previous, relaysOf(previous.file));
  };
  return {
    previous, postAgain, ready: previous !== undefined, signed: !!previous,
    view: previous === null
      ? <Text style={s.error}>This phone doesn't hold its signed rules yet. Open the Crowdlock again on a good connection first.</Text>
      : <>{co.view}{handing && nx.view}</>,
    wordsReady: co.ready && (!handing || nx.ready),
    signInto, posting, words: co.words,
  };
}

const relaysOf = (...files: any[]) => [...new Set([...files.flatMap((f) => [...(f?.relays ?? []), ...(f?.spare_relays ?? [])]), ...FILE_RELAYS])] as string[];

// Changing a signed Crowdlock's settings with no website (James, 21 December
// 2026): start from the last signed rules, change what needs changing, see
// the difference in words, and sign the next revision.
const percent = (v: number) => `${+(v * 100).toFixed(4)}%`;
const plainNumber = (t: string) => { const x = t.trim().replace(",", "."); return /^\d+(\.\d+)?$/.test(x) ? Number(x) : NaN; };
const satsText = (n: number) => btc(BigInt(n));
const yearsText = (list: number[]) => list.map((y) => (Number.isInteger(y) ? `${y} year${y === 1 ? "" : "s"}` : y < 1 / 365 ? "an hour or so" : `${Math.round(y * 365.25)} days`)).join(", ");

function ChangeRules({ c, onChange }: { c: Extract<Loaded, { ok: true }>; onChange: () => void }) {
  const sign = useSignInto(c);
  const now: any = sign.previous?.file ?? c.crowdlock;
  const [edits, setEdits] = useState<Record<string, string>>({});
  const [checking, setChecking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  useBack(() => { if (checking) { setChecking(false); return true; } return false; });
  const hasDestinations = (now.destinations?.entries ?? []).length > 0;
  // Every setting: how it is written in its box, read back, and said in words.
  const days = (t: string) => plainNumber(t);
  const fields: { key: string; label: string; note?: string; lines?: boolean; asTyped?: boolean; keys?: "decimal-pad"; show: (v: any) => string; read: (t: string) => any; say: (v: any) => string; hidden?: boolean }[] = [
    { key: "max_commitment_fee", label: "Largest network fee a commitment may leave, in % of it", note: "At most 5%. Too low, and people can't commit when the network is busy.", keys: "decimal-pad", show: (v) => String(+(v * 100).toFixed(4)), read: (t) => +(plainNumber(t) / 100).toFixed(6), say: percent },
    { key: "minimum_counted_lock_sats", label: "Smallest lock that counts, in BTC", note: "It can be lowered but not raised: smaller locks already made would stop counting.", keys: "decimal-pad", show: (v) => btc(BigInt(v)).replace(/ BTC$/, "").replace(/0+$/, "").replace(/\.$/, ""), read: (t) => { const v = parseBtc(t); return v === null ? NaN : Number(v); }, say: satsText },
    { key: "lock_lengths_years", label: "Lock lengths on offer, in years", note: "Whole years, with commas between them. Locks already made keep their dates. The shortest can't be taken away: locks made at that length would stop counting.", hidden: now.network !== "mainnet", show: (v) => v.join(", "), read: (t) => [...new Set(t.split(/[\s,]+/).filter(Boolean).map(plainNumber))].sort((a, b) => a - b), say: yearsText },
    { key: "gathering_window_max_days", label: "Longest a proposal may gather, in days", keys: "decimal-pad", show: String, read: days, say: (v) => `${v} days` },
    { key: "settlement_window_max_days", label: "Longest settling may take after that, in days", keys: "decimal-pad", show: String, read: days, say: (v) => `${v} days` },
    { key: "destination_wait_days", label: "Days a new destination waits before a proposal can use it", hidden: hasDestinations, keys: "decimal-pad", show: String, read: days, say: (v) => `${v} days` },
    { key: "name", label: "Name", show: String, read: (t) => t.trim(), say: String },
    { key: "about", label: "What it's for, in one sentence", lines: true, show: (v) => v ?? "", read: (t) => t.trim(), say: String },
    { key: "relays", label: "Relays, one to a line", note: "Where its members' records are posted. Keep at least one of the present ones.", lines: true, asTyped: true, show: (v) => (v ?? []).join("\n"), read: (t) => [...new Set(t.split(/\s+/).filter(Boolean))], say: (v) => v.join(", ") },
    { key: "spare_relays", label: "Spare relays, one to a line", note: "Read as well as the ones above, in case those stop answering.", lines: true, asTyped: true, show: (v) => (v ?? []).join("\n"), read: (t) => [...new Set(t.split(/\s+/).filter(Boolean))], say: (v) => (v ?? []).join(", ") },
  ];
  const shown = fields.filter((f) => !f.hidden);
  const changes: Record<string, any> = {};
  for (const f of shown) {
    if (edits[f.key] === undefined || edits[f.key] === f.show(now[f.key])) continue;
    const v = f.read(edits[f.key]);
    if (JSON.stringify(v) !== JSON.stringify(now[f.key])) changes[f.key] = v;
  }
  const changed = shown.filter((f) => f.key in changes);
  let problem: string | null = null;
  if (changed.length) {
    const bad = changed.find((f) => (Array.isArray(changes[f.key]) ? !changes[f.key].length || changes[f.key].some((x: any) => Number.isNaN(x)) : Number.isNaN(changes[f.key])));
    if (bad) problem = `"${bad.label}" isn't filled in properly.`;
    else try { rulesWithSettings(now, changes); } catch (e: any) { problem = String(e.message ?? e); }
  }
  const go = async () => {
    setBusy(true); setMsg(null);
    try {
      const r = await sign.signInto((prev: any) => rulesWithSettings(prev, changes));
      setEdits({}); setChecking(false);
      setMsg({ ok: r.posted.ok, text: sign.posting(r) });
      onChange();
    } catch (e: any) { setMsg({ ok: false, text: String(e.message ?? e) }); }
    setBusy(false);
  };
  const again = async () => {
    setBusy(true); setMsg(null);
    try {
      const p: any = await sign.postAgain();
      setMsg(p.ok ? { ok: true, text: `Posted again: ${p.accepted} of ${p.total} relays have it.` } : { ok: false, text: "No relay took it. Try again on a better connection." });
    } catch (e: any) { setMsg({ ok: false, text: String(e.message ?? e) }); }
    setBusy(false);
  };
  if (!sign.ready) return <ActivityIndicator />;
  if (!sign.signed) return <><Text style={s.h2}>Change its rules</Text><Text style={s.error}>This phone doesn't hold its signed rules yet. Open the Crowdlock again on a good connection.</Text></>;
  if (checking) return <>
    <Text style={s.h2}>Check the change</Text>
    {changed.map((f) => <View key={f.key} style={s.panel}>
      <Text style={s.label}>{f.label}</Text>
      <Text style={s.note}>Now: {f.say(now[f.key])}</Text>
      <Text style={[s.p, s.bold]}>New: {f.say(changes[f.key])}</Text>
    </View>)}
    {(now.cosigner_keys ?? []).slice(0, -1).some((k: string) => !now.cosigner_retired?.[k]) && <Text style={s.note}>It also records that the older co-signer key is retired from now on. Locks already made with it keep counting. New ones naming it won't.</Text>}
    <Text style={s.note}>Nothing else changes. It becomes revision {now.revision + 1}, signed by the co-signer key and posted for every member's phone to pick up.</Text>
    {sign.view}
    {msg && <Text style={msg.ok ? s.good : s.error}>{msg.text}</Text>}
    <Btn label={busy ? "Signing…" : "Sign and publish"} disabled={busy || !changed.length || !!problem || !sign.wordsReady} onPress={go} />
    <Btn kind="second" label="Go back and edit" disabled={busy} onPress={() => { setMsg(null); setChecking(false); }} />
  </>;
  return <>
    <Text style={s.h2}>Change its rules</Text>
    <Text style={s.note}>These are its rules as last signed (revision {now.revision}). Change what you need and leave the rest. Locks already made are never affected.</Text>
    {shown.map((f) => <View key={f.key}>
      <Text style={s.label}>{f.label}</Text>
      <Input style={s.input} value={edits[f.key] ?? f.show(now[f.key])} onChangeText={(t) => { setEdits((x) => ({ ...x, [f.key]: t })); setMsg(null); }} multiline={!!f.lines} keyboardType={f.keys} autoCapitalize={f.asTyped ? "none" : "sentences"} autoCorrect={!f.asTyped} />
      {f.note && <Text style={s.note}>{f.note}</Text>}
    </View>)}
    {hasDestinations && <Text style={s.note}>The wait for a new destination ({now.destination_wait_days} days) is fixed now that it has destinations.</Text>}
    {problem && <Text style={s.error}>{problem}</Text>}
    {msg && <Text style={msg.ok ? s.good : s.error}>{msg.text}</Text>}
    <Btn label="Check the change" disabled={busy || !changed.length || !!problem} onPress={() => { setMsg(null); setChecking(true); }} />
    <Btn kind="link" label={busy ? "Posting…" : "Post them again"} disabled={busy} onPress={again} />
    <Text style={s.note}>Posting again changes nothing. Use it if a relay may have dropped them.</Text>
  </>;
}

function Destinations({ c, account, onChange }: { c: Extract<Loaded, { ok: true }>; account: any; onChange: () => void }) {
  const [step, setStep] = useState("");
  const [address, setAddress] = useState("");
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const d = c.destinations ?? { entries: [] };
  const stamps = useStamps(d.entries ?? []);
  const { ready, readyView } = useLedgerReady(account);
  const sign = useSignInto(c);
  const add = async () => {
    setBusy(true); setMsg(null);
    try {
      const prev0 = (await loadSignedFile(c.crowdlock.declaration.sha256))?.file;
      if (!prev0) throw new Error("This Crowdlock's rules aren't signed on this phone yet. Open it again on a good connection, then try once more.");
      const { entry } = nextDestination(destinationsOf(prev0), { address, text });
      setStep("The co-signer key approves it.");
      const w = await sign.words("Confirm it's you, to approve this destination");
      const approved = approveDestination({ words: w, crowdlock: prev0, entry });
      rulesWithDestination(prev0, approved); // checked before any bitcoin is spent on the stamp
      // The stamp dates it on the chain; until it is in a block, no proposal can use it.
      await ready();
      setStep(account.kind === "ledger" ? "Stamping it on the chain — approve the payment on your Ledger. It pays a small network fee and sends the rest back to this wallet." : "Stamping it on the chain…");
      const feeRate = await chain.feeRate(whileOpen.feeSpeed);
      const tx = await buildStamp({ account: await signingAccount(account), chain, script: stampScript(approved), feeRate });
      await chain.broadcast(tx.hex);
      setStep("Signing it into its rules…");
      const r = await sign.signInto((prev: any) => rulesWithDestination(prev, { ...approved, stamp: tx.txid }), {}, w);
      // This phone added it, so it needn't warn about it. Any other change still does.
      const seen = await loadSeenRules(c.url), asRead = (file: any) => rulesOf({ crowdlock: file, destinations: file.destinations, proposals: file.proposals?.proposals });
      if (seen && !rulesChanges(seen, asRead(prev0)).changed) await saveSeenRules(c.url, asRead(r.file)).catch(() => {});
      setAddress(""); setText("");
      setMsg({ ok: true, text: `Added, approved and stamped. ${sign.posting(r)} ${c.crowdlock.destination_wait_days ? `A proposal can use it ${c.crowdlock.destination_wait_days} days after the stamp is in a block.` : "A proposal can use it once the stamp is in a block, usually within half an hour."}` });
      onChange();
    } catch (e: any) { setMsg({ ok: false, text: String(e.message ?? e) }); }
    setBusy(false); setStep("");
  };
  return <>
    <Text style={s.h2}>Destinations</Text>
    {(d.entries ?? []).length === 0 ? <Text style={s.note}>None yet. A proposal can only pay an address on this list.</Text>
      : d.entries.map((e: any) => <Text key={e.index} style={s.note}>{e.index}. {e.op === "revoke" ? "Revoked: " : ""}{e.text} — {e.address.slice(0, 14)}…{e.address.slice(-6)}{e.op === "add" ? `, ${stampNote(e, stamps)}` : ""}</Text>)}
      <Input style={s.input} autoCapitalize="none" autoCorrect={false} value={address} onChangeText={(t) => { setAddress(t); setMsg(null); }} placeholder="The address a purchase would pay" />
      <Input style={s.input} value={text} onChangeText={(t) => { setText(t); setMsg(null); }} placeholder="Who it belongs to and what it's for" />
      <Text style={s.note}>Check the address with the seller, not from a message. The co-signer key approves it, and every member's phone shows it before they can commit. Your wallet then stamps it on the chain: a small payment back to itself, so its date can't be faked. That needs a little bitcoin here for the network fee{account.kind === "ledger" ? ", and your approval on your Ledger" : ""}.</Text>
      {sign.view}
      {readyView}
      {busy && !!step && <Text style={s.note}>{step}</Text>}
      {msg && <Text style={msg.ok ? s.good : s.error}>{msg.text}</Text>}
      {!!address.trim() && !isAddressOn(address.trim(), c.crowdlock.network) && <Text style={s.error}>That isn't a {c.crowdlock.network === "mainnet" ? "bitcoin" : "test-network"} address. Paste the seller's whole address.</Text>}
      <Btn label={busy ? "Adding…" : "Add this destination"} disabled={busy || !isAddressOn(address.trim(), c.crowdlock.network) || !text.trim() || /[|\n]/.test(text) || !sign.signed || !sign.wordsReady} onPress={add} />
  </>;
}

/**
 * Cancelling a purchase before anything is sent: the co-signer key withdraws
 * the address it pays (cancelPlan). For the co-signer, on the proposal's page.
 */
export function CancelPurchase({ c, p, account, onDone }: { c: Extract<Loaded, { ok: true }>; p: any; account: any; onDone: () => void }) {
  const [open, setOpen] = useState(false);
  const [plan, setPlan] = useState<any>(null);
  const [busy, setBusy] = useState(false);
  const [step, setStep] = useState("");
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const { ready, readyView } = useLedgerReady(account);
  const sign = useSignInto(c);
  // Everything is read again, not taken from what the page was showing.
  const look = async () => {
    const loaded: Loaded = await loadCrowdlock(c.url);
    if (!loaded.ok) throw new Error(`Nothing was cancelled: this Crowdlock couldn't be read again just now (${loaded.problems[0]}).`);
    const r = await cancelPlan({ loaded, proposal: p, chain, pileFor: (x: any) => pileOf({ loaded, proposal: x, chain, network: NETWORK }) });
    if (r.problem) throw new Error(r.problem);
    return r;
  };
  const doing = (f: () => Promise<void>) => async () => {
    setBusy(true); setMsg(null);
    try { await f(); } catch (e: any) { setPlan(null); setMsg({ ok: false, text: String(e.message ?? e) }); }
    setBusy(false); setStep("");
  };
  const ask = doing(async () => { setStep("Checking that nothing has been sent…"); setPlan(await look()); });
  const go = doing(async () => {
    setStep("Checking once more that nothing has been sent…");
    const r: any = await look();
    if (r.titles.join("\n") !== plan.titles.join("\n")) throw new Error("Nothing was cancelled: what it would stop has changed since you looked. Try again.");
    const w = await sign.words("Confirm it's you, to cancel this purchase");
    let entry = approveDestination({ words: w, crowdlock: c.crowdlock, entry: r.entry });
    rulesWithDestination(c.crowdlock, entry); // checked before any bitcoin is spent on the stamp
    if (r.stamp) {
      await ready();
      setStep(account.kind === "ledger" ? "Stamping it on the chain. Approve the payment on your Ledger." : "Stamping it on the chain…");
      const tx = await buildStamp({ account: await signingAccount(account), chain, script: stampScript(entry), feeRate: await chain.feeRate(whileOpen.feeSpeed) });
      await chain.broadcast(tx.hex);
      entry = { ...entry, stamp: tx.txid };
    }
    setStep("Signing it into its rules…");
    const done = await sign.signInto((prev: any) => rulesWithDestination(prev, entry), {}, w);
    setPlan(null);
    setMsg({ ok: done.posted.ok, text: `Cancelled. ${sign.posting(done)}` });
    onDone();
  });
  if (!open) return <Btn kind="link" label="Cancel this purchase" onPress={() => setOpen(true)} />;
  return (
    <View style={s.panel}>
      <Text style={s.label}>Cancel this purchase</Text>
      <Text style={s.note}>Only possible before anything has been sent. It takes the seller's address off the list a purchase may pay, and tells every member that you will not send their commitments. It can't undo the signatures they gave: their bitcoin stays in their own locks and comes home on its date.</Text>
      <Text style={s.note}>To try again, the seller needs an address on the list again{c.crowdlock.destination_wait_days ? `, which waits ${c.crowdlock.destination_wait_days} day${c.crowdlock.destination_wait_days === 1 ? "" : "s"},` : ""} and a new proposal, and members commit again.</Text>
      {sign.view}
      {plan?.stamp && <Text style={s.note}>This address has been paid before, so the cancellation is stamped on the chain to date it. That needs a little bitcoin in this wallet for the network fee.</Text>}
      {readyView}
      {busy && !!step && <Text style={s.note}>{step}</Text>}
      {msg && <Text style={msg.ok ? s.good : s.error}>{msg.text}</Text>}
      {plan && !busy
        ? <Confirm title="Cancel for good?" text={`This can't be undone. It stops: ${plan.titles.map((x: string) => `"${x}"`).join(", ")}.`} yes="Cancel the purchase" onYes={go} onCancel={() => setPlan(null)} />
        : <Btn kind="danger" label={busy ? "Working…" : "Cancel this purchase"} disabled={busy || !!msg?.ok || !sign.signed || !sign.wordsReady} onPress={ask} />}
    </View>
  );
}

// Writing a proposal, one question to a page: what, where it pays, how much,
// how long, then a check page with the one button.
const PROPOSAL_PAGES = ["what", "pays", "target", "time", "check"] as const;

function WriteProposal({ c, onChange }: { c: Extract<Loaded, { ok: true }>; onChange: () => void }) {
  const [at, setAt] = useState(0);
  useBack(() => { if (at > 0) { if (!busy) { setAsking(false); setAt(at - 1); } return true; } return false; });
  const [title, setTitle] = useState("");
  const [text, setText] = useState("");
  const [dest, setDest] = useState<string>("");
  const [days, setDays] = useState(String(Math.min(14, c.crowdlock.gathering_window_max_days)));
  const [settle, setSettle] = useState(String(Math.min(7, c.crowdlock.settlement_window_max_days)));
  const [target, setTarget] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const d = c.destinations ?? { entries: [] };
  const stamps = useStamps(d.entries ?? []);
  const usable = usableDestinations(c, stamps);
  const draft = () => draftProposal(c.crowdlock, { title, text, destination: dest, target, gatherDays: days, settleDays: settle });
  const { p: preview, problem, page: problemPage } = draft();
  const [asking, setAsking] = useState(false);
  const sign = useSignInto(c);
  const publish = async () => {
    const now = draft();
    if (!now.p) return;
    setAsking(false); setBusy(true); setMsg(null);
    try {
      const r = await sign.signInto((prev: any) => rulesWithProposal(prev, now.p));
      setTitle(""); setText(""); setTarget(""); setDest(""); setAt(0);
      setMsg({ ok: true, text: `Published. ${sign.posting(r)}` });
      onChange();
    } catch (e: any) { setMsg({ ok: false, text: String(e.message ?? e) }); }
    setBusy(false);
  };
  if (stamps === null) return <><Text style={s.h2}>Write a proposal</Text><Text style={s.note}>Checking the destinations' stamps on the chain…</Text></>;
  if (usable.length === 0) return <>
    <Text style={s.h2}>Write a proposal</Text>
    <Text style={s.p}>No destination is ready yet, so there is nowhere for a proposal to pay. Add one under Destinations, then wait for its stamp to reach a block{c.crowdlock.destination_wait_days ? ` and ${c.crowdlock.destination_wait_days} days more` : ""}.</Text>
    {msg && <Text style={msg.ok ? s.good : s.error}>{msg.text}</Text>}
  </>;
  const here = PROPOSAL_PAGES[at];
  // Only this page's own gap is said, and only this page's gap stops Next.
  const stuck = problem && problemPage !== undefined && problemPage <= at ? problem : null;
  const chosen = usable.find((e: any) => e.address === dest);
  return <>
    <Text style={s.kick}>Write a proposal · {at + 1} of {PROPOSAL_PAGES.length}</Text>
    {msg && <Text style={msg.ok ? s.good : s.error}>{msg.text}</Text>}
    {here === "what" && <>
      <Text style={s.h1}>What is being bought?</Text>
      <Text style={s.label}>Title</Text>
      <Input style={s.input} value={title} onChangeText={(t) => { setTitle(t); setMsg(null); }} placeholder="A share in the Red Lion" />
      <Text style={s.label}>What, from whom, and why</Text>
      <Input style={[s.input, { minHeight: 120, textAlignVertical: "top" }]} multiline value={text} onChangeText={setText} />
    </>}
    {here === "pays" && <>
      <Text style={s.h1}>Who does it pay?</Text>
      <Text style={s.p}>Only an approved destination can be paid. Check the address with the seller, not from a message.</Text>
      {usable.map((e: any) => <Pressable key={e.index} accessibilityRole="radio" accessibilityState={{ selected: dest === e.address }} onPress={() => setDest(e.address)} style={[s.btn, dest !== e.address && s.btnPlain, { alignItems: "flex-start" }]}><Text style={[s.btnText, dest !== e.address && s.btnTextPlain, { fontSize: 15, textAlign: "left" }]}>{dest === e.address ? "✓ " : ""}{e.text}{"\n"}{e.address.slice(0, 14)}…{e.address.slice(-6)}</Text></Pressable>)}
    </>}
    {here === "target" && <>
      <Text style={s.h1}>How much?</Text>
      <Text style={s.label}>Target in BTC</Text>
      <Input style={s.input} keyboardType="decimal-pad" value={target} onChangeText={setTarget} placeholder="5" />
      <Text style={s.note}>The target can't be changed once published. If the seller wants another currency, set it a bit above the price today, in case bitcoin falls before the purchase settles. You can say the seller's own price in the description.</Text>
    </>}
    {here === "time" && <>
      <Text style={s.h1}>How long does it run?</Text>
      <Text style={s.label}>Days to gather commitments, at most {c.crowdlock.gathering_window_max_days}</Text>
      <Input style={s.input} keyboardType="number-pad" value={days} onChangeText={setDays} />
      <Text style={s.label}>Days to settle after that, at most {c.crowdlock.settlement_window_max_days}</Text>
      <Input style={s.input} keyboardType="number-pad" value={settle} onChangeText={setSettle} />
      <Text style={s.note}>It opens as soon as you publish it.</Text>
    </>}
    {here === "check" && preview && <>
      <Text style={s.h1}>Check and publish</Text>
      <SumRow label="Title" value={preview.title} />
      <SumRow label="Target" value={btc(BigInt(preview.target_sats))} />
      <SumRow label="Gathers until" value={preview.closes.slice(0, 10)} />
      <SumRow label="Settles by" value={preview.settles_by.slice(0, 10)} />
      <Text style={s.label}>Pays{chosen ? `: ${chosen.text}` : ""}</Text>
      <Text style={s.mono} selectable>{preview.destination}</Text>
      <Text style={s.label}>What members read</Text>
      <Text style={s.declaration}>{preview.text}</Text>
      {sign.view}
    </>}
    {stuck && <Text style={at === PROPOSAL_PAGES.length - 1 ? s.error : s.note}>{stuck}</Text>}
    {here !== "check" ? <Btn label="Next" disabled={!!stuck} onPress={() => { setMsg(null); setAt(at + 1); }} />
      : asking && preview
        ? <Confirm
            title="Publish this proposal?"
            text={`"${preview.title}": ${btc(BigInt(preview.target_sats))} to ${preview.destination}, gathering until ${preview.closes.slice(0, 10)}. Once published it can't be changed: its wording and target are fixed by its fingerprint.`}
            yes="Publish this proposal" onYes={publish} onCancel={() => setAsking(false)} />
        : <Btn label={busy ? "Publishing…" : "Publish this proposal"} disabled={busy || !!problem || !sign.signed || !sign.wordsReady} onPress={() => setAsking(true)} />}
    {at > 0 && !asking && <Btn kind="second" label="Back a page" disabled={busy} onPress={() => setAt(at - 1)} />}
  </>;
}

/**
 * Publish a new version of the declaration. The Crowdlock keeps its identity,
 * its register and every lock; members are shown the reason and the changed
 * lines and asked whether they wish to sign it (spec/registration-format.md,
 * "Versioning"). Starts from the current text, so the founder edits rather
 * than retypes.
 */
function NewDeclarationVersion({ c, onChange }: { c: Extract<Loaded, { ok: true }>; onChange: () => void }) {
  const cur = c.versions[c.versions.length - 1];
  const [text, setText] = useState<string>(cur.text ?? "");
  const [reason, setReason] = useState("");
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const canonical = canonicalise(text);
  const sha = declarationHash(text);
  const changes = lineChanges(cur.text ?? "", canonical);
  const problem = versionProblem(c.versions, text, reason);
  const sign = useSignInto(c);
  const publish = async () => {
    setAsking(false); setBusy(true); setMsg(null);
    try {
      const today = new Date().toISOString().slice(0, 10);
      const r = await sign.signInto((prev: any) => rulesWithDeclarationVersion(prev, { sha256: sha, reason: reason.trim(), today }), { [sha]: canonical });
      setMsg({ ok: true, text: `Published as version ${cur.version + 1}. ${sign.posting(r)} Every member now sees it on this Crowdlock's page and is asked whether they wish to sign it.` });
      setReason("");
      onChange();
    } catch (e: any) { setMsg({ ok: false, text: String(e.message ?? e) }); }
    setBusy(false);
  };
  return <>
    <Text style={s.h2}>Publish a new version of the declaration</Text>
    <Text style={s.p}>Do this only if the words really must change, for example because a solicitor found a problem. It is version {cur.version} now; this would be version {cur.version + 1}.</Text>
    <Text style={s.note}>What stays the same: the Crowdlock, its fingerprint, every member's number, every signature (it still stands for the version it signed) and every lock, which keeps counting. New members sign the new version. Existing members are shown your reason and the changed lines and asked whether they wish to sign it; only members who have signed it can back purchases proposed after this.</Text>
    <Text style={s.label}>The new version</Text>
    <Input style={[s.input, { minHeight: 220, textAlignVertical: "top" }]} multiline value={text} onChangeText={setText} />
    <Text style={s.label}>Why it is changing (one line)</Text>
    <Input style={s.input} value={reason} onChangeText={setReason} placeholder="For example: a solicitor asked for clause 4 to be clearer" maxLength={300} />
    <Text style={s.label}>What changes</Text>
    <Changes changes={changes} />
    {problem ? <Text style={s.note}>{problem}</Text> : <Text style={s.note}>Its fingerprint will be {sha.slice(0, 12)}…</Text>}
    {sign.view}
    {msg && <Text style={msg.ok ? s.good : s.error}>{msg.text}</Text>}
    {asking && !problem
      ? <Confirm
          title={`Publish version ${cur.version + 1}?`}
          text="This can't be undone. The new text and your reason become part of this Crowdlock's public history, and every member is asked whether they wish to sign it."
          yes={`Publish version ${cur.version + 1}`} onYes={publish} onCancel={() => setAsking(false)} />
      : <Btn label={busy ? "Publishing…" : `Publish version ${cur.version + 1}`} kind="danger" disabled={busy || !!problem || !sign.signed || !sign.wordsReady} onPress={() => setAsking(true)} />}
  </>;
}
