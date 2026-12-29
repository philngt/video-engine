// This direction is shared by short films, episodes and their revision passes.
// Deliberate typography, static images and atmospheric pieces keep their own rules.
const directions = {
  still: 'Chọn một khoảnh khắc có nghĩa, bố cục gọn và đủ khoảng trống cho chủ thể.',
  typography: 'Dùng chuyển động của nét chữ và khoảng nghỉ để diễn tả ý. Kiểm tra thời gian đọc.',
  atmosphere: 'Dẫn mắt qua biến đổi ánh sáng, âm thanh hoặc hình khối theo thời gian.',
  abstract: 'Để biến đổi về nhịp, màu và hình khối dẫn dắt người xem.',
  walkthrough: 'Theo thao tác trên giao diện thật từ lúc bắt đầu tới trạng thái xác nhận. Giữ ngữ cảnh giữa các bước.',
  explainer: 'Cho thấy cơ chế hoạt động. Đi từ một tình huống cụ thể qua thay đổi tới hệ quả nhìn thấy được.',
  narrative: 'Mở bằng một tình huống. Nối cảnh theo hành động của chủ thể, phản ứng và hệ quả.',
};

export function editorialDirection(format, still = false, narrated = true) {
  const key = still ? 'still' : Object.hasOwn(directions, format) ? format : 'narrative';
  return {
    staging: directions[key],
    comprehension: 'Theo audience của cảnh. Với general, viết để người xem khoảng 13–15 tuổi có thể theo dõi khi nghe một lần. ' +
      'Mỗi câu một ý. Dùng lời thường ngày và cho thấy việc gì xảy ra trước khi gọi tên khái niệm. ' +
      'Gắn số với chủ thể, mốc so sánh và ý nghĩa. Chỉ dùng ví dụ quy đổi có căn cứ. ' +
      'Giữ ý nghĩa, mức chắc chắn, điều kiện, số, đơn vị và phạm vi của nguồn khi viết lại cả lời lẫn chữ trên hình.',
    ...(['narrative','explainer','walkthrough'].includes(key) && {
      continuity: 'Mỗi cảnh ghi hành động, hệ quả và dấu hiệu nhìn thấy. Nối trạng thái nhân vật, vật cầm, không gian và ánh sáng từ cuối cảnh trước sang đầu cảnh sau. Nêu lý do nếu có bước nhảy. Đối chiếu lại trên hình trước và sau điểm cắt.',
    }),
    text: 'Bỏ dải tiêu đề, số cảnh và khung trang trí lặp. Chỉ hiện chữ hoặc biểu đồ đúng lúc cần đối chiếu. Giữ nhãn giả thuyết và hư cấu.',
    evidence: 'Đối chiếu từng dữ kiện với nguồn. Tách quan sát khỏi dự đoán, nêu rõ điều kiện và giới hạn của suy luận.',
    ...(narrated && { speech: 'Giữ số và đơn vị gốc trên hình. Chuẩn hóa bản đọc tiếng Việt trước TTS rồi dựng theo thời lượng giọng thật.' }),
  };
}

// A long run is a review cue, not proof of bad staging. An intentional
// walkthrough or a comparison can legitimately keep the same frame.
export function layoutWarnings(cuts) {
  const notes = [];
  const graphic = new Set(['chart','infographic','map','network','terminal','news','social']);
  for (let i = 0; i < cuts.length;) {
    const { shot } = cuts[i];
    let j = i + 1;
    if (graphic.has(shot.kind)) {
      while (j < cuts.length && cuts[j].shot.kind === shot.kind) j++;
      if (j - i >= 3) notes.push({
        from: shot.id, to: cuts[j - 1].shot.id, kind: shot.kind, count: j - i,
        review: 'Kiểm tra chuỗi cùng bố cục. Nếu chỉ thay chữ hoặc số, hãy cho thấy hành động hoặc hệ quả giữa các lần so sánh.',
      });
    }
    i = j;
  }
  return notes;
}
