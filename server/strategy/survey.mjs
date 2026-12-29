// Store one complete set of anonymous counts per cut, window and audience.
// Never pass through comments, per-person answers, user IDs or arbitrary fields.
export const surveyLevels = Object.freeze(['general','specialist']);
const fields = new Set(['metadataHash','video','from','to','level','responses',
  'mainIdeaCorrect','hypothesisCorrect','synthetic']);
const validDay = day => typeof day === 'string' && /^\d{4}-\d\d-\d\d$/u.test(day) &&
  Number.isFinite(Date.parse(day)) && new Date(day).toISOString().startsWith(day);

export function surveyFor(input,episode,synthetic=false) {
  if (!episode || !input || typeof input !== 'object' || Array.isArray(input) ||
      Object.keys(input).some(key=>!fields.has(key)) ||
      (input.synthetic !== undefined && input.synthetic !== synthetic) ||
      (episode.synthetic === undefined ? false : episode.synthetic) !== synthetic) return;
  const {metadataHash,video,from,to,level,responses,mainIdeaCorrect,hypothesisCorrect} = input;
  const correct = n => Number.isSafeInteger(n) && n >= 0 && n <= responses;
  if (typeof metadataHash !== 'string' || !/^[a-f0-9]{64}$/u.test(metadataHash) ||
      metadataHash !== episode.metadataHash || typeof video !== 'string' ||
      !/^[a-zA-Z0-9_-]{11}$/u.test(video) || video !== episode.video ||
      !validDay(from) || !validDay(to) || from>to || from!==episode.from || to!==episode.to ||
      !surveyLevels.includes(level) || !Number.isSafeInteger(responses) || responses < 1 ||
      !Number.isSafeInteger(episode.overview?.views) || responses > episode.overview.views ||
      !correct(mainIdeaCorrect) || (hypothesisCorrect !== undefined && !correct(hypothesisCorrect))) return;
  return {metadataHash,video,from,to,level,responses,mainIdeaCorrect,
    ...(hypothesisCorrect !== undefined && {hypothesisCorrect}),...(synthetic && {synthetic:true})};
}
