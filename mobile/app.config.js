// app.json is the configuration. This file only adds Google's file for Android push (QA-632), which is
// not in the repo: it is a file secret (GOOGLE_SERVICES_JSON) of the EAS environment. A build without
// it works, but can't receive push on Android.
module.exports = ({ config }) =>
  process.env.GOOGLE_SERVICES_JSON ? { ...config, android: { ...config.android, googleServicesFile: process.env.GOOGLE_SERVICES_JSON } } : config;
