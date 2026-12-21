// This build's own settings: the one file that differs between builds of the
// Crowdlock app. Everything else in the app is the Crowdlock method and is the
// same for every build.
//
// This is The Kop Fund's build.

/**
 * The Crowdlocks this build starts with, by the name the phone files each
 * under (PINNED in ./crowdlocks.mjs). Anything else, the fan adds. Nothing is
 * asked of these addresses but a spare copy of the members' records.
 */
export const STARTING_LIST = [
  "https://thekopfund.org/crowdlocks/kop-fund.json",
  "https://crowdlock.org/crowdlocks/kop-fund-testnet4.json",
];

/**
 * Addresses that have moved, old → new. On every start the app refiles what
 * the phone saved under an old address (lock terms, co-signer keys seen) to
 * the new one; see ./moves.mjs. Never remove a line: a phone that skipped
 * every update in between still needs it.
 */
export const MOVED_ADDRESSES = [
  // 13 November 2026: the method repository was renamed from fanfund.
  ["https://jimbus9.github.io/fanfund/", "https://jimbus9.github.io/crowdlock/"],
  // 13 November 2026: The Kop Fund moved to its own domain.
  ["https://jimbus9.github.io/the-kop-fund/", "https://thekopfund.org/"],
  // 14 November 2026: the method's site moved to its own domain.
  ["https://jimbus9.github.io/crowdlock/", "https://crowdlock.org/"],
  // 21 December 2026: opened by its signed link, each of the two above was
  // filed under its fingerprint as well, and so listed twice.
  ["crowdlock:3a0a0bca96ec2161d98ff9da05ae885d6b8d68e55ed412bc85dcc7fb16209b96", "https://thekopfund.org/crowdlocks/kop-fund.json"],
  ["crowdlock:29f943a5bf2c110200cb33d0299b00960b19f10f1942d14699aec154b39316df", "https://crowdlock.org/crowdlocks/kop-fund-testnet4.json"],
];

/** Where the app links the counting rule: the method's published spec. */
export const COUNTING_RULE_URL = "https://crowdlock.org/spec/counting-rule.html#the-minimum";

/**
 * Where the test app is downloaded from. The app for real bitcoin shows this
 * only to founders, maintainers and co-signers, for practising with test money.
 */
// Each test build is a release of its own (app.yml), so this lists the newest.
export const TEST_APP_URL = "https://crowdlock.org/get/test/";
