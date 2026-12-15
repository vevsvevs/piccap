const { createHash } = require('node:crypto');
const { readFileSync, writeFileSync } = require('node:fs');
const { join } = require('node:path');
const app = require('../frontend/appinfo.json');
const pkg = require('../package.json');

const repository = process.env.GITHUB_REPOSITORY || 'vevsvevs/piccap';
const sourceUrl = `https://github.com/${repository}`;
const tag = `v${app.version}`;
const assetName = `${app.id}_${app.version}_all.ipk`;

if (app.version !== pkg.version || !/^\d+\.\d+\.\d+$/.test(app.version)) {
  throw new Error('PicCap app and package versions must match and use MAJOR.MINOR.PATCH.');
}

const archive = readFileSync(join('build', assetName));
if (!archive.length) {
  throw new Error(`${assetName} is empty.`);
}

const manifest = {
  id: app.id,
  version: app.version,
  type: app.type,
  title: app.title,
  appDescription: app.appDescription,
  iconUri: `https://raw.githubusercontent.com/${repository}/${tag}/frontend/${app.largeIcon}`,
  sourceUrl,
  rootRequired: true,
  ipkUrl: `${sourceUrl}/releases/download/${tag}/${assetName}`,
  ipkHash: { sha256: createHash('sha256').update(archive).digest('hex') },
};

writeFileSync(join('build', `${app.id}.manifest.json`), `${JSON.stringify(manifest, null, 2)}\n`);
