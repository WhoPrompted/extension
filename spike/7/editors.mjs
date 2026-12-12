// Spike #7: install the editors (vendor installer / archive), prove each executable runs as Node (ELECTRON_RUN_AS_NODE=1),
// and check whether its path stays the same across versions. Writes editors.json. Never merged.
// Usage: node editors.mjs <workdir> [vscode,vscodium,windsurf,cursor]
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';

const work = process.argv[2];
const want = (process.argv[3] || 'vscode,vscodium,windsurf,cursor').split(',');
const P = process.platform;
mkdirSync(work, { recursive: true });
const out = {};
const log = (...m) => console.log(...m);

const getJson = async (url) => {
  const h = process.env.GITHUB_TOKEN && url.includes('api.github.com') ? { authorization: `Bearer ${process.env.GITHUB_TOKEN}` } : {};
  const r = await fetch(url, { headers: h });
  if (!r.ok) throw new Error(`${url}: ${r.status}`);
  return r.json();
};
// curl follows redirects and retries; returns the final URL so the version can be read from the file name.
const download = (url, dest) => {
  try {
    return execFileSync('curl', ['-fsSL', '--retry', '3', '-o', dest, '-w', '%{url_effective}', url], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  } catch (e) {
    throw new Error(`curl ${url}: exit ${e.status} ${String(e.stderr).slice(0, 300)}`);
  }
};

const asNode = (exe) => {
  const r = spawnSync(exe, ['-e', 'console.log(JSON.stringify({electron:process.versions.electron,node:process.versions.node}))'], { env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' }, encoding: 'utf8', timeout: 60_000 });
  return r.status === 0 ? JSON.parse(r.stdout.trim().split('\n').pop()) : { error: `exit ${r.status} ${r.error?.code ?? ''} ${String(r.stderr).slice(0, 200)}` };
};

// ---- Windows: Inno Setup installers, per-user ----
const programs = () => join(process.env.LOCALAPPDATA, 'Programs');
const ls = () => (existsSync(programs()) ? readdirSync(programs()) : []);
const rootExe = (dir) => {
  const c = readdirSync(dir).filter((f) => /\.exe$/i.test(f) && !/unins|uninstall|update/i.test(f)).map((f) => join(dir, f));
  return c.sort((x, y) => statSync(y).size - statSync(x).size)[0];
};
const installWin = (installer) => {
  const r = spawnSync(installer, ['/VERYSILENT', '/SUPPRESSMSGBOXES', '/NORESTART', '/MERGETASKS=!runcode'], { timeout: 900_000 });
  if (r.status !== 0) throw new Error(`installer exit ${r.status} ${r.error?.code ?? ''}`);
};

// ---- macOS / Linux: archives ----
const macExe = (app) => {
  const name = execFileSync('plutil', ['-extract', 'CFBundleExecutable', 'raw', join(app, 'Contents', 'Info.plist')], { encoding: 'utf8' }).trim();
  return join(app, 'Contents', 'MacOS', name);
};
const findApp = (dir) => readdirSync(dir).find((f) => f.endsWith('.app'));
function unpackMac(file, dest) {
  mkdirSync(dest, { recursive: true });
  if (file.endsWith('.dmg')) {
    const mp = dest + '-mnt';
    mkdirSync(mp, { recursive: true });
    execFileSync('hdiutil', ['attach', '-nobrowse', '-readonly', '-mountpoint', mp, file], { stdio: 'pipe' });
    try {
      const app = findApp(mp);
      execFileSync('ditto', [join(mp, app), join(dest, app)]);
    } finally {
      execFileSync('hdiutil', ['detach', mp, '-force'], { stdio: 'pipe' });
    }
  } else execFileSync('ditto', ['-x', '-k', file, dest]);
  return join(dest, findApp(dest));
}

// Each source: how to fetch a given version (VS Code, VSCodium have older ones; Windsurf and Cursor only "latest").
async function sources() {
  const s = {};
  if (want.includes('vscode')) {
    const v = await getJson('https://update.code.visualstudio.com/api/releases/stable');
    const plat = { win32: 'win32-x64-user', darwin: 'darwin-arm64', linux: 'linux-x64' }[P];
    s.vscode = { versions: [v[0], v[1]].map((x) => ({ label: x, url: `https://update.code.visualstudio.com/${x}/${plat}/stable` })) };
  }
  if (want.includes('vscodium')) {
    const rel = await getJson('https://api.github.com/repos/VSCodium/vscodium/releases?per_page=3');
    const re = { win32: /^VSCodiumUserSetup-x64-.*\.exe$/, darwin: /^VSCodium-darwin-arm64-.*\.zip$/ }[P];
    if (re) s.vscodium = { versions: [rel[0], rel[1]].map((r) => ({ label: r.tag_name, ...((a) => ({ url: a.browser_download_url, name: a.name }))(r.assets.find((a) => re.test(a.name))) })) };
  }
  if (want.includes('windsurf') && P !== 'linux') {
    const plat = { win32: 'win32-x64-user', darwin: 'darwin-arm64' }[P];
    const j = await getJson(`https://windsurf-stable.codeium.com/api/update/${plat}/stable/latest`);
    s.windsurf = { versions: [{ label: `${j.windsurfVersion} (VS Code ${j.productVersion})`, url: j.url }], noOlder: 'the update API serves only the latest build and no version list was found' };
  }
  if (want.includes('cursor') && P !== 'linux') {
    const plat = { win32: 'win32-x64-user', darwin: 'darwin-arm64' }[P];
    s.cursor = { versions: [{ label: 'latest', url: `https://api2.cursor.sh/updates/download/golden/${plat}/cursor/latest` }], noOlder: 'the update API serves only the latest build and no version list was found' };
  }
  return s;
}

for (const [name, src] of Object.entries(await sources())) {
  const rec = { versions: src.versions.map((v) => v.label) };
  out[name] = rec;
  try {
    const [cur, prev] = src.versions;
    const fetchOne = (v) => {
      const dir = join(work, `${name}-${v.label.replace(/\W+/g, '_')}`);
      mkdirSync(dir, { recursive: true });
      const f = join(dir, 'download.bin');
      const final = download(v.url, f);
      const file = join(dir, v.name || basename(new URL(final).pathname)); // GitHub release downloads redirect to a UUID path, so they carry their own name
      renameSync(f, file);
      rec['file_' + v.label] = basename(file);
      return { file, dir };
    };
    if (P === 'win32') {
      const before = new Set(ls());
      let exe;
      let prevExe;
      if (prev) {
        installWin(fetchOne(prev).file);
        const dirs = ls().filter((d) => !before.has(d));
        if (dirs.length !== 1) throw new Error(`could not tell which folder the installer made: ${dirs}`);
        rec.install_dir = join(programs(), dirs[0]);
        prevExe = rootExe(rec.install_dir);
      }
      const mid = new Set(ls());
      installWin(fetchOne(cur).file);
      const newDirs = ls().filter((d) => !mid.has(d));
      if (!prev) {
        const dirs = ls().filter((d) => !before.has(d));
        if (dirs.length !== 1) throw new Error(`could not tell which folder the installer made: ${dirs}`);
        rec.install_dir = join(programs(), dirs[0]);
      }
      exe = rootExe(rec.install_dir);
      rec.exe = exe;
      rec.path_stability = prev
        ? { checked: `installed ${prev.label} then ${cur.label} with the vendor installer`, previous_exe: prevExe, current_exe: exe, same_path: prevExe === exe, new_folders_after_update: newDirs }
        : { checked: 'not determined', why: src.noOlder };
    } else if (P === 'darwin') {
      const curApp = unpackMac(fetchOne(cur).file, join(work, name, 'current'));
      rec.exe = macExe(curApp);
      rec.app = curApp;
      if (prev) {
        const prevApp = unpackMac(fetchOne(prev).file, join(work, name, 'previous'));
        const rel = (app) => `${basename(app)}/${macExe(app).slice(app.length + 1)}`;
        rec.path_stability = { checked: `unpacked ${prev.label} and ${cur.label}; compared the executable path inside the app bundle. The in-app updater was not run (headless).`, previous_rel: rel(prevApp), current_rel: rel(curApp), same_relative_path: rel(prevApp) === rel(curApp) };
      } else rec.path_stability = { checked: 'not determined', why: src.noOlder };
    } else {
      const dir = join(work, name, 'current');
      mkdirSync(dir, { recursive: true });
      execFileSync('tar', ['-xzf', fetchOne(cur).file, '-C', dir]);
      const top = readdirSync(dir)[0];
      rec.exe = join(dir, top, 'code');
      rec.path_stability = { checked: 'not determined', why: 'the tar.gz has no installer; the .deb path (/usr/share/code/code) was not installed here' };
    }
    rec.runs_as_node = asNode(rec.exe);
    log(name, JSON.stringify(rec));
  } catch (e) {
    rec.error = String(e.message || e).slice(0, 500);
    log(name, 'FAILED', rec.error);
  }
}
writeFileSync(join(work, 'editors.json'), JSON.stringify(out, null, 1));
