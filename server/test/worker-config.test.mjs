import assert from 'node:assert/strict';
import test from 'node:test';
import { commands, helpText, menuMatches, syncMenu } from '../commands.mjs';
import { configFromEnv } from '../config.mjs';

const env = { TELEGRAM_BOT_TOKEN: '123:' + 'x'.repeat(32), TELEGRAM_OWNER_ID: '42' };

test('automatic work defaults to three plans and limits are positive', () => {
  for (const value of [undefined, '']) {
    assert.equal(configFromEnv({ ...env, VIDEO_MAX_PLANS: value }).videoMaxPlans, 3);
  }
  for (const value of ['1', '12']) {
    assert.equal(configFromEnv({ ...env, VIDEO_MAX_PLANS: value }).videoMaxPlans, Number(value));
  }
  for (const value of ['0', '-1', '1.5', 'a', '9007199254740992']) {
    assert.throws(() => configFromEnv({ ...env, VIDEO_MAX_PLANS: value }), { message: 'VIDEO_MAX_PLANS' });
  }
});

test('queue capacities are independent of video worker count', () => {
  for (const [key, field, fallback, max] of [
    ['VIDEO_TOTAL_MINUTES', 'videoTotalMinutes', 180, 10080],
    ['VIDEO_JOB_MIB', 'videoJobMiB', 8192, 1048576],
    ['VIDEO_AGENT_CALLS', 'videoAgentCalls', 200, 10000],
    ['VIDEO_WORKERS', 'videoWorkers', 1, 4],
    ['VIDEO_QUEUE_LIMIT', 'videoQueueLimit', 4, 50],
    ['CHAT_QUEUE_LIMIT', 'chatQueueLimit', 4, 50],
  ]) {
    for (const value of [undefined, '']) {
      assert.equal(configFromEnv({ ...env, [key]: value })[field], fallback);
    }
    for (const value of [1, max]) {
      assert.equal(configFromEnv({ ...env, [key]: String(value) })[field], value);
    }
    for (const value of [null, '0', '-1', '+1', '1.5', '01', '1e0', ' 2', '2 ', String(max + 1)]) {
      assert.throws(() => configFromEnv({ ...env, [key]: value }), { message: key });
    }
  }
  const config = configFromEnv({ ...env, VIDEO_WORKERS: '2', VIDEO_QUEUE_LIMIT: '20', CHAT_QUEUE_LIMIT: '8' });
  assert.deepEqual([config.videoWorkers, config.videoQueueLimit, config.chatQueueLimit], [2, 20, 8]);
});

test('the owner menu and help include both queue controls with or without rendering', async () => {
  for (const video of [false, true]) {
    let registered = commands(video).filter(c => !['queue', 'retry'].includes(c.command));
    const config = { owner: 42, video };
    const api = {
      setMyCommands(owner, items) { assert.equal(owner, 42); registered = items; },
      setChatMenuButton(owner) { assert.equal(owner, 42); },
      getMyCommands(owner) { assert.equal(owner, 42); return registered; },
      getChatMenuButton() { return { type: 'commands' }; },
    };
    assert.equal(await menuMatches(api, config), false);
    await syncMenu(api, config);
    assert.deepEqual(registered.map(item => item.command),
      ['story', 'video', 'model', 'profile', 'queue', 'status', 'cancel', 'retry', 'new', 'help', 'start', 'id', 'adduser', 'users', 'removeuser']);
    assert.equal(await menuMatches(api, config), true);
    const help = helpText(video);
    for (const item of registered) assert.ok(help.includes('/' + item.command));
    assert.match(help, /\/cancel 12.*hủy tất cả/);
    assert.match(help, /\/retry 12/);
  }
});
