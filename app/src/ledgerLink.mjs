// Finding a Ledger, and giving up on one that never answers.
//
// The Bitcoin library (@bitcoinerlab/descriptors) talks to a Ledger through
// Ledger's Device Management Kit by itself since its version 3.3.0. Until then
// an adapter of our own, here, carried the messages between the two.
//
// Everything here takes the kit as an argument, so the tests can drive it with
// a pretend one and nothing depends on React Native. None of it sees a key.

/**
 * Give a step that may never answer a time limit. A connection that went stale
 * (a cable replugged, the phone asleep for hours) can leave the kit waiting
 * for ever with nothing on screen; this turns that into an error, so the app
 * can say so and start the kit afresh. `onTimeout` runs once, only on a timeout.
 */
export function withTimeout(promise, ms, message, onTimeout) {
  let timer;
  const limit = new Promise((_, reject) => {
    timer = setTimeout(() => {
      try { onTimeout?.(); } catch {}
      reject(new Error(message));
    }, ms);
  });
  return Promise.race([promise, limit]).finally(() => clearTimeout(timer));
}

/**
 * Find a Ledger: the one saved before (same id), or any Ledger plugged in by
 * cable — a cable is unambiguous. Which Ledger it really is gets checked after
 * connecting, by its fingerprint, so the wrong one is refused either way.
 * Resolves with the kit's device, or rejects after `timeoutMs`.
 *
 * It listens on the cable and on Bluetooth separately, with the kit's
 * `listenToAvailableDevices` (the kit's Bluetooth transport does its scanning
 * there, not in `startDiscovering`), so Bluetooth being off or not allowed
 * can't stop a Ledger on a cable being found. When both fail, or time runs
 * out, the reason is the last error seen, if any.
 */
export function findLedger(dmk, { deviceId, timeoutMs = 20000, guessAfterMs = 3000, usb = "RN_HID", ble = "RN_BLE" } = {}) {
  return new Promise((resolve, reject) => {
    let done = false, failed = 0, lastError = null, guess = null;
    const subs = [];
    const finish = (fn, v) => {
      if (done) return; done = true;
      clearTimeout(timer); clearTimeout(guess);
      // Unsubscribing may have to wait until subscribe() has returned.
      setTimeout(() => { for (const s of subs) try { s?.unsubscribe(); } catch {} }, 0);
      Promise.resolve(dmk.stopDiscovering()).catch(() => {});
      fn(v);
    };
    const notFound = () => lastError ?? new Error("Couldn't find your Ledger. Keep it unlocked and close to the phone (or plugged in), then try again.");
    const timer = setTimeout(() => finish(reject, notFound()), timeoutMs);
    for (const transport of [usb, ble]) {
      subs.push(dmk.listenToAvailableDevices({ transport }).subscribe({
        next: (list) => {
          const all = Array.isArray(list) ? list : [list];
          const hit = all.find((d) => d.id === deviceId || d.transport === usb);
          if (hit) return finish(resolve, hit);
          // A Ledger set up over the cable is remembered under the cable's id, and
          // shows up over Bluetooth under another. Take the first one seen if the
          // remembered one doesn't appear shortly; its fingerprint is checked next.
          if (all[0] && !guess) guess = setTimeout(() => finish(resolve, all[0]), guessAfterMs);
        },
        error: (e) => {
          lastError = e instanceof Error ? e : new Error(String(e?.message ?? e?._tag ?? e));
          if (++failed === 2) finish(reject, notFound());
        },
      }));
    }
  });
}
