// No bot login, calls to a model service, or network downloads.
import { checkVoice, voicePaths } from './voice.mjs';
import { videoProfile } from './profile.mjs';

const args = process.argv.slice(2);
const sandbox = args.includes('--sandbox');
const { voice } = videoProfile();
try {
  const paths = voicePaths(args.find(arg => !arg.startsWith('--')));
  console.log('Python', paths.python, '\nTrọng số', paths.models);
  console.log(await checkVoice(paths));
  console.log(voice.engine + ' ' + voice.preset + ' đã tạo được cả hai bản thu ngoại tuyến.');
  if (sandbox) {
    console.log(await checkVoice(paths, { sandbox, bin: process.env.CODEX_BIN || 'codex' }));
    console.log('Đã tạo được lời đọc trong sandbox Codex.');
  }
} catch (error) {
  console.error(error.message);
  // Show the local administrator the failing file/import, never relay it to Telegram.
  if (error.cause?.stderr) console.error(error.cause.stderr.trim().split('\n').slice(-6).join('\n'));
  else if (error.cause?.code) console.error(error.cause.code, error.cause.path || '');
  if (!sandbox) console.error('Chạy npm run setup:voice trong thư mục server bằng tài khoản chạy bot.');
  process.exitCode = 1;
}
