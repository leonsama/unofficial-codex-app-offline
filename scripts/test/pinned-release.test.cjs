const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const read = file => readFileSync(path.join(__dirname, '../..', file), 'utf8');

test('pinned MSIX is checked before extraction and staging', () => {
  const importer = read('scripts/import-store-bundle-from-url.ps1');
  const build = read('scripts/build-offline-package.ps1');
  assert.match(importer, /Get-FileHash -LiteralPath \$downloadPath -Algorithm SHA256[\s\S]+throw 'Pinned MSIX SHA256 mismatch'[\s\S]+Expand-ZipLikeArchive -ArchivePath/);
  assert.match(build, /-ExpectedSha256 \$resolved.selected.sha256/);
  assert.match(build, /throw 'Pinned MSIX identity mismatch'[\s\S]+Preparing package staging directories/);
});
