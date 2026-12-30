// No bot login, calls to a model service, or network downloads.
import { codexBin } from './config.mjs';
import { checkVoice, voicePaths } from './voice.mjs';
import { videoProfile } from './profile.mjs';

const args = process.argv.slice(2);
const sandbox = args.includes('--sandbox');
const { voice } = videoProfile();
let testingSandbox = false;
try {
  const paths = voicePaths(args.find(arg => !arg.startsWith('--')));
  console.log('Bộ đọc', paths.backend === 'rust' ? 'VieNeu Rust Q8' : 'VieNeu Python ONNX',
    '\nPython', paths.python, '\nTrọng số', paths.models);
  console.log(await checkVoice(paths));
  console.log(voice.engine + ' ' + voice.preset + ' đã tạo được cả hai bản thu ngoại tuyến.');
  if (sandbox) {
    testingSandbox = true;
    const bin = codexBin();
    console.log('Codex CLI', bin === 'codex' ? 'codex (PATH)' : bin);
    console.log(await checkVoice(paths, { sandbox, bin }));
    console.log('Đã tạo được lời đọc trong sandbox Codex.');
  }
} catch (error) {
  console.error(error.message);
  // Show the local administrator the failing file/import, never relay it to Telegram.
  if (error.cause?.stderr) {
    const lines = error.cause.stderr.trim().split('\n');
    // Node prints the actual error before the JS stack. Python prints it last.
    const details = lines.filter(line => !/^\s*at |^Node\.js v|^\s*$/.test(line));
    const first = details.find(line => /^(?:\w*Error:|error:|bwrap:)/.test(line));
    const tail = details.slice(-6);
    if (first && !tail.includes(first)) tail.unshift(first);
    console.error(tail.join('\n').slice(0, 4096));
  } else if (error.cause?.code) console.error(error.cause.code, error.cause.path || '');
  if (!testingSandbox) console.error('Chạy npm run setup:voice trong thư mục server bằng tài khoản chạy bot.');
  process.exitCode = 1;
}
