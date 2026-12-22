// Builds the Microsoft Store package (MSIX) of the desktop app: docs/adr/0012, docs/29-microsoft-store.md.
//
//   bun run package:msix                  Store upload: unsigned, identity from msix/store-identity.json
//   bun run package:msix -- --test        Sideload test: test identity, signed with a local self-signed cert
//   ... --skip-build                      Reuse the last `tauri build` instead of building again
//
// Windows only. Needs the Windows SDK (makeappx.exe, signtool.exe). Output: src-tauri/target/msix/.
// The test certificate is made on first use in src-tauri/target/msix/ (git-ignored) and is never committed.

import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

const desktop = join(import.meta.dir, '..');
const tauriDir = join(desktop, 'src-tauri');
const outDir = join(tauriDir, 'target', 'msix');
const layout = join(outDir, 'layout');
const args = new Set(process.argv.slice(2));
const test = args.has('--test');

const TEST_IDENTITY = {
  name: 'Fretline.SideloadTest',
  publisher: 'CN=Fretline Sideload Test',
  publisherDisplayName: 'Fretline sideload test',
};

function fail(msg: string): never {
  console.error(`package-msix: ${msg}`);
  process.exit(1);
}

function run(cmd: string[], cwd = desktop): string {
  const r = Bun.spawnSync(cmd, { cwd, stdout: 'pipe', stderr: 'inherit' });
  const out = r.stdout.toString();
  if (r.exitCode !== 0) fail(`${cmd[0]} failed (${r.exitCode}):\n${out}`);
  return out;
}

/** makeappx.exe / signtool.exe from the newest installed Windows 10/11 SDK. */
function sdkTool(name: string): string {
  const bin = 'C:/Program Files (x86)/Windows Kits/10/bin';
  const versions = existsSync(bin)
    ? readdirSync(bin)
        .filter((v) => /^10\.\d+\.\d+\.\d+$/.test(v) && existsSync(join(bin, v, 'x64', name)))
        .sort((a, b) => Bun.semver.order(a.split('.').slice(1).join('.'), b.split('.').slice(1).join('.')))
    : [];
  const v = versions.at(-1);
  if (!v) fail(`${name} not found. Install the Windows SDK (winget install Microsoft.WindowsSDK.10.0.26100).`);
  return join(bin, v, 'x64', name);
}

/** MSIX versions have four parts, and the Store requires the last to be 0. */
function msixVersion(semver: string): string {
  const m = /^(\d+)\.(\d+)\.(\d+)/.exec(semver);
  if (!m) fail(`bad version ${semver}`);
  return `${m[1]}.${m[2]}.${m[3]}.0`;
}

const escapeXml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

function identity(): typeof TEST_IDENTITY {
  if (test) return TEST_IDENTITY;
  const id = JSON.parse(readFileSync(join(desktop, 'msix', 'store-identity.json'), 'utf8')) as typeof TEST_IDENTITY;
  const todo = Object.entries(id).filter(([k, v]) => k !== '//' && String(v).includes('TODO'));
  if (todo.length)
    fail(
      `msix/store-identity.json still has placeholders (${todo.map(([k]) => k).join(', ')}). Fill them from Partner Center, or pass --test.`,
    );
  return id;
}

/** Self-signed code-signing cert whose subject matches the test Publisher, kept outside git. */
function testCert(): { pfx: string; password: string } {
  const pfx = join(outDir, 'test-cert.pfx');
  const pwFile = join(outDir, 'test-cert.password');
  if (existsSync(pfx) && existsSync(pwFile)) return { pfx, password: readFileSync(pwFile, 'utf8').trim() };
  const password = crypto.randomUUID();
  const ps = [
    `$c = New-SelfSignedCertificate -Type Custom -Subject '${TEST_IDENTITY.publisher}' -KeyUsage DigitalSignature`,
    `-FriendlyName 'Fretline MSIX sideload test' -CertStoreLocation 'Cert:\\CurrentUser\\My' -NotAfter (Get-Date).AddYears(2)`,
    `-TextExtension @('2.5.29.37={text}1.3.6.1.5.5.7.3.3', '2.5.29.19={text}');`,
    `Export-PfxCertificate -Cert $c -FilePath '${pfx}' -Password (ConvertTo-SecureString '${password}' -Force -AsPlainText) | Out-Null;`,
    `Export-Certificate -Cert $c -FilePath '${join(outDir, 'test-cert.cer')}' | Out-Null;`,
    `Remove-Item ('Cert:\\CurrentUser\\My\\' + $c.Thumbprint)`,
  ].join(' ');
  run(['powershell', '-NoProfile', '-Command', ps]);
  writeFileSync(pwFile, password);
  console.log(`Made a test certificate: ${pfx}`);
  return { pfx, password };
}

if (process.platform !== 'win32') fail('MSIX packages are built on Windows.');
const conf = JSON.parse(readFileSync(join(tauriDir, 'tauri.conf.json'), 'utf8')) as { version: string; productName: string };
const id = identity();
const version = msixVersion(conf.version);

if (!args.has('--skip-build')) {
  // The exe only: the MSI/NSIS bundles and updater artifacts aren't used. The packaged app turns its own updater
  // off at run time (it has package identity), so the Store build is the same exe as the installers.
  run(['bun', 'run', 'tauri', 'build', '--no-bundle']);
}

const exe = join(tauriDir, 'target', 'release', 'fretline.exe');
const notices = join(tauriDir, 'notices', 'THIRD_PARTY_NOTICES.txt');
for (const f of [exe, notices]) if (!existsSync(f)) fail(`${f} is missing; run without --skip-build.`);

rmSync(layout, { recursive: true, force: true });
mkdirSync(join(layout, 'Assets'), { recursive: true });
copyFileSync(exe, join(layout, 'fretline.exe'));
// tauri.conf.json bundles it as a resource next to the exe, where About → licences reads it.
copyFileSync(notices, join(layout, 'THIRD_PARTY_NOTICES.txt'));
for (const icon of ['StoreLogo.png', 'Square44x44Logo.png', 'Square150x150Logo.png']) {
  copyFileSync(join(tauriDir, 'icons', icon), join(layout, 'Assets', icon));
}

const fill: Record<string, string> = {
  NAME: id.name,
  PUBLISHER: id.publisher,
  PUBLISHER_DISPLAY_NAME: id.publisherDisplayName,
  PRODUCT_NAME: conf.productName,
  DISPLAY_NAME: test ? `${conf.productName} (test)` : conf.productName,
  VERSION: version,
};
const manifest = readFileSync(join(desktop, 'msix', 'AppxManifest.xml'), 'utf8').replace(/\{\{(\w+)\}\}/g, (_, k: string) => {
  if (!(k in fill)) fail(`unknown manifest field {{${k}}}`);
  return escapeXml(fill[k]!);
});
writeFileSync(join(layout, 'AppxManifest.xml'), manifest);

const msix = join(outDir, `${conf.productName}_${version}_x64${test ? '_test' : ''}.msix`);
mkdirSync(dirname(msix), { recursive: true });
run([sdkTool('makeappx.exe'), 'pack', '/d', layout, '/p', msix, '/o']);

if (test) {
  const { pfx, password } = testCert();
  run([sdkTool('signtool.exe'), 'sign', '/fd', 'SHA256', '/f', pfx, '/p', password, msix]);
  console.log(`\nSigned test package: ${msix}`);
  console.log('Trust the test certificate once (admin PowerShell), then install:');
  console.log(`  Import-Certificate -FilePath '${join(outDir, 'test-cert.cer')}' -CertStoreLocation Cert:\\LocalMachine\\TrustedPeople`);
  console.log(`  Add-AppxPackage '${msix}'`);
} else {
  console.log(`\nStore package (unsigned; the Store signs it): ${msix}`);
}
