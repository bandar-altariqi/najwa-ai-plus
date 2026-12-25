// Najwa AI — © 2026 Bandar Altariqi. All rights reserved.
// Licensed under the Najwa AI License (see LICENSE): non-commercial use only;
// keep the Najwa AI name and the "Najwa AI by Bandar Altariqi" credit; no rebranding.

// Started from the app menu, Finder or systemd, the app gets a short PATH
// without the folders a terminal adds (nvm, ~/.local/bin, Homebrew), so
// connectors such as "npx …" and the agent's commands weren't found. Read the
// PATH of the user's login shell once and put its folders first.

'use strict';

const { execFile } = require('child_process');
const os = require('os');

const MARK = '__NAJWA_PATH__';

function mergePaths(loginPath, currentPath) {
  return [...new Set([...String(loginPath || '').split(':'), ...String(currentPath || '').split(':')].filter(Boolean))].join(':');
}

function loadLoginPath({ env = process.env, platform = process.platform, run = execFile } = {}) {
  if (platform === 'win32') return Promise.resolve(false);
  let shell = env.SHELL;
  try { shell = shell || os.userInfo().shell; } catch {}
  shell = shell || '/bin/sh';
  return new Promise((resolve) => {
    // -i as well: nvm and most PATH lines live in ~/.bashrc / ~/.zshrc.
    run(shell, ['-ilc', `printf '${MARK}%s${MARK}' "$PATH"`], { encoding: 'utf8', timeout: 8000 }, (err, out) => {
      const m = String(out || '').match(new RegExp(`${MARK}(.*?)${MARK}`));
      if (!m || !m[1]) return resolve(false);
      env.PATH = mergePaths(m[1], env.PATH);
      resolve(true);
    });
  });
}

module.exports = { loadLoginPath, mergePaths };
