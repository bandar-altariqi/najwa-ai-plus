// Najwa AI — © 2026 Bandar Altariqi. All rights reserved.
// Licensed under the Najwa AI License (see LICENSE): non-commercial use only;
// keep the Najwa AI name and the "Najwa AI by Bandar Altariqi" credit; no rebranding.

// electron-builder afterSign hook (package.json build.afterSign): signs the
// Mac app with Plus's own certificate, when the build has one.
//
// Why: the app keeps its key for API keys and the sync passphrase in the
// macOS keychain ("Najwa AI Plus Safe Storage"), and the keychain only hands
// it to the app that made it, going by the app's signature. Without a fixed
// certificate each build is signed ad hoc, looks like a different app, and
// macOS asks for the Mac's password after every update. Signed with the same
// certificate every time, "Always Allow" is asked once and then sticks.
//
// The certificate is self-signed (no Apple account needed). The workflow
// imports it from the MAC_SIGN_P12 / MAC_SIGN_PASSWORD repository secrets
// and sets MAC_SIGN_IDENTITY and MAC_SIGN_KEYCHAIN; without them the app
// stays signed ad hoc, as before. See docs/MAC-SIGNING.md.

'use strict';

const path = require('path');
const { execFileSync } = require('child_process');

// The codesign commands for one app (exported for the tests).
function signCommands(app, { identity, keychain }) {
  const sign = ['--force', '--sign', identity, '--timestamp=none'];
  if (keychain) sign.push('--keychain', keychain);
  return [
    ['codesign', [...sign, app]],
    ['codesign', ['--verify', '--deep', '--strict', app]]
  ];
}

async function afterSign(context, { env = process.env, run = execFileSync, log = console.log } = {}) {
  if (context.electronPlatformName !== 'darwin') return false;
  const identity = env.MAC_SIGN_IDENTITY;
  if (!identity) {
    log('mac-sign: no MAC_SIGN_IDENTITY, the app stays signed ad hoc');
    return false;
  }
  const app = path.join(context.appOutDir, `${context.packager.appInfo.productFilename}.app`);
  // Only the app itself: its helpers and libraries keep the signatures they
  // have. The keychain goes by the app's own (main process) signature.
  for (const [cmd, args] of signCommands(app, { identity, keychain: env.MAC_SIGN_KEYCHAIN })) {
    run(cmd, args, { stdio: 'inherit' });
  }
  log(`mac-sign: ${path.basename(app)} signed with "${identity}"`);
  return true;
}

module.exports = afterSign;
module.exports.default = afterSign;
module.exports.signCommands = signCommands;
