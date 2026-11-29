import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';

const index = JSON.parse(readFileSync(new URL('../records/attachments.json', import.meta.url), 'utf8'));
const required = ['semantic_filename', 'issue', 'attachment_url', 'sha256', 'bytes', 'alt', 'verified_on', 'original_source_url'];
const candidateKeys = ['issue', 'document_id', 'line', 'record_id', 'semantic_filename', 'original_source_url', 'recorded_sha256', 'recorded_bytes', 'sha256_match', 'bytes_match', 'match'];
const issueNumber = row => Number(row.issue.split('/').at(-1));
const compare = (a, b) => a < b ? -1 : a > b ? 1 : 0;
const compareRows = (a, b) => issueNumber(a) - issueNumber(b) || compare(a.semantic_filename, b.semantic_filename) || compare(a.attachment_url, b.attachment_url);

// Scenario: The persisted index is loaded by an attachment consumer.
// Purpose: Preserve the repository, storage, and schema contract.
test('UnitT10_attachment_index_preserves_schema_and_repository', () => {
  assert.equal(index.schema_version, 1);
  assert.equal(index.storage, 'github-issue-attachments');
  assert.equal(index.repository, 'SyuanTsai/Media-Assets');
});

function assertRequiredMetadata(row) {
  for (const key of required) assert.ok(Object.hasOwn(row, key), key);
  for (const key of required.filter(key => key !== 'bytes' && key !== 'original_source_url')) assert.equal(typeof row[key], 'string', key);
  assert.ok(row.semantic_filename.trim());
  assert.match(row.sha256, /^[a-f0-9]{64}$/);
  assert.ok(Number.isSafeInteger(row.bytes) && row.bytes > 0);
  assert.match(row.attachment_url, /^https:\/\/github\.com\/user-attachments\/assets\/[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i);
  assert.match(row.issue, /^https:\/\/github\.com\/SyuanTsai\/Media-Assets\/issues\/\d+$/);
  if (!(row.original_source_url === null && row.provenance_status === 'unresolved-original-source')) {
    assert.equal(typeof row.original_source_url, 'string', 'original_source_url');
    assert.equal(new URL(row.original_source_url).protocol, 'https:');
  }
  assert.ok(row.alt.trim());
  assert.match(row.verified_on, /^\d{4}-\d{2}-\d{2}$/);
}

// Scenario: Every attachment row supplies the eight required metadata fields.
// Purpose: Reject malformed hashes, URLs, sizes, dates, and missing descriptions.
test('UnitT20_attachments_have_valid_required_metadata', () => {
  for (const row of index.assets) assertRequiredMetadata(row);
});

// Scenario: An ordinary attachment loses its original source without unresolved provenance.
// Purpose: Reject null source URLs unless the row explicitly carries the unresolved status.
test('UnitT21_null_original_source_requires_unresolved_provenance', () => {
  const row = structuredClone(index.assets[31]);
  delete row.provenance_status;
  row.original_source_url = null;
  assert.throws(() => assertRequiredMetadata(row));
  row.provenance_status = 'verified';
  assert.throws(() => assertRequiredMetadata(row));
  row.provenance_status = 'unresolved-original-source';
  assert.doesNotThrow(() => assertRequiredMetadata(row));
});

// Scenario: An attachment points to an HTTP original source, with or without unresolved status.
// Purpose: Require HTTPS for every non-null source even on unresolved records.
test('UnitT22_original_source_rejects_http_even_with_unresolved_provenance', () => {
  for (const provenance_status of [undefined, 'unresolved-original-source']) {
    const row = { ...index.assets[31], original_source_url: 'http://example.test/icon.png', provenance_status };
    assert.throws(() => assertRequiredMetadata(row));
  }
});

// Scenario: The existing rocket example has a null original source and explicit unresolved status.
// Purpose: Accept the preserved legacy record without using its record identity as an exception.
test('UnitT23_rocket_example_accepts_explicit_unresolved_original_source', () => {
  const row = index.assets[25];
  assert.equal(row.semantic_filename, 'article-template-rocket-example-7ff6a962.png');
  assert.equal(row.original_source_url, null);
  assert.equal(row.provenance_status, 'unresolved-original-source');
  assert.doesNotThrow(() => assertRequiredMetadata(row));
});

// Scenario: The 859 new icons are appended after the existing index.
// Purpose: Protect the complete count, attachment uniqueness, and deterministic ordering.
test('UnitT30_attachment_urls_are_unique_and_additions_are_sorted', () => {
  assert.equal(index.assets.length, 890);
  assert.equal(new Set(index.assets.map(row => row.attachment_url)).size, 890);
  assert.deepEqual(index.assets.slice(31), [...index.assets.slice(31)].sort(compareRows));
});

// Scenario: Existing announcement and talent metadata precedes the new additions.
// Purpose: Detect any edit or reordering of the original 31 rows.
test('UnitT40_original_31_attachments_are_unchanged', () => {
  const hash = createHash('sha256').update(JSON.stringify(index.assets.slice(0, 31))).digest('hex');
  assert.equal(hash, 'c67d7c43b1bfb35a104aa0a5d7decac307e2738dcd130808abce14432d41abd9');
});

// Scenario: Each new icon links back to one or more verified Issue records.
// Purpose: Require evidence and reject hash/size drift or omitted source candidates.
test('UnitT50_new_attachments_have_matching_source_candidates', () => {
  for (const row of index.assets.slice(31)) {
    assert.deepEqual(Object.keys(row), [...required, 'source_candidates']);
    assert.ok(Array.isArray(row.source_candidates) && row.source_candidates.length > 0, row.attachment_url);
    const matches = row.source_candidates.filter(candidate => candidate.match === true);
    assert.ok(matches.length > 0, row.attachment_url);
    for (const candidate of row.source_candidates) assert.deepEqual(Object.keys(candidate), candidateKeys);
    for (const candidate of matches) {
      assert.equal(candidate.recorded_sha256, row.sha256, row.attachment_url);
      assert.equal(candidate.recorded_bytes, row.bytes, row.attachment_url);
      assert.equal(candidate.sha256_match, true);
      assert.equal(candidate.bytes_match, true);
      assert.ok(candidate.semantic_filename === row.semantic_filename || row.source_candidates.some(source => source.semantic_filename === row.semantic_filename));
    }
  }
});

// Scenario: Issue 17 contributes exactly 70 separately uploaded weapon family icons.
// Purpose: Preserve semantic names, source section locations, and the 1.13.4 record namespace.
test('UnitT60_issue_17_indexes_70_weapon_family_icons', () => {
  const weapons = index.assets.filter(row => issueNumber(row) === 17);
  assert.equal(weapons.length, 70);
  for (const row of weapons) {
    assert.match(row.semantic_filename, /^darktide-weapon-[a-z0-9_]+\.png$/);
    assert.equal(row.source_candidates.length, 1);
    const candidate = row.source_candidates[0];
    assert.match(candidate.record_id, /^darktide\/release-1\.13\.4\/weapons\/[a-z0-9_]+$/);
    assert.equal(candidate.issue, 17);
    assert.ok(Number.isSafeInteger(candidate.document_id) && candidate.document_id > 0);
    assert.ok(Number.isSafeInteger(candidate.line) && candidate.line > 0);
  }
});
