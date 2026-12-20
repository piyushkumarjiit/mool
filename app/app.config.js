const { withAndroidManifest } = require("expo/config-plugins");

const LOCAL_RELAY_HOSTS = new Set(["10.0.2.2", "localhost", "127.0.0.1"]);

/** Return true when the build points at a plain-HTTP local mock relay (device tests only). */
function targetsLocalHttpRelay(relayUrl) {
  if (!relayUrl) return false;
  try {
    const url = new URL(relayUrl);
    return url.protocol === "http:" && LOCAL_RELAY_HOSTS.has(url.hostname);
  } catch {
    return false;
  }
}

// Release builds block cleartext HTTP; allow it only for device-test builds against the mock relay.
module.exports = ({ config }) =>
  targetsLocalHttpRelay(process.env.EXPO_PUBLIC_RELAY_URL)
    ? withAndroidManifest(config, (mod) => {
        mod.modResults.manifest.application[0].$["android:usesCleartextTraffic"] = "true";
        return mod;
      })
    : config;
