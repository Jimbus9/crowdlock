// More → Advanced: your own block explorer and relays (src/advanced.mjs).
import { applyAdvanced, testExplorer, tidyExplorer, tidyRelay, GENESIS, publicExplorer } from "../src/advanced.mjs";
import { EXPLORERS, BACKUP_EXPLORERS } from "../src/wallet/esplora.mjs";
import { withMyRelays } from "../src/relays.mjs";
import { explorerFor } from "../src/crowdlocks.mjs";

let failures = 0;
const check = (what, ok, detail = "") => { if (!ok) failures++; console.log(`${ok ? "PASS" : "FAIL"}  ${what.padEnd(70)} ${detail}`); };

check("An https explorer address is tidied", tidyExplorer(" https://node.example/api/ ") === "https://node.example/api");
check("…plain http is refused (the app can't use it)", tidyExplorer("http://umbrel.local:3006/api") === null);
check("A wss relay is tidied; anything else refused", tidyRelay("WSS://Relay.Example/") === "wss://relay.example" && tidyRelay("https://relay.example") === null);

const node = (genesis, height = "120000", status = 200) => async (url) => {
  if (status !== 200) return new Response("no", { status });
  if (url.endsWith("/block-height/0")) return new Response(genesis, { status: 200 });
  if (url.endsWith("/blocks/tip/height")) return new Response(height, { status: 200 });
  return new Response("?", { status: 404 });
};
const ok = await testExplorer("https://node.example/api", "testnet4", node(GENESIS.testnet4));
check("An explorer on the right network is accepted, with its height", ok.ok && ok.height === 120000);
const wrong = await testExplorer("https://node.example/api", "testnet4", node(GENESIS.mainnet));
check("…one on another network is refused, and says which", !wrong.ok && /mainnet/.test(wrong.problem));
const junk = await testExplorer("https://node.example/api", "mainnet", node("<html>hello</html>"));
check("…a site that isn't an explorer is refused", !junk.ok && /not like a block explorer/.test(junk.problem));
const down = await testExplorer("https://node.example/api", "mainnet", node("", "", 502));
check("…and one that errors says so", !down.ok && /502/.test(down.problem));
const thrown = await testExplorer("https://node.example/api", "mainnet", async () => { throw new Error("network down"); });
check("…as does one that can't be reached", !thrown.ok && /didn't answer/.test(thrown.problem));

const pub = publicExplorer("testnet4");
const c = { network: "testnet4" };
applyAdvanced({ explorer: "https://node.example/api", onlyMine: false, relays: ["wss://mine.example"] }, "testnet4");
check("Your explorer is asked first, the public one is its backup", explorerFor(c) === "https://node.example/api" && BACKUP_EXPLORERS["https://node.example/api"] === pub);
check("Your relays are added to every list, never replacing it", JSON.stringify(withMyRelays(["wss://a.example"])) === JSON.stringify(["wss://a.example", "wss://mine.example"]));
check("…and not twice", withMyRelays(["wss://mine.example"]).length === 1);
applyAdvanced({ explorer: "https://node.example/api", onlyMine: true, relays: [] }, "testnet4");
check("\"Wait for mine\": no public backup at all", explorerFor(c) === "https://node.example/api" && !BACKUP_EXPLORERS["https://node.example/api"]);
check("…the other network is untouched", EXPLORERS.mainnet === publicExplorer("mainnet"));
applyAdvanced({ explorer: null, onlyMine: false, relays: [] }, "testnet4");
check("Clearing it goes back to the public explorer and its backup", explorerFor(c) === pub && BACKUP_EXPLORERS[pub] && !("https://node.example/api" in BACKUP_EXPLORERS));
check("…and your relays are gone from the lists", withMyRelays(["wss://a.example"]).length === 1);

console.log("-".repeat(80));
process.exit(failures === 0 ? 0 : 1);
