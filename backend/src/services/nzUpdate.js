// Only the maintained NZ repository can be used for application updates.
// Check remotely as the service account; never send Git credentials to the browser.
const fs = require('fs');
const path = require('path');
const { execFile, execFileSync } = require('child_process');
const { promisify } = require('util');
const run = promisify(execFile);
const REPOSITORY = 'danielhickling/NZPagerMonitor';
const BRANCH = 'main';
const URLS = [
  'https://github.com/' + REPOSITORY + '.git',
  'git@github.com:' + REPOSITORY + '.git',
];
const SHA = /^[a-f0-9]{40}$/;

function gitEnvironment() {
  // Use a dedicated read-only deploy key if HTTPS is not suitable.
  return { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_ASKPASS: '/bin/false',
    SSH_ASKPASS: '/bin/false', GIT_SSH_COMMAND: 'ssh -o BatchMode=yes -o StrictHostKeyChecking=yes -o IdentitiesOnly=yes -i ~/.ssh/nz_pagermonitor' };
}
async function git(root, args, timeout = 5000) {
  const { stdout } = await run('git', ['-C', root, ...args], {
    env: gitEnvironment(), timeout, maxBuffer: 1024 * 1024,
  });
  return stdout.trim();
}

async function inspectCheckout(root, gitRun = git) {
  const result = { localHash: null, localCommits: null, localDate: null,
    nzBuild: null, repository: REPOSITORY, branch: BRANCH, ready: false, reason: null };
  try { result.nzBuild = fs.readFileSync(path.join(root, 'NZ_BUILD'), 'utf8').trim(); } catch (_) {}
  try {
    const top = await gitRun(root, ['rev-parse', '--show-toplevel']);
    if (fs.realpathSync(top) !== fs.realpathSync(root)) throw new Error('Not a separate NZ checkout');
    const url = await gitRun(root, ['remote', 'get-url', 'origin']);
    if (!URLS.includes(url)) {
      result.reason = 'Not the NZPagerMonitor Git checkout. Complete the one-time NZ Git migration; no upstream update will run.';
      return result;
    }
    const sha = await gitRun(root, ['rev-parse', 'HEAD']);
    if (!SHA.test(sha)) throw new Error('Invalid commit');
    result.localCommits = sha;
    result.localHash = sha.slice(0, 7);
    result.localDate = await gitRun(root, ['log', '-1', '--format=%cI']);
    if (await gitRun(root, ['rev-parse', '--abbrev-ref', 'HEAD']) !== BRANCH) {
      result.reason = 'The NZ checkout must be on main before updates.';
      return result;
    }
    if (!result.nzBuild) {
      result.reason = 'NZ build metadata is missing. Complete the one-time NZ Git migration.';
      return result;
    }
    if (await gitRun(root, ['status', '--porcelain', '--untracked-files=normal'])) {
      result.reason = 'The NZ checkout contains local source changes or untracked files. Review them over SSH; no files were changed.';
      return result;
    }
    result.ready = true;
  } catch (_) {
    result.reason = 'No usable NZPagerMonitor Git checkout. Complete the one-time NZ Git migration.';
  }
  return result;
}

async function getUpdateStatus(root, updateEnv, gitRun = git, canRestart = async () => {
  // Verify the existing scoped restart permission without invoking a restart.
  await run('sudo', ['-n', '-l', '/usr/bin/systemctl', 'restart', 'pagermonitor'], { timeout: 3000 });
}) {
  const local = await inspectCheckout(root, gitRun);
  const result = { ...local, remoteInfo: null, remoteError: null, updateAvailable: false,
    updateEnv: { ...updateEnv } };
  if (!updateEnv.supported) return result;
  if (!local.ready) {
    result.updateEnv = { ...updateEnv, supported: false, reason: local.reason };
    return result;
  }
  try { await canRestart(); }
  catch (_) {
    result.updateEnv = { ...updateEnv, supported: false,
      reason: 'The service account cannot restart pagermonitor without a password. Configure the scoped restart permission first.' };
    return result;
  }
  try {
    // ls-remote is read-only and respects the service user's SSH key/HTTPS credential helper.
    // No branch, URL or credential is accepted from the web request.
    const out = await gitRun(root, ['ls-remote', '--exit-code', 'origin', 'refs/heads/' + BRANCH], 20000);
    const [sha, ref] = out.split(/\s+/);
    if (!SHA.test(sha) || ref !== 'refs/heads/' + BRANCH) throw new Error('Invalid remote head');
    result.remoteInfo = { sha };
    result.updateAvailable = sha !== local.localCommits;
  } catch (_) {
    result.remoteError = 'Could not read NZPagerMonitor/main. Check network access and the service account’s GitHub permission or read-only deploy key.';
  }
  return result;
}

// Captured once at process startup so health checks cannot mistake a source
// checkout that has changed on disk for a successfully restarted server.
function startupIdentity(root) {
  let nzBuild = null, gitHash = null;
  try { nzBuild = fs.readFileSync(path.join(root, 'NZ_BUILD'), 'utf8').trim(); } catch (_) {}
  try {
    const read = (...args) => execFileSync('git', ['-C', root, ...args], { timeout: 3000, stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim();
    if (nzBuild && fs.realpathSync(read('rev-parse', '--show-toplevel')) === fs.realpathSync(root) &&
        URLS.includes(read('remote', 'get-url', 'origin'))) {
      const sha = read('rev-parse', 'HEAD');
      if (SHA.test(sha)) gitHash = sha;
    }
  } catch (_) {}
  return { nzBuild, gitHash };
}

const installed = startupIdentity(path.join(__dirname, '../../..'));
module.exports = { installed, startupIdentity, REPOSITORY, BRANCH, URLS, SHA, gitEnvironment, inspectCheckout, getUpdateStatus };
