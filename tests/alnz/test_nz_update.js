const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { getUpdateStatus, inspectCheckout, startupIdentity, URLS } = require('../../backend/src/services/nzUpdate');
const root = path.resolve(__dirname, '../..');
const common = path.join(root, 'tools/nz/update-common.sh');
const sha = 'a'.repeat(40), latest = 'b'.repeat(40);
const host = { mode: 'host', supported: true };
const fakeGit = (dir, overrides = {}) => async (_root, args) => {
  const cmd = args.join(' ');
  const answers = {
    'rev-parse --show-toplevel': dir,
    'remote get-url origin': URLS[0],
    'rev-parse HEAD': sha,
    'log -1 --format=%cI': '2026-12-24T12:00:00+13:00',
    'rev-parse --abbrev-ref HEAD': 'main',
    'status --porcelain --untracked-files=normal': '',
    'ls-remote --exit-code origin refs/heads/main': latest + '\trefs/heads/main',
    ...overrides,
  };
  assert.ok(Object.hasOwn(answers, cmd), 'unexpected Git operation: ' + cmd);
  if (answers[cmd] instanceof Error) throw answers[cmd];
  return answers[cmd];
};
function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nz-update-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.writeFileSync(path.join(dir, 'NZ_BUILD'), '20261224-010\n');
  return dir;
}
test('NZ update status only checks main through the backend connection', async t => {
  const dir = fixture(t);
  const info = await getUpdateStatus(dir, host, fakeGit(dir), async () => {});
  assert.equal(info.repository, 'danielhickling/NZPagerMonitor');
  assert.equal(info.branch, 'main');
  assert.equal(info.localCommits, sha);
  assert.equal(info.remoteInfo.sha, latest);
  assert.equal(info.updateAvailable, true);
  const current = await getUpdateStatus(dir, host, fakeGit(dir, {
    'ls-remote --exit-code origin refs/heads/main': sha + '\trefs/heads/main'
  }), async () => {});
  assert.equal(current.updateAvailable, false);
});
test('upstream/origin credential URLs, dirty files, non-main and missing checkout fail closed', async t => {
  const dir = fixture(t);
  for (const overrides of [
    { 'remote get-url origin': 'https://github.com/Dj3ky/PagerMonitor.git' },
    { 'remote get-url origin': 'https://token@github.com/danielhickling/NZPagerMonitor.git' },
    { 'rev-parse --abbrev-ref HEAD': 'feature' },
    { 'status --porcelain --untracked-files=normal': ' M backend/src/index.js' },
    { 'rev-parse --show-toplevel': '/missing' },
  ]) {
    const check = await getUpdateStatus(dir, host, fakeGit(dir, overrides), async () => {
      throw new Error('must not check credentials/restart for unsupported checkout');
    });
    assert.equal(check.updateEnv.supported, false);
    assert.equal(check.remoteInfo, null);
    assert.equal(check.updateAvailable, false);
    assert.ok(!JSON.stringify(check).includes('token@'));
  }
});
test('private repo/network or missing sudo permission does not appear up-to-date', async t => {
  const dir = fixture(t);
  const blocked = await getUpdateStatus(dir, host, fakeGit(dir), async () => { throw new Error('sudo refused'); });
  assert.equal(blocked.updateEnv.supported, false);
  const unreachable = await getUpdateStatus(dir, host, fakeGit(dir, {
    'ls-remote --exit-code origin refs/heads/main': new Error('permission denied token example')
  }), async () => {});
  assert.equal(unreachable.remoteInfo, null);
  assert.equal(unreachable.updateAvailable, false);
  assert.ok(unreachable.remoteError);
  assert.ok(!JSON.stringify(unreachable).includes('token example'));
  const docker = await getUpdateStatus(dir, { mode: 'docker', supported: false }, fakeGit(dir), async () => {
    throw new Error('must not query sudo in Docker');
  });
  assert.equal(docker.updateEnv.supported, false);
});
test('real Git checkout identity and shell source guard agree', async t => {
  const dir = fixture(t);
  const g = (...args) => execFileSync('git', ['-C', dir, ...args], { stdio: 'pipe' }).toString().trim();
  g('init', '-b', 'main');
  g('add', 'NZ_BUILD');
  g('-c', 'user.name=NZ Test', '-c', 'user.email=test@example.invalid', 'commit', '-m', 'NZ build');
  g('remote', 'add', 'origin', URLS[1]);
  const initial = g('rev-parse', 'HEAD');
  const guard = () => execFileSync('bash', ['-c', 'source "$1"; assert_nz_checkout "$2"', 'guard', common, dir], { stdio: 'pipe' });
  guard();
  assert.equal((await inspectCheckout(dir)).ready, true);
  assert.equal(startupIdentity(dir).gitHash, initial);
  fs.appendFileSync(path.join(dir, 'NZ_BUILD'), 'changed');
  assert.throws(guard);
  assert.equal((await inspectCheckout(dir)).ready, false);
  g('checkout', '--', 'NZ_BUILD');
  g('remote', 'set-url', 'origin', 'https://github.com/Dj3ky/PagerMonitor.git');
  assert.throws(guard);
  assert.equal(startupIdentity(dir).gitHash, null);
});
test('migration copies ignored data, not old source or active SQLite sidecars', t => {
  const dir = fixture(t);
  const old = path.join(dir, 'old'), fresh = path.join(dir, 'new');
  const write = (base, rel, val) => {
    const f = path.join(base, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, val);
  };
  const read = (base, rel) => fs.readFileSync(path.join(base, rel), 'utf8');
  write(fresh, '.gitignore', 'backend/data/*\n!backend/data/linz/\nbackend/data/linz/*\n!backend/data/linz/*.py\n');
  write(fresh, 'backend/data/linz/nz_linz.py', 'new python');
  const g = (...args) => execFileSync('git', ['-C', fresh, ...args], { stdio: 'pipe' });
  g('init', '-b', 'main'); g('add', '.');
  g('-c', 'user.name=NZ Test', '-c', 'user.email=test@example.invalid', 'commit', '-m', 'source');
  write(old, 'backend/data/linz/nz_linz.py', 'old python');
  write(old, 'backend/data/linz/nz_addresses.db', 'local LINZ');
  write(old, 'backend/data/linz/local.zip', 'dataset');
  write(old, 'backend/data/pagermonitor.db', 'live SQLite');
  write(old, 'backend/data/pagermonitor.db-wal', 'WAL');
  write(old, 'backend/data/archive.db', 'archive SQLite');
  execFileSync('python3', [path.join(root, 'tools/nz/copy-runtime-data.py'), old, fresh]);
  assert.equal(read(fresh, 'backend/data/linz/nz_linz.py'), 'new python');
  assert.equal(read(fresh, 'backend/data/linz/nz_addresses.db'), 'local LINZ');
  assert.equal(read(fresh, 'backend/data/linz/local.zip'), 'dataset');
  for (const name of ['pagermonitor.db', 'pagermonitor.db-wal', 'archive.db']) {
    assert.equal(fs.existsSync(path.join(fresh, 'backend/data', name)), false);
  }
  assert.equal(g('status', '--porcelain').toString(), '');
});
test('web UI has no upstream update check or arbitrary remote update command', () => {
  const files = ['frontend/src/App.jsx', 'frontend/src/components/admin/UpdatePanel.jsx',
    'frontend/src/components/admin/SdrClients.jsx', 'frontend/src/components/admin/AdminPanel.jsx',
    'frontend/src/components/admin/ClientSettings.jsx'];
  for (const file of files) {
    assert.doesNotMatch(fs.readFileSync(path.join(root, file), 'utf8'), /dj3ky\/pagermonitor/i);
  }
  assert.match(fs.readFileSync(path.join(root, files[1]), 'utf8'), /health\.gitHash === restartSha\.current/);
  assert.match(fs.readFileSync(path.join(root, 'backend/src/routes/admin.js'), 'utf8'), /command === 'update'\) return res\.status\(409\)/);
});
