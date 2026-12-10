// Shared workspace packages (@mool/schema, @mool/search-core) ship TypeScript
// sources with NodeNext-style `./foo.js` relative imports. Metro does not map
// those to `./foo.ts`, so retry relative `.js` imports without the extension.
const { getDefaultConfig } = require("expo/metro-config");

const config = getDefaultConfig(__dirname);

config.resolver.resolveRequest = (context, moduleName, platform) => {
  if (moduleName.startsWith(".") && moduleName.endsWith(".js")) {
    try {
      return context.resolveRequest(context, moduleName, platform);
    } catch {
      return context.resolveRequest(context, moduleName.slice(0, -3), platform);
    }
  }
  return context.resolveRequest(context, moduleName, platform);
};

module.exports = config;
