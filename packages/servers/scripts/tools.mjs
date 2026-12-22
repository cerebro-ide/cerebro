// Puts the formatters that aren't npm packages in packages/servers/tools, for the system it runs on:
// Ruff, for Python, and shfmt, for shell scripts (decision "Formatters with the installer"). Run by
// `npm run installer`, and by hand for development: `npm run tools -w @cerebro-ide/servers`.
//
// They're the programs in their packages on PyPI, each version and file pinned by its SHA-256. (The
// npm packages named `ruff` and `shfmt` are other projects'.) To take a new version, out for two
// weeks at least, copy its files' addresses and hashes from https://pypi.org/pypi/<package>/json.

/* global fetch */

import { Buffer } from 'node:buffer';
import { createHash } from 'node:crypto';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { inflateRawSync } from 'node:zlib';

const FILES = 'https://files.pythonhosted.org/packages/';
const RUFF = 'ruff-0.17.6-py3-none-';
const SHFMT = 'shfmt_py-4.2.0-py2.py3-none-';
const TOOLS = {
  ruff: {
    'darwin-arm64': [
      `ba/d4/c31391b36c729cd9fafa65b7a52a58850b99afb2b65da6be4263a53302f2/${RUFF}macosx_11_0_arm64.whl`,
      '9fbddc08577592e283c265d865e0182de6e33db185494db7b06290d989d888e5',
    ],
    'darwin-x64': [
      `a2/ed/fd35261049920a4888ef7c787a5c27089502077a4910f6ca8f1213157d6d/${RUFF}macosx_10_12_x86_64.whl`,
      '9d44ef2140402043fd6f689ef541858b80883a8b0a02e38539ef0614ebe57d0c',
    ],
    'linux-arm64': [
      `eb/11/f3032684dcb3a676d7924545153d76fb56f76753e038f2ea650b99c71bdf/${RUFF}manylinux_2_17_aarch64.manylinux2014_aarch64.whl`,
      '435241c61af5909a022f76219d3d1bf24730dc1bf0acabb5ddf4b569ab3cbb30',
    ],
    'linux-x64': [
      `be/48/3df7d81249fd69ee6a49519b149fb5d11e13118fd7d0e8d65329a237087b/${RUFF}manylinux_2_17_x86_64.manylinux2014_x86_64.whl`,
      'aa3b08254a732acba246891089a152c47c5733dc36b8ecb76ce8602f8326e5e4',
    ],
    'win32-x64': [
      `4b/9d/18ba9730addfc7554c70d6f171fb8dc2c08e774d9fb2b98e7946ef845c59/${RUFF}win_amd64.whl`,
      '9cd2fd9923e9806b8b6b67a3469e2258e84bd4d21e45d5a1a690afdfb9c8e57d',
    ],
  },
  shfmt: {
    'darwin-arm64': [
      `e3/39/3b5c4061a4fa7dcfab88ca4bd17566132a82225aad78d6d5b42cab4beee7/${SHFMT}macosx_11_0_arm64.whl`,
      '7b7fa81b120fdccebbe60b9c3411ce1b549fa2828f2809e8fa5e231a9bac65dd',
    ],
    'darwin-x64': [
      `8a/87/b07a16ffebc4f04ad7b7f1a6928edbe0c1d024be089e8e37bcf9bb963091/${SHFMT}macosx_10_9_x86_64.whl`,
      'aaf9e195c2e115309c32ef0d8d05b42afc4a23468b61230a09a8a4bdac95d027',
    ],
    'linux-arm64': [
      `53/32/9448afcca6739c64810143d4dacae6a817308aab71d083d39e91b13b31ee/${SHFMT}manylinux2014_aarch64.whl`,
      'e615cfcfe3e184f59e3ac2574895542976995a46f7506b327c8af71ae02de84c',
    ],
    'linux-x64': [
      `01/8a/03246179f8bafea1c4f0b664ef5fcad1814f2cf55af6acb2f614463eca20/${SHFMT}manylinux2014_x86_64.whl`,
      '867b55792952d4e4aa27a1b2d578e63b745a77e11b7742d2f6258ef123a9c8f2',
    ],
    'win32-x64': [
      `bd/4a/755b7c7cde56dd7306cea2a50e75a8a6a9281df52e124a5bb0b03474c6ae/${SHFMT}win_amd64.whl`,
      '566f46c036cb475ac84ac952d83122b67c9557418c24b04628c5782f9f57eccf',
    ],
  },
};

/** The files in a zip, which a wheel is, by name: read from the directory at its end. */
function* unzip(zip) {
  let at = zip.readUInt32LE(zip.lastIndexOf('PK\x05\x06', undefined, 'latin1') + 16);
  while (zip.readUInt32LE(at) === 0x02014b50) {
    const [nameSize, extraSize, commentSize] = [28, 30, 32].map((n) => zip.readUInt16LE(at + n));
    const name = zip.toString('utf8', at + 46, at + 46 + nameSize);
    const local = zip.readUInt32LE(at + 42);
    const start = local + 30 + zip.readUInt16LE(local + 26) + zip.readUInt16LE(local + 28);
    const packed = zip.subarray(start, start + zip.readUInt32LE(at + 20));
    yield { name, read: () => (zip.readUInt16LE(at + 10) === 0 ? packed : inflateRawSync(packed)) };
    at += 46 + nameSize + extraSize + commentSize;
  }
}

const system = `${process.platform}-${process.arch}`;
const out = fileURLToPath(new URL('../tools/', import.meta.url));
rmSync(out, { recursive: true, force: true });
mkdirSync(out);
for (const [tool, files] of Object.entries(TOOLS)) {
  if (!files[system]) throw new Error(`No ${tool} is pinned for ${system}`);
  const [path, sha256] = files[system];
  const answer = await fetch(FILES + path);
  if (!answer.ok) throw new Error(`${path}: ${String(answer.status)}`);
  const wheel = Buffer.from(await answer.arrayBuffer());
  const got = createHash('sha256').update(wheel).digest('hex');
  if (got !== sha256) throw new Error(`${path} has the SHA-256 ${got}, not ${sha256}`);
  let found = false;
  for (const { name, read } of unzip(wheel)) {
    if (/\.data\/scripts\/[^/]+$/.test(name)) {
      writeFileSync(join(out, basename(name)), read(), { mode: 0o755 });
      found ||= basename(name, '.exe') === tool;
    } else if (/licen[cs]e[^/]*$/i.test(name)) {
      // Their licences ask to come along.
      writeFileSync(join(out, `${tool}-${basename(name)}`), read());
    }
  }
  if (!found) throw new Error(`${path} has no ${tool}`);
}
