// server/api/services/GameTitleService.js
//
// Turns a game title into a comparison key, so the same game written in
// slightly different ways is treated as ONE game:
//   "Remnant II" / "remnant 2" / "REMNANT  II"      -> same key
//   "Dead Space(TM) 3" / "dead space 3"             -> same key
//   "Mafia: Definitive Edition for XBOX One"         -> same as "Mafia: Definitive Edition"
// Used when matching games against existing cards (including the Archive).
 
const ROMAN_TO_NUMBER = {
  ii: '2',
  iii: '3',
  iv: '4',
  vi: '6',
  vii: '7',
  viii: '8',
  ix: '9',
  xi: '11',
  xii: '12',
  xiii: '13',
  xiv: '14',
  xv: '15',
  xvi: '16',
  xvii: '17',
  xviii: '18',
  xix: '19',
  xx: '20',
};
 
// "Dead Space(TM) 3 for XBOX One" -> "Dead Space 3"
function cleanName(name) {
  return String(name)
    .replace(/[™®©]/g, '')
    .replace(/\s*[-–(]?\s*\bfor\s+xbox\s*(one|360|series\s*x\|?s?)?\)?\s*$/i, '')
    .replace(/\s*\((xbox\s*(one|360|series[^)]*)|digital|windows)\)\s*$/i, '')
    .replace(/\s+/g, ' ')
    .trim();
}
 
function normalizeKey(name) {
  const tokens = cleanName(name)
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/\s*\+\s*/g, '+')
    .replace(/\./g, '')
    .replace(/[:\-–—_,!?'‘’“”"]/g, ' ')
    .replace(/\b(the|a|an)\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .split(' ')
    .filter(Boolean);
 
  // Roman numerals (II..XX) after the first word become digits. Single letters
  // (I, V, X) are left alone because they're too often just letters or words
  // ("I Am Alive", "Mega Man X").
  return tokens
    .map((token, index) => (index > 0 && ROMAN_TO_NUMBER[token] ? ROMAN_TO_NUMBER[token] : token))
    .join(' ');
}
 
module.exports = { cleanName, normalizeKey };
 
