import { parseArgs } from 'node:util';
import { loadStrategy } from './index.mjs';

const usage = `npm run --silent strategy -- [--strategy file.json] [--history history.json]
  [--channel "Tên kênh"] [--series ID] [--video ID] [--scene ID]

Xem trước chiến lược và nguồn gốc từng thiết lập. Dùng --video khi chọn --scene.
Dùng --channel cùng --history để chỉ xét dữ liệu của kênh phù hợp.
Lệnh chỉ đọc tệp cục bộ và in JSON. Các đề xuất chưa được đánh dấu là đã áp dụng.`;

async function preview() {
  const names = ['strategy','history','channel','series','video','scene'];
  const options = Object.fromEntries(names.map(name => [name,{type:'string'}]));
  const { values, tokens } = parseArgs({options:{...options,help:{type:'boolean',short:'h'}},tokens:true});
  if (values.help) return console.log(usage);
  if (tokens.length !== Object.keys(values).length || Object.values(values).some(s => !s.trim())) {
    throw Error('Mỗi tùy chọn chỉ dùng một lần và phải có giá trị.');
  }
  const {channel, series, video, scene, strategy:configFile, history:historyFile} = values;
  if (!channel && (historyFile || process.env.VIDEO_CHANNEL_HISTORY)) throw Error('Cần --channel để đọc lịch sử kênh.');
  const strategy = await loadStrategy({configFile,historyFile,channel,series,video});
  const resolved = scene ? strategy.forScene(scene) : strategy.snapshot;
  const {version,context,groups,origins,applied:recommended} = resolved;
  console.log(JSON.stringify({version,context,groups,origins,feedback:scene && strategy.pin.byScene?.[context.scene] || strategy.snapshot.feedback,
    recommended,applied:[],trialMode:'preview'},null,2));
}

if (import.meta.main) {
  preview().catch(error => {
    // A JSON parser error can contain a private fragment of a local report.
    if (error instanceof SyntaxError) console.error('Tệp JSON không hợp lệ.');
    else if (error.code?.startsWith('ERR_PARSE_ARGS')) console.error(usage);
    else if (error.code && error.code !== 'VIDEO_STRATEGY') console.error('Không đọc được tệp.',error.code);
    else console.error(error.message);
    process.exitCode = 1;
  });
}
