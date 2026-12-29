import assert from 'node:assert/strict';
import test from 'node:test';
import { alignment, retell, viewer } from '../fixtures/replies.mjs';
import { parseAlignment, parseRetell } from '../review.mjs';
import { auditComprehension } from '../strategy/comprehension.mjs';

const heard = { ...JSON.parse(retell), hypotheses: ['Nếu trời mưa, xe có thể đến muộn.'],
  unclear: [{ line: 2, question: 'Xe có chắc đến muộn không?' }] };
const verdict = (data, fields) => parseAlignment(JSON.stringify({ ...JSON.parse(alignment), ...fields }), data);
const comparison = {
  duration: 6, phase: 'final', request: 'Đoạn phim.', visual: JSON.parse(viewer()),
};
const lines = [{ id: '1', text: 'Nếu trời mưa, xe có thể đến muộn.' }, { id: '2', text: 'GPU đang chạy.' }];
const check = comprehension => ({ ...comparison, retell: heard,
  audit: auditComprehension(lines, { audience: { comprehension } }) });

test('the first-time viewer must retell an idea with separate facts, hypotheses and bounded questions', () => {
  const parse = obj => parseRetell(JSON.stringify(obj), 2);
  assert.deepEqual(parse(heard), heard);
  const visual = { line: 0, question: 'Cốc ở đâu?' };
  assert.deepEqual(parse({ ...heard, unclear: [visual] }).unclear, [visual]);
  for (const invalid of [
    { main: '' }, { main: 'x'.repeat(351) }, { verdict: 'pass' }, { facts: undefined }, { facts: [''] },
    { hypotheses: 'none' }, { facts: Array(6).fill('x') }, { unclear: null }, { unclear: [null] },
    { unclear: [{ ...visual, line: 3 }] }, { unclear: [{ ...visual, line: -1 }] },
    { unclear: [{ ...visual, line: '1' }] }, { unclear: [{ ...visual, question: ' ' }] },
    { unclear: [{ ...visual, answer: 'bí mật' }] },
  ]) assert.throws(() => parse({ ...heard, ...invalid }), { code: 'VIDEO_REVIEW' });
  assert.throws(() => parseRetell('pass', 2), { code: 'VIDEO_REVIEW' });
});

test('an older comparison cannot approve a narrated final when an independent account was requested', () => {
  assert.equal(verdict(comparison, {}).verdict, 'pass');
  assert.equal(verdict(comparison, { comprehension: 'not-assessed' }).verdict, 'pass');
  assert.throws(() => verdict(comparison, { comprehension: 'clear' }), { code: 'VIDEO_REVIEW' });
  const checked = check('review');
  for (const comprehension of [undefined, null, 'not-assessed', 'good']) {
    assert.throws(() => verdict(checked, { comprehension }), { code: 'VIDEO_REVIEW' });
  }
  assert.equal(verdict(checked, { comprehension: 'clear', observation: 'Khả năng được nói rõ bằng từ có thể.' }).verdict, 'pass');
  for (const comprehension of ['revise-words', 'revise-picture']) {
    const decision = verdict(checked, { comprehension });
    assert.equal(decision.verdict, 'repair');
    assert.ok(decision.issues.length);
  }
});

test('strict script blockers override a pass while keeping episode context and source repairs intact', () => {
  const checked = check('strict');
  const flagged = verdict(checked, { comprehension: 'clear' });
  assert.equal(flagged.verdict, 'repair');
  assert.equal(flagged.comprehension, 'revise-words');
  assert.match(flagged.issues[0], /Dòng 2.*GPU/u);
  assert.equal(verdict({ ...checked, section: true }, { comprehension: 'clear' }).verdict, 'pass');
  const error = verdict(checked, { verdict: 'repair', needsResearch: true, comprehension: 'revise-words',
    issues: ['Xác minh mức giảm trước khi công bố.'] });
  assert.equal(error.needsResearch, true);
  assert.match(error.issues[0], /Xác minh/);
});
