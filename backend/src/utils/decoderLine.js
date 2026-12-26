'use strict';
const {parseFlexNext} = require('./flexNextParser');

// ── Regexes ───────────────────────────────────────────────────────────────────
const EOT_RE      = /<EOT>|<NUL>|<STX>|<ETX>|\x04/gi;
const POCSAG_RE   = /^(POCSAG\d+):\s*Address:\s*(\d+)\s+Function:\s*(\d)\s+(?:Alpha|Numeric|Skyper):\s*(.*)/i;
// multimon-ng ≤ 1.x  →  "FLEX: 12345 [3] ALN message"
const FLEX_RE_OLD = /^FLEX:\s*(\d+)\s*\[(\d)\]\s+(\w+)\s+(.*)/i;
// multimon-ng ≥ 2.x  →  "FLEX|date|baud/lvl/pol/phase|cyc.frame|capcode|type|message"
const FLEX_RE_NEW = /^FLEX\|[^|]+\|[^|]+\|[^|]+\|(\d+)\|(\w+)\|(.*)/i;
// Map FLEX message-type letters → funcbits number (same scheme as old [N])
const FLEX_TYPE_FUNC = { TON: 0, NUM: 1, SKY: 2, ALN: 3 };

// ── Line parser ───────────────────────────────────────────────────────────────
function createLineParser({ normCapcode = c => /^\d+$/.test(c) ? String(parseInt(c, 10)) : c, getMessageNormalizations = () => [] } = {}) {
  function cleanMessage(raw) {
    let msg = raw.replace(EOT_RE, '').trim();
    for (const { pattern, replace } of getMessageNormalizations()) {
      try { msg = msg.replace(new RegExp(pattern, 'g'), replace); } catch (_) {}
    }
    return msg;
  }

  // Same parser for live decoding and offline dependency validation.
  // ALNZ FLEX_NEXT support 001. Keep existing application protocol and capcode normalization.
  function parseFlexNextLine(line) {
    const decoded = parseFlexNext(line);
    if (!decoded) return null;
    return { protocol: 'FLEX', baud: null, capcode: normCapcode(decoded.capcode.trim()),
      funcbits: decoded.funcbits, message: cleanMessage(decoded.message),
      ...(decoded.linkIncomplete ? {linkIncomplete:true,multipart_status:'partial'} : {}) };
  }

  function parseLine(line) {
    const next = parseFlexNextLine(line);
    if (next) return { ...next, raw: line };
    // Returns parsed object or null — same logic as handleLine but without side effects
    const pm = POCSAG_RE.exec(line);
    if (pm) {
      const [, proto, capcode, funcStr, msgRaw] = pm;
      const protocol = proto.toUpperCase();
      return { protocol, baud: parseInt((protocol.match(/\d+/) || ['0'])[0], 10),
        capcode: normCapcode(capcode.trim()), funcbits: parseInt(funcStr, 10), message: cleanMessage(msgRaw), raw: line };
    }
    // Try old format first, then new pipe-delimited format
    const fmOld = FLEX_RE_OLD.exec(line);
    if (fmOld) {
      const [, capcode, funcStr, , msgRaw] = fmOld;
      return { protocol: 'FLEX', baud: null, capcode: normCapcode(capcode.trim()),
        funcbits: parseInt(funcStr, 10), message: cleanMessage(msgRaw), raw: line };
    }
    const fmNew = FLEX_RE_NEW.exec(line);
    if (fmNew) {
      const [, capcode, msgType, msgRaw] = fmNew;
      return { protocol: 'FLEX', baud: null, capcode: normCapcode(capcode.trim()),
        funcbits: FLEX_TYPE_FUNC[msgType] ?? 3, message: cleanMessage(msgRaw), raw: line };
    }
    return null;
  }

  return parseLine;
}

module.exports = {createLineParser};
