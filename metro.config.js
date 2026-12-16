const os = require("os");
const { getDefaultConfig } = require("expo/metro-config");
const { withNativeWind } = require("nativewind/metro");

const config = getDefaultConfig(__dirname);
config.maxWorkers = Math.min(2, os.cpus().length);

module.exports = withNativeWind(config, { input: "./global.css" });

