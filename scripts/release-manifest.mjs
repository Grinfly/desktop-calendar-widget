import { readFileSync, writeFileSync, mkdirSync, copyFileSync } from 'node:fs';
import { join } from 'node:path';

const read = p => readFileSync(p, 'utf8').trim();
const conf = JSON.parse(read('src-tauri/tauri.conf.json'));
const version = conf.version;
if (!/^\d+\.\d+\.\d+$/.test(version) || JSON.parse(read('package.json')).version !== version ||
    !read('src/lib/version.ts').includes('APP_VERSION = "' + version + '"') ||
    !read('src-tauri/Cargo.toml').replaceAll('\r', '').startsWith('[package]\nname = "desktop-calendar-widget"\nversion = "' + version + '"')) {
  throw Error('请同步应用版本号');
}
const tag = 'v' + version;
if (process.env.GITHUB_REF_TYPE === 'tag' && process.env.GITHUB_REF_NAME !== tag) throw Error('标签与版本不匹配');
const name = 'CanDo_' + version + '_x64-setup.exe';
const source = join('src-tauri/target/release/bundle/nsis', name);
const dir = join('release-artifacts', tag);
const signature = read(source + '.sig');
if (!signature) throw Error('更新签名为空');
const url = 'https://github.com/Grinfly/desktop-calendar-widget/releases/download/' + tag + '/' + name;
const manifest = {
  version, notes: read('docs/release-notes.txt'), pub_date: new Date().toISOString(),
  platforms: { 'windows-x86_64': { signature, url } }
};
mkdirSync(dir,{recursive:true});
for (const suffix of ['', '.sig']) copyFileSync(source + suffix, join(dir, name + suffix));
writeFileSync(join(dir, 'latest.json'), JSON.stringify(manifest, null, 2) + '\n');
console.log(dir);
